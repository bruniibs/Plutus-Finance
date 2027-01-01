import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { timingSafeEqual } from "node:crypto";
import type { DB } from "./db";
import * as auth from "./auth";
import { migrate } from "../src/store/migrate";
import { runReminders } from "./reminders";
import { AttachmentError, collectGarbage, getAttachment, MAX_ATTACHMENT, saveAttachment } from "./attachments";
import { createLinkCode, createResetCode, handleUpdate, listInbox, RESET_MINUTES, telegramApi, telegramStatus, useResetCode, webhookSecret, type TelegramConfig } from "./telegram";

export interface AppOptions {
  db: DB;
  /** Pasta com o front já compilado (dist). */
  staticDir?: string;
  /** Em desenvolvimento: repassa tudo que não é /api para o servidor do esbuild. */
  devProxy?: string;
  /** Cookie só por HTTPS (ligar em produção atrás de HTTPS). */
  secureCookies?: boolean;
  /** Confiar em X-Forwarded-For (só atrás de um proxy reverso). */
  trustProxy?: boolean;
  /** Se definido, criar conta exige este código (o site fica fechado para desconhecidos). */
  inviteCode?: string;
  /** Tamanho máximo do corpo da requisição, em bytes. */
  maxBody?: number;
  /** Bot do Telegram + IA (opcional: sem isso, a caixa de entrada só fica vazia). */
  telegram?: TelegramConfig;
  /** Segredo do agendador externo que dispara os lembretes (POST /api/cron/reminders). */
  cronSecret?: string;
}

const COOKIE = "plutus_sid";
/** Compilação em produção (definida no build); "dev" em desenvolvimento e testes. */
const BUILD = typeof __BUILD__ === "string" ? __BUILD__ : "dev";

class HttpError extends Error {
  constructor(public status: number, message: string, public extra?: Record<string, unknown>) {
    super(message);
  }
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".map": "application/json", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function send(res: ServerResponse, status: number, body?: unknown, headers: Record<string, string | string[]> = {}) {
  const json = body === undefined ? "" : JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(json);
}

async function readJson(req: IncomingMessage, max: number): Promise<any> {
  const type = req.headers["content-type"] ?? "";
  // exigir JSON também protege contra formulários enviados de outros sites (CSRF)
  if (!type.toLowerCase().startsWith("application/json")) throw new HttpError(415, "Envie os dados como JSON.");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new HttpError(413, "Os dados são grandes demais para salvar.");
    chunks.push(c as Buffer);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "JSON inválido.");
  }
}

export function createApp(opts: AppOptions) {
  const { db } = opts;
  const maxBody = opts.maxBody ?? 25 * 1024 * 1024;
  const loginThrottle = new auth.Throttle(8); // por IP + e-mail
  const ipThrottle = new auth.Throttle(60); // por IP (várias contas, mesma rede)
  const forgotThrottle = new auth.Throttle(5); // pedidos de código por IP e por e-mail
  const resetThrottle = new auth.Throttle(5); // códigos errados por e-mail (o código morre antes de dar para chutar)
  const staticRoot = opts.staticDir ? resolve(opts.staticDir) : null;

  const cookie = (token: string, maxAgeSec: number) =>
    `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${opts.secureCookies ? "; Secure" : ""}`;
  const sessionCookie = (token: string) => cookie(token, auth.SESSION_DAYS * 86400);
  const clearCookie = () => cookie("", 0);

  const clientIp = (req: IncomingMessage) =>
    (opts.trustProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() : "") || req.socket.remoteAddress || "?";

  async function requireUser(req: IncomingMessage) {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    const user = await auth.sessionUser(db, token);
    if (!user) throw new HttpError(401, "Entre na sua conta para continuar.");
    return { user, token: token! };
  }

  async function getState(userId: string): Promise<{ state: unknown; version: number }> {
    const row = await db.get<{ data: string | null; version: number }>("SELECT data, version FROM states WHERE user_id = ?", [userId]);
    return { state: row?.data ? JSON.parse(row.data) : null, version: row?.version ?? 0 };
  }

  async function api(req: IncomingMessage, res: ServerResponse, path: string) {
    const method = req.method ?? "GET";
    if (method !== "GET" && method !== "HEAD") {
      // pedido vindo de outra origem: recusa (o cookie SameSite=Lax já barra a maior parte)
      const origin = req.headers.origin;
      if (origin) {
        let host = "";
        try { host = new URL(origin).host; } catch { /* inválido */ }
        // atrás de proxy reverso o Host pode ser o interno; o original vem em X-Forwarded-Host
        const forwarded = opts.trustProxy ? String(req.headers["x-forwarded-host"] ?? "").split(",")[0].trim() : "";
        if (host !== req.headers.host && host !== forwarded) throw new HttpError(403, "Origem não permitida.");
      }
    }
    const route = `${method} ${path}`;

    const inboxItem = /^\/api\/inbox\/([\w-]{1,64})$/.exec(path);
    if (method === "DELETE" && inboxItem) {
      const { user } = await requireUser(req);
      await db.run("DELETE FROM inbox WHERE id = ? AND user_id = ?", [inboxItem[1], user.id]);
      return send(res, 200, { ok: true });
    }

    // comprovante: só o dono abre (o cookie vai junto no <img src>)
    const attItem = /^\/api\/attachments\/([\w-]{1,64})$/.exec(path);
    if (method === "GET" && attItem) {
      const { user } = await requireUser(req);
      const a = await getAttachment(db, user.id, attItem[1]);
      if (!a) throw new HttpError(404, "Comprovante não encontrado.");
      const headers: Record<string, string> = {
        "Content-Type": a.mime,
        "Content-Length": String(a.data.length),
        "Cache-Control": "private, max-age=31536000, immutable", // o arquivo de um id nunca muda
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(a.name)}`,
      };
      // imagem enviada por alguém nunca roda nada na origem do app
      if (a.mime.startsWith("image/")) headers["Content-Security-Policy"] = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox";
      res.writeHead(200, headers);
      res.end(a.data);
      return;
    }

    switch (route) {
      case "POST /api/cron/reminders": {
        // chamado pelo agendador (GitHub Actions) todo dia de manhã; acorda o servidor e manda os lembretes
        const given = Buffer.from(String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, ""));
        const expected = Buffer.from(opts.cronSecret ?? "");
        if (!opts.cronSecret || given.length !== expected.length || !timingSafeEqual(given, expected)) throw new HttpError(401, "Não autorizado.");
        if (!opts.telegram) return send(res, 200, { ok: true, skipped: "bot desligado" });
        return send(res, 200, { ok: true, ...(await runReminders(db, opts.telegram)) });
      }

      case "POST /api/attachments": {
        const { user } = await requireUser(req);
        const body = await readJson(req, Math.ceil(MAX_ATTACHMENT * 1.4) + 4096);
        if (typeof body.data !== "string") throw new HttpError(400, "Arquivo ausente.");
        try {
          const meta = await saveAttachment(db, user.id, Buffer.from(body.data, "base64"), body.name);
          return send(res, 201, meta);
        } catch (e) {
          if (e instanceof AttachmentError) throw new HttpError(e.status, e.message);
          throw e;
        }
      }

      case "GET /api/health":
        return send(res, 200, { ok: true, inviteRequired: !!opts.inviteCode, telegramReset: !!opts.telegram, version: BUILD });

      case "POST /api/auth/forgot": {
        // Esqueci a senha: manda um código pelo Telegram vinculado à conta.
        // A resposta é sempre a mesma, para não revelar quais e-mails têm conta.
        if (!opts.telegram) throw new HttpError(503, "A recuperação pelo Telegram não está ligada neste servidor.");
        const body = await readJson(req, 16 * 1024);
        const email = auth.normalizeEmail(body.email);
        if (!auth.validEmail(email)) throw new HttpError(400, "Informe um e-mail válido.");
        const ip = clientIp(req);
        if (forgotThrottle.blocked(ip) || forgotThrottle.blocked(email)) throw new HttpError(429, "Muitos pedidos. Espere alguns minutos e tente de novo.");
        forgotThrottle.fail(ip);
        forgotThrottle.fail(email);
        const row = await auth.findUserByEmail(db, email);
        const link = row ? await db.get<{ chat_id: string }>("SELECT chat_id FROM telegram_links WHERE user_id = ?", [row.id]) : undefined;
        if (row && link) {
          const { code } = await createResetCode(db, row.id);
          await telegramApi(opts.telegram).say(link.chat_id,
            `🔑 Código para redefinir sua senha do Plutus: ${code}\n\nVale por ${RESET_MINUTES} minutos. Se não foi você que pediu, ignore esta mensagem — sua senha continua a mesma.`);
        }
        return send(res, 200, { ok: true });
      }

      case "POST /api/auth/reset": {
        const body = await readJson(req, 16 * 1024);
        const email = auth.normalizeEmail(body.email);
        if (resetThrottle.blocked(email) || ipThrottle.blocked(clientIp(req)))
          throw new HttpError(429, "Muitas tentativas. Peça um código novo daqui a alguns minutos.");
        const pw = auth.passwordProblem(body.next);
        if (pw) throw new HttpError(400, pw);
        const row = email ? await auth.findUserByEmail(db, email) : undefined;
        const userId = row ? await useResetCode(db, row.id, typeof body.code === "string" ? body.code : "") : null;
        if (!row || !userId) {
          resetThrottle.fail(email);
          ipThrottle.fail(clientIp(req));
          throw new HttpError(400, "Código inválido ou expirado. Confira o que chegou no Telegram ou peça outro.");
        }
        resetThrottle.reset(email);
        loginThrottle.reset(`${clientIp(req)}|${email}`);
        await auth.setPassword(db, row.id, body.next);
        await db.run("DELETE FROM sessions WHERE user_id = ?", [row.id]); // desconecta todos os aparelhos
        const token = await auth.createSession(db, row.id);
        if (opts.telegram) {
          const link = await db.get<{ chat_id: string }>("SELECT chat_id FROM telegram_links WHERE user_id = ?", [row.id]);
          if (link) void telegramApi(opts.telegram).say(link.chat_id, "✅ Sua senha do Plutus foi redefinida. Os outros aparelhos foram desconectados.");
        }
        return send(res, 200, { user: auth.publicUser(row) }, { "Set-Cookie": sessionCookie(token) });
      }

      case "POST /api/auth/register": {
        const body = await readJson(req, 16 * 1024);
        if (opts.inviteCode) {
          const key = `convite|${clientIp(req)}`;
          if (loginThrottle.blocked(key)) throw new HttpError(429, "Muitas tentativas. Espere alguns minutos e tente de novo.");
          const given = Buffer.from(typeof body.invite === "string" ? body.invite.trim() : "");
          const expected = Buffer.from(opts.inviteCode);
          if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
            loginThrottle.fail(key);
            throw new HttpError(403, "Código de convite inválido.");
          }
        }
        const email = auth.normalizeEmail(body.email);
        if (!auth.validEmail(email)) throw new HttpError(400, "Informe um e-mail válido.");
        const pw = auth.passwordProblem(body.password);
        if (pw) throw new HttpError(400, pw);
        if (await auth.findUserByEmail(db, email)) throw new HttpError(409, "Já existe uma conta com esse e-mail. Tente entrar.");
        const user = await auth.createUser(db, email, body.password);
        const token = await auth.createSession(db, user.id);
        return send(res, 201, { user }, { "Set-Cookie": sessionCookie(token) });
      }

      case "POST /api/auth/login": {
        const body = await readJson(req, 16 * 1024);
        const email = auth.normalizeEmail(body.email);
        const key = `${clientIp(req)}|${email}`;
        if (loginThrottle.blocked(key) || ipThrottle.blocked(clientIp(req)))
          throw new HttpError(429, "Muitas tentativas. Espere alguns minutos e tente de novo.");
        const row = email ? await auth.findUserByEmail(db, email) : undefined;
        const ok = await auth.verifyPassword(typeof body.password === "string" ? body.password : "", row?.password_hash ?? (await auth.dummyPasswordHash()));
        if (!row || !ok) {
          loginThrottle.fail(key);
          ipThrottle.fail(clientIp(req));
          throw new HttpError(401, "E-mail ou senha incorretos.");
        }
        loginThrottle.reset(key);
        await auth.purgeExpiredSessions(db);
        const token = await auth.createSession(db, row.id);
        return send(res, 200, { user: auth.publicUser(row) }, { "Set-Cookie": sessionCookie(token) });
      }

      case "POST /api/auth/logout": {
        const token = parseCookies(req.headers.cookie)[COOKIE];
        if (token) await auth.deleteSession(db, token);
        return send(res, 200, { ok: true }, { "Set-Cookie": clearCookie() });
      }

      case "GET /api/auth/me": {
        const { user } = await requireUser(req);
        return send(res, 200, { user });
      }

      case "POST /api/auth/password": {
        const { user, token } = await requireUser(req);
        const body = await readJson(req, 16 * 1024);
        const row = (await auth.findUserById(db, user.id))!;
        if (!(await auth.verifyPassword(typeof body.current === "string" ? body.current : "", row.password_hash)))
          throw new HttpError(400, "A senha atual não confere.");
        const pw = auth.passwordProblem(body.next);
        if (pw) throw new HttpError(400, pw);
        await auth.setPassword(db, user.id, body.next);
        await auth.deleteOtherSessions(db, user.id, token);
        return send(res, 200, { ok: true });
      }

      case "DELETE /api/account": {
        const { user } = await requireUser(req);
        const body = await readJson(req, 16 * 1024);
        const row = (await auth.findUserById(db, user.id))!;
        if (!(await auth.verifyPassword(typeof body.password === "string" ? body.password : "", row.password_hash)))
          throw new HttpError(400, "Senha incorreta.");
        // apaga explicitamente (no banco remoto não dá para contar com ON DELETE CASCADE ligado)
        await db.batch([
          { sql: "DELETE FROM sessions WHERE user_id = ?", args: [user.id] },
          { sql: "DELETE FROM inbox WHERE user_id = ?", args: [user.id] },
          { sql: "DELETE FROM telegram_links WHERE user_id = ?", args: [user.id] },
          { sql: "DELETE FROM telegram_codes WHERE user_id = ?", args: [user.id] },
          { sql: "DELETE FROM password_resets WHERE user_id = ?", args: [user.id] },
          { sql: "DELETE FROM pending_actions WHERE user_id = ?", args: [user.id] },
          { sql: "DELETE FROM attachments WHERE user_id = ?", args: [user.id] },
          { sql: "DELETE FROM reminders_sent WHERE user_id = ?", args: [user.id] },
          { sql: "DELETE FROM states WHERE user_id = ?", args: [user.id] },
          { sql: "DELETE FROM users WHERE id = ?", args: [user.id] },
        ]);
        return send(res, 200, { ok: true }, { "Set-Cookie": clearCookie() });
      }

      case "GET /api/inbox": {
        const { user } = await requireUser(req);
        return send(res, 200, { items: await listInbox(db, user.id) });
      }

      case "GET /api/telegram": {
        const { user } = await requireUser(req);
        return send(res, 200, { enabled: !!opts.telegram, botUsername: opts.telegram?.botUsername ?? null, linked: await telegramStatus(db, user.id) });
      }

      case "POST /api/telegram/link": {
        const { user } = await requireUser(req);
        if (!opts.telegram) throw new HttpError(503, "O bot do Telegram não está configurado neste servidor.");
        const { code, expiresAt } = await createLinkCode(db, user.id);
        const bot = opts.telegram.botUsername;
        return send(res, 200, { code, expiresAt, botUsername: bot ?? null, url: bot ? `https://t.me/${bot}?start=${code}` : null });
      }

      case "DELETE /api/telegram": {
        const { user } = await requireUser(req);
        await db.run("DELETE FROM telegram_links WHERE user_id = ?", [user.id]);
        return send(res, 200, { ok: true });
      }

      case "POST /api/telegram/webhook": {
        if (!opts.telegram) throw new HttpError(404, "Rota não encontrada.");
        const given = Buffer.from(String(req.headers["x-telegram-bot-api-secret-token"] ?? ""));
        const expected = Buffer.from(webhookSecret(opts.telegram.token));
        if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new HttpError(401, "Não autorizado.");
        const update = await readJson(req, 1024 * 1024);
        // responde 200 mesmo se der erro: senão o Telegram fica reenviando a mesma mensagem
        try { await handleUpdate(db, opts.telegram, update); } catch (e) { console.error(e); }
        return send(res, 200, { ok: true });
      }

      case "GET /api/state": {
        const { user } = await requireUser(req);
        return send(res, 200, await getState(user.id));
      }

      case "PUT /api/state": {
        const { user } = await requireUser(req);
        const body = await readJson(req, maxBody);
        if (!Number.isInteger(body.version)) throw new HttpError(400, "Versão ausente.");
        let data: string | null = null;
        if (body.state !== null) {
          try {
            data = JSON.stringify(migrate(body.state));
          } catch (e) {
            throw new HttpError(400, e instanceof Error ? e.message : "Dados inválidos.");
          }
        }
        // gravação condicional atômica: só grava se a versão no banco ainda for a que o cliente leu,
        // então duas gravações com a mesma versão nunca passam as duas
        const now = new Date().toISOString();
        const { changes } = body.version === 0
          ? await db.run("INSERT INTO states (user_id, data, version, updated_at) VALUES (?, ?, 1, ?) ON CONFLICT(user_id) DO NOTHING", [user.id, data, now])
          : await db.run("UPDATE states SET data = ?, version = version + 1, updated_at = ? WHERE user_id = ? AND version = ?", [data, now, user.id, body.version]);
        if (!changes) throw new HttpError(409, "Seus dados foram alterados em outra aba ou aparelho.", await getState(user.id));
        // comprovantes sem lançamento há mais de 7 dias saem (não atrasa a resposta)
        if (data) void collectGarbage(db, user.id, JSON.parse(data)).catch((e) => console.error("limpeza de comprovantes", e));
        return send(res, 200, { version: body.version + 1 });
      }
    }
    throw new HttpError(404, "Rota não encontrada.");
  }

  async function serveStatic(req: IncomingMessage, res: ServerResponse, path: string) {
    if (opts.devProxy) {
      const target = new URL(req.url ?? "/", opts.devProxy);
      const p = httpRequest(target, { method: req.method, headers: { ...req.headers, host: target.host } }, (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      });
      p.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end("Servidor de desenvolvimento indisponível."); });
      req.pipe(p);
      return;
    }
    if (!staticRoot || (req.method !== "GET" && req.method !== "HEAD")) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end(staticRoot ? "Não encontrado." : "Front-end não compilado. Rode npm run build.");
    }
    let file = resolve(staticRoot, "." + normalize(decodeURIComponent(path)));
    if (file !== staticRoot && !file.startsWith(staticRoot + sep)) file = join(staticRoot, "index.html");
    try {
      const st = await stat(file);
      if (st.isDirectory()) file = join(file, "index.html");
    } catch {
      file = join(staticRoot, "index.html"); // rotas do app caem no index
    }
    try {
      const content = await readFile(file);
      // página, service worker e manifesto sempre conferidos com o servidor (é assim que atualizações chegam)
      const alwaysCheck = [".html", ".webmanifest"].includes(extname(file)) || file.endsWith(sep + "sw.js");
      res.writeHead(200, {
        "Content-Type": MIME[extname(file)] ?? "application/octet-stream",
        "Cache-Control": alwaysCheck ? "no-cache" : "public, max-age=86400",
        ...(file.endsWith(sep + "sw.js") ? { "Service-Worker-Allowed": "/" } : {}),
      });
      res.end(req.method === "HEAD" ? undefined : content);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Front-end não compilado. Rode npm run build.");
    }
  }

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    const path = (req.url ?? "/").split("?")[0];
    if (!path.startsWith("/api/")) return serveStatic(req, res, path);
    try {
      await api(req, res, path);
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: e.message, ...e.extra });
      console.error(e);
      send(res, 500, { error: "Erro interno no servidor." });
    }
  };
}

export function startServer(opts: AppOptions & { port: number; host?: string }) {
  const server = createServer(createApp(opts));
  return new Promise<typeof server>((ok) => server.listen(opts.port, opts.host ?? "127.0.0.1", () => ok(server)));
}
