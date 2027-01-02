// Bot do Telegram: recebe texto, foto (nota, comprovante) ou áudio, pede para a IA montar o lançamento
// e guarda na caixa de entrada. Nada entra nos saldos até a pessoa confirmar no app.
//
// Vínculo: o app gera um código de uso único (Configurações → Telegram); a pessoa abre o link
// t.me/<bot>?start=<código> e o bot associa aquele chat à conta. Chats não vinculados são ignorados.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { DB } from "./db";
import type { AppState } from "../src/domain/types";
import { describeDraft, type InboxItem } from "../src/domain/inbox";
import { investmentStatus } from "../src/domain/investments";
import { formatBRL } from "../src/domain/money";
import { migrate } from "../src/store/migrate";
import { syncRecurrences } from "../src/domain/recurrence";
import { dailyReminder, dailyText, weeklyText } from "../src/domain/reminders";
import { firstRule } from "../src/domain/rules";
import { addInvestmentEntry } from "../src/store/actions";
import { ExtractError, extractTransaction, type Extracted, type GeminiConfig, type InvestmentUpdate } from "./extract";
import { Throttle } from "./auth";
import { AttachmentError, saveAttachment } from "./attachments";

export interface TelegramConfig {
  token: string;
  gemini: GeminiConfig;
  /** preenchido no início (getMe); usado para montar o link t.me/<bot> */
  botUsername?: string;
  /** fuso para "hoje" (padrão America/Sao_Paulo) */
  timeZone?: string;
  fetch?: typeof fetch;
  /** troca a IA nos testes */
  extract?: (input: Parameters<typeof extractTransaction>[1]) => Promise<Extracted>;
}

const MAX_FILE = 10 * 1024 * 1024;
const CODE_MINUTES = 10;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Segredo que o Telegram manda em cada chamada do webhook (derivado do token: uma variável a menos). */
export const webhookSecret = (token: string) => sha256("plutus-telegram-webhook:" + token).slice(0, 48);

export function todayIn(timeZone: string, now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function telegramApi(cfg: TelegramConfig) {
  const doFetch = cfg.fetch ?? fetch;
  async function call<T = any>(method: string, body: Record<string, unknown> = {}, timeoutMs = 20_000): Promise<T> {
    const res = await doFetch(`https://api.telegram.org/bot${cfg.token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data: any = await res.json().catch(() => null);
    if (!data?.ok) throw new Error(`Telegram ${method}: ${data?.description ?? res.status}`);
    return data.result as T;
  }
  async function download(fileId: string): Promise<{ data: Buffer; path: string }> {
    const f = await call<{ file_path?: string; file_size?: number }>("getFile", { file_id: fileId });
    if (!f.file_path) throw new Error("Arquivo indisponível.");
    if ((f.file_size ?? 0) > MAX_FILE) throw new ExtractError("Arquivo grande demais (máximo 10 MB).");
    const res = await doFetch(`https://api.telegram.org/file/bot${cfg.token}/${f.file_path}`, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Download falhou (${res.status}).`);
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > MAX_FILE) throw new ExtractError("Arquivo grande demais (máximo 10 MB).");
    return { data, path: f.file_path };
  }
  const say = (chatId: number | string, text: string) =>
    call("sendMessage", { chat_id: chatId, text, link_preview_options: { is_disabled: true } }).catch((e) => console.error(e));
  return { call, download, say };
}

/* ---------- vínculo conta <-> chat ---------- */

export async function createLinkCode(db: DB, userId: string, now = new Date()) {
  // sem letras/números que se confundem (0/O, 1/I)
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const code = Array.from(randomBytes(8), (b) => alphabet[b % alphabet.length]).join("");
  const expires = new Date(now.getTime() + CODE_MINUTES * 60_000).toISOString();
  await db.batch([
    { sql: "DELETE FROM telegram_codes WHERE user_id = ? OR expires_at <= ?", args: [userId, now.toISOString()] },
    { sql: "INSERT INTO telegram_codes (code_hash, user_id, expires_at) VALUES (?, ?, ?)", args: [sha256(code), userId, expires] },
  ]);
  return { code, expiresAt: expires };
}

async function useLinkCode(db: DB, code: string, chatId: string, now = new Date()) {
  const row = await db.get<{ user_id: string }>("SELECT user_id FROM telegram_codes WHERE code_hash = ? AND expires_at > ?", [sha256(code.trim().toUpperCase()), now.toISOString()]);
  if (!row) return false;
  await db.batch([
    { sql: "DELETE FROM telegram_codes WHERE user_id = ?", args: [row.user_id] },
    { sql: "DELETE FROM telegram_links WHERE user_id = ? OR chat_id = ?", args: [row.user_id, chatId] },
    { sql: "INSERT INTO telegram_links (chat_id, user_id, created_at) VALUES (?, ?, ?)", args: [chatId, row.user_id, now.toISOString()] },
  ]);
  return true;
}

/* ---------- esqueci minha senha ---------- */

export const RESET_MINUTES = 15;

/** Código de uso único para redefinir a senha (substitui um pedido anterior). Só o hash fica guardado. */
export async function createResetCode(db: DB, userId: string, now = new Date()) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const code = Array.from(randomBytes(8), (b) => alphabet[b % alphabet.length]).join("");
  await db.batch([
    { sql: "DELETE FROM password_resets WHERE user_id = ? OR expires_at <= ?", args: [userId, now.toISOString()] },
    { sql: "INSERT INTO password_resets (code_hash, user_id, expires_at) VALUES (?, ?, ?)", args: [sha256(code), userId, new Date(now.getTime() + RESET_MINUTES * 60_000).toISOString()] },
  ]);
  return { code };
}

/** Confere e gasta o código (aceita minúsculas, espaços e hífens). Devolve o id do usuário ou null. */
export async function useResetCode(db: DB, userId: string, code: string, now = new Date()): Promise<string | null> {
  const clean = code.replace(/[\s-]/g, "").toUpperCase();
  if (!clean) return null;
  const row = await db.get<{ user_id: string }>("SELECT user_id FROM password_resets WHERE code_hash = ? AND user_id = ? AND expires_at > ?", [sha256(clean), userId, now.toISOString()]);
  if (!row) return null;
  await db.run("DELETE FROM password_resets WHERE user_id = ?", [userId]);
  return row.user_id;
}

export async function telegramStatus(db: DB, userId: string) {
  return !!(await db.get("SELECT 1 AS x FROM telegram_links WHERE user_id = ?", [userId]));
}

/* ---------- caixa de entrada ---------- */

export async function listInbox(db: DB, userId: string): Promise<InboxItem[]> {
  const rows = await db.all<{ id: string; draft: string; origin: InboxItem["origin"]; text: string; created_at: string }>(
    "SELECT id, draft, origin, text, created_at FROM inbox WHERE user_id = ? ORDER BY created_at", [userId]);
  return rows.map((r) => ({ id: r.id, draft: JSON.parse(r.draft), origin: r.origin, text: r.text, createdAt: r.created_at }));
}

async function loadState(db: DB, userId: string): Promise<AppState | null> {
  const row = await db.get<{ data: string | null }>("SELECT data FROM states WHERE user_id = ?", [userId]);
  try { return row?.data ? JSON.parse(row.data) : null; } catch { return null; }
}

/* ---------- atualizar investimentos (com confirmação) ---------- */

const PENDING_HOURS = 48;

/**
 * Grava "hoje vale X" nos investimentos direto no estado salvo da pessoa. A gravação é condicional
 * à versão (como o PUT do app): se o app salvou no meio, relê e tenta de novo. O app aberto busca
 * a versão nova quando volta a ficar visível.
 */
export async function applyInvestmentUpdates(db: DB, userId: string, updates: InvestmentUpdate[], today: string) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await db.get<{ data: string | null; version: number }>("SELECT data, version FROM states WHERE user_id = ?", [userId]);
    if (!row?.data) return { applied: [] as string[], skipped: updates.length };
    let s: AppState = migrate(JSON.parse(row.data));
    const applied: string[] = [];
    for (const u of updates) {
      const inv = s.investments.find((i) => i.id === u.investmentId);
      if (!inv) continue;
      s = addInvestmentEntry(s, inv.id, { kind: "value", amount: u.value, date: today, note: "pelo Telegram", accountId: null });
      applied.push(inv.name);
    }
    if (!applied.length) return { applied, skipped: updates.length };
    const { changes } = await db.run("UPDATE states SET data = ?, version = version + 1, updated_at = ? WHERE user_id = ? AND version = ?",
      [JSON.stringify(s), new Date().toISOString(), userId, row.version]);
    if (changes) return { applied, skipped: updates.length - applied.length };
  }
  throw new Error("Não consegui gravar agora (o app estava salvando ao mesmo tempo). Tente de novo.");
}

/** "• CDB: R$ 1.572,62 → R$ 2.150,00 (+R$ 577,38)" para cada investimento. */
export function describeInvestmentUpdates(updates: InvestmentUpdate[], s: AppState | null, today: string): string {
  return updates.map((u) => {
    const inv = s?.investments?.find((i) => i.id === u.investmentId);
    if (!inv) return `• (investimento removido): ${formatBRL(u.value)}`;
    const cur = investmentStatus(inv, today).value;
    const d = u.value - cur;
    return `• ${inv.name}: ${formatBRL(cur)} → ${formatBRL(u.value)}${d ? ` (${d > 0 ? "+" : "−"}${formatBRL(Math.abs(d))})` : " (sem mudança)"}`;
  }).join("\n");
}

async function handleCallback(db: DB, cfg: TelegramConfig, cq: any, now: Date) {
  const tg = telegramApi(cfg);
  const chatId = String(cq.message?.chat?.id ?? cq.from?.id ?? "");
  const answer = (text: string) => tg.call("answerCallbackQuery", { callback_query_id: cq.id, text }).catch(() => {});
  const edit = (text: string) => cq.message
    ? tg.call("editMessageText", { chat_id: chatId, message_id: cq.message.message_id, text, link_preview_options: { is_disabled: true } }).catch(() => {})
    : Promise.resolve();
  const m = /^inv:([\w-]{1,64}):(ok|no)$/.exec(String(cq.data ?? ""));
  if (!m) return void answer("Botão desconhecido.");
  const link = await db.get<{ user_id: string }>("SELECT user_id FROM telegram_links WHERE chat_id = ?", [chatId]);
  const row = link ? await db.get<{ payload: string; created_at: string }>("SELECT payload, created_at FROM pending_actions WHERE id = ? AND user_id = ?", [m[1], link.user_id]) : undefined;
  if (!link || !row) { await answer("Esse pedido não vale mais."); return void edit("⌛ Esse pedido já foi resolvido ou expirou."); }
  await db.run("DELETE FROM pending_actions WHERE id = ?", [m[1]]);
  if (m[2] === "no") { await answer("Cancelado."); return void edit("✖️ Cancelado — nenhum investimento foi alterado."); }
  if (now.getTime() - Date.parse(row.created_at) > PENDING_HOURS * 3600_000) { await answer("Expirou."); return void edit("⌛ Esse pedido expirou. Mande os valores de novo."); }
  const today = todayIn(cfg.timeZone ?? "America/Sao_Paulo", now);
  try {
    const { applied, skipped } = await applyInvestmentUpdates(db, link.user_id, JSON.parse(row.payload), today);
    if (!applied.length) { await answer("Nada para atualizar."); return void edit("Nenhum desses investimentos existe mais no Plutus."); }
    await answer("Atualizado!");
    await edit(`✅ Valor atualizado: ${applied.join(", ")}.${skipped ? `\n(${skipped} não existia mais e ficou de fora.)` : ""}\n\nO rendimento já aparece no Plutus.`);
  } catch (e) {
    console.error(e);
    await answer("Não deu certo.");
    await edit(`⚠️ ${e instanceof Error ? e.message : "Não consegui atualizar agora."}`);
  }
}

/* ---------- mensagens ---------- */

const HELP = [
  "Me mande um gasto ou recebimento que eu deixo pronto para você conferir no Plutus:",
  "",
  "• Texto: \"32,90 mercado no nubank\" ou \"recebi 500 de freela no pix do inter\"",
  "• Foto da nota fiscal, cupom ou comprovante",
  "• Áudio falando o que comprou",
  "• Valor de investimento: \"o CDB tá em 2.150\" ou o print da corretora (eu confirmo antes de atualizar)",
  "",
  "Tudo cai na Caixa de entrada do app; só entra nos saldos quando você confirmar.",
  "/hoje o que vence hoje e amanhã · /resumo como foi a semana",
  "/desfazer apaga o último item · /desvincular desliga este chat da sua conta",
  "Todo dia de manhã eu aviso do que vence; às segundas mando o resumo da semana (dá para desligar no app).",
].join("\n");

const perChat = new Throttle(40, 60 * 60_000); // 40 mensagens por hora por chat (protege a cota da IA)
const codeTries = new Throttle(5); // tentativas de código erradas por chat (15 min)

type Media = { fileId: string; mime: string; origin: InboxItem["origin"]; size?: number };

function mediaOf(msg: any): Media | null {
  if (Array.isArray(msg.photo) && msg.photo.length) {
    const p = msg.photo[msg.photo.length - 1]; // a maior resolução vem por último
    return { fileId: p.file_id, mime: "image/jpeg", origin: "foto", size: p.file_size };
  }
  if (msg.voice) return { fileId: msg.voice.file_id, mime: msg.voice.mime_type || "audio/ogg", origin: "audio", size: msg.voice.file_size };
  if (msg.audio) return { fileId: msg.audio.file_id, mime: msg.audio.mime_type || "audio/mpeg", origin: "audio", size: msg.audio.file_size };
  const doc = msg.document;
  if (doc && (String(doc.mime_type).startsWith("image/") || doc.mime_type === "application/pdf"))
    return { fileId: doc.file_id, mime: doc.mime_type, origin: "arquivo", size: doc.file_size };
  return null;
}

export async function handleUpdate(db: DB, cfg: TelegramConfig, update: any, now = new Date()): Promise<void> {
  const msg = update?.message;
  const cq = update?.callback_query;
  if (!Number.isInteger(update?.update_id)) return;
  if (!cq && (!msg?.chat || msg.chat.type !== "private")) return;
  if (cq && cq.message?.chat?.type && cq.message.chat.type !== "private") return;

  // processa cada atualização uma vez só (o Telegram reenvia se a resposta demorar)
  const fresh = await db.run("INSERT INTO telegram_updates (update_id, received_at) VALUES (?, ?) ON CONFLICT(update_id) DO NOTHING", [update.update_id, now.toISOString()]);
  if (!fresh.changes) return;
  if (update.update_id % 50 === 0) {
    await db.run("DELETE FROM telegram_updates WHERE received_at < ?", [new Date(now.getTime() - 3 * 86400_000).toISOString()]);
    await db.run("DELETE FROM pending_actions WHERE created_at < ?", [new Date(now.getTime() - PENDING_HOURS * 3600_000).toISOString()]);
  }
  if (cq) return handleCallback(db, cfg, cq, now);

  const tg = telegramApi(cfg);
  const chatId = String(msg.chat.id);
  const text: string = typeof msg.text === "string" ? msg.text.trim() : typeof msg.caption === "string" ? msg.caption.trim() : "";
  const command = text.startsWith("/") ? text.split(/\s+/)[0].split("@")[0].toLowerCase() : "";

  if (command === "/start") {
    const code = text.split(/\s+/)[1];
    if (code) {
      if (codeTries.blocked(chatId)) return void tg.say(chatId, "Muitas tentativas. Espere alguns minutos.");
      if (await useLinkCode(db, code, chatId, now)) return void tg.say(chatId, "Pronto, este chat está ligado à sua conta do Plutus! ✨\n\n" + HELP);
      codeTries.fail(chatId);
      return void tg.say(chatId, "Esse código não vale mais (eles duram 10 minutos). Gere outro no Plutus em Configurações → Telegram.");
    }
  }

  const link = await db.get<{ user_id: string }>("SELECT user_id FROM telegram_links WHERE chat_id = ?", [chatId]);
  if (!link) return void tg.say(chatId, "Oi! Para eu anotar seus gastos, ligue este chat à sua conta: no Plutus, abra Configurações → Telegram → Vincular.");
  const userId = link.user_id;

  if (command === "/start" || command === "/ajuda" || command === "/help") return void tg.say(chatId, HELP);
  if (command === "/desvincular") {
    await db.run("DELETE FROM telegram_links WHERE chat_id = ?", [chatId]);
    return void tg.say(chatId, "Chat desvinculado. O que já está na caixa de entrada continua lá no app.");
  }
  if (command === "/desfazer") {
    const last = await db.get<{ id: string }>("SELECT id FROM inbox WHERE user_id = ? ORDER BY created_at DESC LIMIT 1", [userId]);
    if (!last) return void tg.say(chatId, "A caixa de entrada já está vazia.");
    await db.run("DELETE FROM inbox WHERE id = ?", [last.id]);
    return void tg.say(chatId, "Apaguei o último item da caixa de entrada.");
  }
  if (command === "/hoje" || command === "/resumo") {
    const today = todayIn(cfg.timeZone ?? "America/Sao_Paulo", now);
    const raw = await loadState(db, userId);
    if (!raw) return void tg.say(chatId, "Ainda não há dados no seu Plutus.");
    const s = syncRecurrences(migrate(raw), today, () => randomUUID());
    if (command === "/resumo") return void tg.say(chatId, weeklyText(s, today));
    return void tg.say(chatId, dailyText(dailyReminder(s, today)) ?? "✨ Nada vencendo hoje nem amanhã, nenhuma conta atrasada e orçamentos em dia.");
  }
  if (command) return void tg.say(chatId, "Não conheço esse comando.\n\n" + HELP);

  const media = mediaOf(msg);
  if (!media && !text) return void tg.say(chatId, "Por enquanto eu entendo texto, foto (nota ou comprovante) e áudio.");
  if (media?.size && media.size > MAX_FILE) return void tg.say(chatId, "Arquivo grande demais (máximo 10 MB).");
  if (perChat.blocked(chatId)) return void tg.say(chatId, "Você mandou muita coisa na última hora. Espere um pouco para eu não estourar o limite da IA.");
  perChat.fail(chatId);

  tg.call("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {});
  const state = await loadState(db, userId);
  const today = todayIn(cfg.timeZone ?? "America/Sao_Paulo", now);
  let result: Extracted;
  let file: { data: Buffer; mime: string } | undefined;
  try {
    file = media ? { data: (await tg.download(media.fileId)).data, mime: media.mime } : undefined;
    const input = { text, file, state, today };
    result = cfg.extract ? await cfg.extract(input) : await extractTransaction(cfg.gemini, input);
  } catch (e) {
    if (!(e instanceof ExtractError)) console.error(e);
    return void tg.say(chatId, e instanceof ExtractError ? e.message : "Não consegui processar isso agora. Tente de novo em instantes.");
  }
  if (result.ok === "investimentos") {
    const id = randomUUID();
    await db.run("INSERT INTO pending_actions (id, user_id, payload, created_at) VALUES (?, ?, ?, ?)", [id, userId, JSON.stringify(result.updates), now.toISOString()]);
    await tg.call("sendMessage", {
      chat_id: chatId,
      text: `📈 Atualizar o valor ${result.updates.length > 1 ? "destes investimentos" : "deste investimento"}?\n\n${describeInvestmentUpdates(result.updates, state, today)}`,
      reply_markup: { inline_keyboard: [[{ text: "✅ Atualizar", callback_data: `inv:${id}:ok` }, { text: "✖️ Cancelar", callback_data: `inv:${id}:no` }]] },
      link_preview_options: { is_disabled: true },
    }).catch((e) => console.error(e));
    return;
  }
  if (!result.ok) return void tg.say(chatId, `🤔 ${result.reason}`);

  // regras automáticas da pessoa corrigem o que a IA sugeriu (categoria e nome)
  const d = result.draft;
  const rule = firstRule(state?.rules, { description: `${d.description} ${result.transcript ?? ""}`, amount: d.kind === "income" ? d.amount ?? 0 : -(d.amount ?? 0), source: d.source });
  if (rule) {
    const cat = rule.categoryId ? state?.categories.find((c) => c.id === rule.categoryId && c.kind === d.kind) : undefined;
    if (cat && !(d.splits && d.splits.length > 1)) d.categoryId = cat.id;
    if (rule.rename) d.description = rule.rename;
  }

  // foto da nota ou PDF: fica guardado como comprovante do lançamento (áudio não)
  if (file && media && media.origin !== "audio") {
    try {
      const name = media.origin === "foto" ? `nota-${today}.jpg` : String(msg.document?.file_name ?? "");
      result.draft.attachments = [await saveAttachment(db, userId, file.data, name, now)];
    } catch (e) {
      if (!(e instanceof AttachmentError)) console.error(e); // sem espaço ou formato estranho: segue sem anexo
    }
  }

  const item: InboxItem = { id: randomUUID(), draft: result.draft, origin: media?.origin ?? "texto", text: result.transcript || text, createdAt: now.toISOString() };
  await db.run("INSERT INTO inbox (id, user_id, draft, origin, text, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [item.id, userId, JSON.stringify(item.draft), item.origin, item.text.slice(0, 500), item.createdAt]);

  const missing = [item.draft.amount == null && "o valor", !item.draft.source && "a conta/cartão"].filter(Boolean);
  await tg.say(chatId, [
    "📥 Na caixa de entrada:",
    describeDraft(item.draft, state),
    missing.length ? `\n⚠️ Não identifiquei ${missing.join(" nem ")} — complete ao revisar no app.` : "",
    "\nConfira no Plutus para entrar nos saldos. Errei feio? /desfazer",
  ].filter(Boolean).join("\n"));
}

/* ---------- ligar o bot ---------- */

/** Em produção: registra o webhook no endereço público do servidor. */
export async function setupWebhook(cfg: TelegramConfig, publicUrl: string) {
  const tg = telegramApi(cfg);
  const me = await tg.call<{ username: string }>("getMe");
  cfg.botUsername = me.username;
  await tg.call("setWebhook", {
    url: publicUrl.replace(/\/+$/, "") + "/api/telegram/webhook",
    secret_token: webhookSecret(cfg.token),
    allowed_updates: ["message", "callback_query"],
  });
  return me.username;
}

/** Em desenvolvimento (sem endereço público): busca as mensagens em vez de recebê-las. */
export async function startPolling(db: DB, cfg: TelegramConfig, signal: AbortSignal) {
  const tg = telegramApi(cfg);
  const me = await tg.call<{ username: string }>("getMe");
  cfg.botUsername = me.username;
  await tg.call("deleteWebhook");
  let offset = 0;
  (async () => {
    while (!signal.aborted) {
      try {
        const updates = await tg.call<any[]>("getUpdates", { offset, timeout: 25, allowed_updates: ["message", "callback_query"] }, 35_000);
        for (const u of updates) {
          offset = u.update_id + 1;
          await handleUpdate(db, cfg, u).catch((e) => console.error(e));
        }
      } catch (e) {
        if (!signal.aborted) { console.error(e); await new Promise((r) => setTimeout(r, 5000)); }
      }
    }
  })();
  return me.username;
}
