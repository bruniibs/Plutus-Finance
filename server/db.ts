import { createClient, type Client, type InValue } from "@libsql/client";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Banco SQLite via libSQL: o mesmo código fala com um arquivo local (desenvolvimento)
 * ou com um banco Turso na nuvem (produção gratuita, onde o servidor não tem disco).
 *
 * Os dados financeiros de cada usuário ficam num documento JSON único (`states.data`), com
 * número de versão para detectar gravações concorrentes (duas abas, dois aparelhos).
 * As regras financeiras continuam todas em src/domain e trabalham sobre esse documento.
 */
export interface DB {
  get<T>(sql: string, args?: InValue[]): Promise<T | undefined>;
  all<T>(sql: string, args?: InValue[]): Promise<T[]>;
  run(sql: string, args?: InValue[]): Promise<{ changes: number }>;
  /** Vários comandos numa transação de escrita (tudo ou nada). */
  batch(stmts: { sql: string; args?: InValue[] }[]): Promise<void>;
  close(): void;
}

/** Cada migração é uma lista de comandos; idempotentes para bancos criados por versões anteriores. */
const MIGRATIONS: string[][] = [
  [
    `CREATE TABLE IF NOT EXISTS users (
       id TEXT PRIMARY KEY,
       email TEXT NOT NULL UNIQUE,
       password_hash TEXT NOT NULL,
       created_at TEXT NOT NULL
     )`,
    `CREATE TABLE IF NOT EXISTS sessions (
       token_hash TEXT PRIMARY KEY,
       user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       created_at TEXT NOT NULL,
       expires_at TEXT NOT NULL
     )`,
    `CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)`,
    `CREATE TABLE IF NOT EXISTS states (
       user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
       data TEXT,
       version INTEGER NOT NULL,
       updated_at TEXT NOT NULL
     )`,
  ],
  // v2: caixa de entrada + bot do Telegram
  [
    `CREATE TABLE IF NOT EXISTS inbox (
       id TEXT PRIMARY KEY,
       user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       draft TEXT NOT NULL,
       origin TEXT NOT NULL,
       text TEXT NOT NULL,
       created_at TEXT NOT NULL
     )`,
    `CREATE INDEX IF NOT EXISTS inbox_user ON inbox(user_id, created_at)`,
    // um chat do Telegram por conta (e vice-versa)
    `CREATE TABLE IF NOT EXISTS telegram_links (
       chat_id TEXT PRIMARY KEY,
       user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
       created_at TEXT NOT NULL
     )`,
    // código de uso único (10 min) gerado no app para vincular o chat; só o hash fica guardado
    `CREATE TABLE IF NOT EXISTS telegram_codes (
       code_hash TEXT PRIMARY KEY,
       user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       expires_at TEXT NOT NULL
     )`,
    // o Telegram reenvia a mesma mensagem se o servidor demorar (ex.: acordando): processa só uma vez
    `CREATE TABLE IF NOT EXISTS telegram_updates (
       update_id INTEGER PRIMARY KEY,
       received_at TEXT NOT NULL
     )`,
  ],
  // v3: "esqueci minha senha" — código de uso único mandado pelo Telegram; só o hash fica guardado
  [
    `CREATE TABLE IF NOT EXISTS password_resets (
       code_hash TEXT PRIMARY KEY,
       user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       expires_at TEXT NOT NULL
     )`,
  ],
  // v4: ações do bot esperando o "Confirmar" (ex.: atualizar o valor dos investimentos)
  [
    `CREATE TABLE IF NOT EXISTS pending_actions (
       id TEXT PRIMARY KEY,
       user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       payload TEXT NOT NULL,
       created_at TEXT NOT NULL
     )`,
  ],
  // v5: comprovantes (foto da nota, PDF) — fora do documento de estado para o salvamento continuar leve
  [
    `CREATE TABLE IF NOT EXISTS attachments (
       id TEXT PRIMARY KEY,
       user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       mime TEXT NOT NULL,
       name TEXT NOT NULL,
       size INTEGER NOT NULL,
       data BLOB NOT NULL,
       created_at TEXT NOT NULL
     )`,
    `CREATE INDEX IF NOT EXISTS attachments_user ON attachments(user_id, created_at)`,
  ],
  // v6: lembretes do bot já enviados (o agendador pode chamar mais de uma vez no dia)
  [
    `CREATE TABLE IF NOT EXISTS reminders_sent (
       user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       key TEXT NOT NULL,
       sent_at TEXT NOT NULL,
       PRIMARY KEY (user_id, key)
     )`,
  ],
];

/** Aceita caminho de arquivo ("data/plutus.db"), ":memory:" ou URL do Turso ("libsql://…"). */
function toUrl(location: string) {
  if (location === ":memory:" || /^[a-z]+:/i.test(location) && !/^[a-z]:[\\/]/i.test(location)) return location;
  mkdirSync(dirname(location), { recursive: true });
  return "file:" + location.replace(/\\/g, "/");
}

export async function openDb(location: string, authToken?: string): Promise<DB> {
  const client: Client = createClient({ url: toUrl(location), authToken });
  const db: DB = {
    async get<T>(sql: string, args: InValue[] = []) {
      const r = await client.execute({ sql, args });
      return r.rows[0] as unknown as T | undefined;
    },
    async all<T>(sql: string, args: InValue[] = []) {
      const r = await client.execute({ sql, args });
      return r.rows as unknown as T[];
    },
    async run(sql: string, args: InValue[] = []) {
      const r = await client.execute({ sql, args });
      return { changes: r.rowsAffected };
    },
    async batch(stmts) {
      await client.batch(stmts.map((s) => ({ sql: s.sql, args: s.args ?? [] })), "write");
    },
    close: () => client.close(),
  };

  await db.run("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  const row = await db.get<{ v: number | null }>("SELECT MAX(version) AS v FROM schema_migrations");
  for (let v = row?.v ?? 0; v < MIGRATIONS.length; v++) {
    await db.batch([
      ...MIGRATIONS[v].map((sql) => ({ sql })),
      { sql: "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)", args: [v + 1, new Date().toISOString()] },
    ]);
  }
  return db;
}
