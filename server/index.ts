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
import { openDb } from "./db";
import { startServer } from "./app";

const port = Number(process.env.PORT ?? 3000);
// em serviços de hospedagem (RENDER etc.) é preciso escutar em todas as interfaces
const host = process.env.HOST ?? (process.env.RENDER ? "0.0.0.0" : "127.0.0.1");
// PLUTUS_DB: caminho de arquivo (padrão) ou URL do Turso (libsql://…), com PLUTUS_DB_TOKEN
const db = await openDb(process.env.PLUTUS_DB ?? "data/plutus.db", process.env.PLUTUS_DB_TOKEN || undefined);

const server = await startServer({
  db,
  port,
  host,
  staticDir: "dist",
  devProxy: process.env.DEV_PROXY,
  secureCookies: process.env.PLUTUS_SECURE_COOKIES === "1",
  trustProxy: process.env.PLUTUS_TRUST_PROXY === "1",
  inviteCode: process.env.PLUTUS_INVITE_CODE?.trim() || undefined,
});
console.log(`\n  Plutus rodando em http://${host === "0.0.0.0" ? "localhost" : host}:${port}\n`);

const stop = () => { server.close(); db.close(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
