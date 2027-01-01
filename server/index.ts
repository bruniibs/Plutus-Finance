// Servidor do Plutus: API (/api/*) + front compilado, numa origem só.
//   npm start            -> produção (serve dist/), porta 3000
//   npm run dev          -> o build.mjs sobe este servidor com DEV_PROXY apontando para o esbuild
//
// Variáveis de ambiente:
//   PORT, HOST              porta e interface (padrão 3000 e 127.0.0.1)
//   PLUTUS_DB               caminho do banco (padrão data/plutus.db) ou URL do Turso (libsql://…)
//   PLUTUS_DB_TOKEN         token do Turso (só para banco remoto)
//   PLUTUS_SECURE_COOKIES=1 cookie só por HTTPS (use quando publicar atrás de HTTPS)
//   PLUTUS_TRUST_PROXY=1    confiar em X-Forwarded-For/Host (só atrás de proxy reverso)
//   PLUTUS_INVITE_CODE      se definido, criar conta exige este código (recomendado ao publicar)
//
// Bot do Telegram (opcional, as duas primeiras ligam o bot):
//   TELEGRAM_BOT_TOKEN      token do @BotFather
//   GEMINI_API_KEY          chave da API do Gemini (aistudio.google.com)
//   GEMINI_MODEL            modelo (padrão gemini-3.8-flash)
//   GEMINI_FALLBACK_MODEL   reserva quando o principal está sobrecarregado (padrão gemini-3.5-flash-lite; "" desliga)
//   PLUTUS_PUBLIC_URL       endereço público (no Render vem sozinho em RENDER_EXTERNAL_URL);
//                           sem ele o bot busca as mensagens (modo de desenvolvimento)
//   PLUTUS_TZ               fuso para "hoje" (padrão America/Sao_Paulo)
//   PLUTUS_CRON_SECRET      segredo do agendador que dispara os lembretes todo dia (GitHub Actions)
import { openDb } from "./db";
import { startServer } from "./app";
import { setupWebhook, startPolling, type TelegramConfig } from "./telegram";
import { startReminderClock } from "./reminders";

const port = Number(process.env.PORT ?? 3000);
// em serviços de hospedagem (RENDER etc.) é preciso escutar em todas as interfaces
const host = process.env.HOST ?? (process.env.RENDER ? "0.0.0.0" : "127.0.0.1");
// PLUTUS_DB: caminho de arquivo (padrão) ou URL do Turso (libsql://…), com PLUTUS_DB_TOKEN
const db = await openDb(process.env.PLUTUS_DB ?? "data/plutus.db", process.env.PLUTUS_DB_TOKEN || undefined);

const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
const geminiKey = process.env.GEMINI_API_KEY?.trim();
let telegram: TelegramConfig | undefined;
if (botToken && geminiKey) {
  telegram = {
    token: botToken,
    gemini: { apiKey: geminiKey, model: process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash", fallbackModel: process.env.GEMINI_FALLBACK_MODEL?.trim() },
    timeZone: process.env.PLUTUS_TZ || "America/Sao_Paulo",
  };
} else if (botToken || geminiKey) {
  console.warn("  Bot do Telegram desligado: defina TELEGRAM_BOT_TOKEN e GEMINI_API_KEY (as duas).");
}

const server = await startServer({
  db,
  port,
  host,
  staticDir: "dist",
  devProxy: process.env.DEV_PROXY,
  secureCookies: process.env.PLUTUS_SECURE_COOKIES === "1",
  trustProxy: process.env.PLUTUS_TRUST_PROXY === "1",
  inviteCode: process.env.PLUTUS_INVITE_CODE?.trim() || undefined,
  telegram,
  cronSecret: process.env.PLUTUS_CRON_SECRET?.trim() || undefined,
});
console.log(`\n  Plutus rodando em http://${host === "0.0.0.0" ? "localhost" : host}:${port}\n`);

const polling = new AbortController();
if (telegram) {
  const publicUrl = process.env.PLUTUS_PUBLIC_URL || process.env.RENDER_EXTERNAL_URL;
  // não derruba o site se o Telegram estiver fora do ar: só avisa
  (publicUrl ? setupWebhook(telegram, publicUrl) : startPolling(db, telegram, polling.signal))
    .then((bot) => console.log(`  Bot do Telegram @${bot} ligado (${publicUrl ? "webhook" : "buscando mensagens"}).`))
    .catch((e) => console.error("  Bot do Telegram não ligou:", e instanceof Error ? e.message : e));
  startReminderClock(db, telegram); // lembretes enquanto o servidor está acordado (o agendador cobre o resto)
}

const stop = () => { polling.abort(); server.close(); db.close(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
