import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import type { DB } from "./db";

/* ---------- Senhas (scrypt, sal por usuário) ---------- */

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

function scryptAsync(password: string, salt: Buffer, keylen: number, opts: { N: number; r: number; p: number }) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, keylen, { ...opts, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, SCRYPT.keylen, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, N, r, p, salt, key] = stored.split("$");
  if (alg !== "scrypt" || !salt || !key) return false;
  const expected = Buffer.from(key, "base64");
  const got = await scryptAsync(password, Buffer.from(salt, "base64"), expected.length, { N: +N, r: +r, p: +p });
  return got.length === expected.length && timingSafeEqual(got, expected);
}

/** Hash fixo usado quando o e-mail não existe, para o tempo de resposta não revelar quem tem conta. */
let dummyHash: Promise<string> | null = null;
export const dummyPasswordHash = () => (dummyHash ??= hashPassword(randomBytes(12).toString("hex")));

/* ---------- Validação de entrada ---------- */

export const normalizeEmail = (e: unknown) => (typeof e === "string" ? e.trim().toLowerCase() : "");
export const validEmail = (e: string) => e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
export function passwordProblem(p: unknown): string | null {
  if (typeof p !== "string" || p.length < 8) return "A senha precisa ter pelo menos 8 caracteres.";
  if (p.length > 200) return "A senha é longa demais.";
  return null;
}

/* ---------- Usuários ---------- */

export interface User {
  id: string;
  email: string;
  createdAt: string;
}
interface UserRow { id: string; email: string; password_hash: string; created_at: string }
const toUser = (r: UserRow): User => ({ id: r.id, email: r.email, createdAt: r.created_at });

export function findUserByEmail(db: DB, email: string) {
  return db.get<UserRow>("SELECT * FROM users WHERE email = ?", [email]);
}
export function findUserById(db: DB, id: string) {
  return db.get<UserRow>("SELECT * FROM users WHERE id = ?", [id]);
}

export async function createUser(db: DB, email: string, password: string): Promise<User> {
  const hash = await hashPassword(password);
  const row: UserRow = { id: randomUUID(), email, password_hash: hash, created_at: new Date().toISOString() };
  await db.run("INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)", [row.id, row.email, row.password_hash, row.created_at]);
  return toUser(row);
}

export async function setPassword(db: DB, userId: string, password: string) {
  await db.run("UPDATE users SET password_hash = ? WHERE id = ?", [await hashPassword(password), userId]);
}

export const publicUser = (r: UserRow) => toUser(r);

/* ---------- Sessões (token aleatório no cookie; só o hash fica no banco) ---------- */

export const SESSION_DAYS = 30;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export async function createSession(db: DB, userId: string, now = new Date()): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(now.getTime() + SESSION_DAYS * 86400_000);
  await db.run("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)", [sha256(token), userId, now.toISOString(), expires.toISOString()]);
  return token;
}

/** Devolve o usuário da sessão e renova o prazo (sessão deslizante) quando passou da metade. */
export async function sessionUser(db: DB, token: string | undefined, now = new Date()): Promise<User | null> {
  if (!token) return null;
  const h = sha256(token);
  const row = await db.get<UserRow & { expires_at: string }>("SELECT s.expires_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?", [h]);
  if (!row) return null;
  const exp = new Date(row.expires_at).getTime();
  if (exp <= now.getTime()) {
    await db.run("DELETE FROM sessions WHERE token_hash = ?", [h]);
    return null;
  }
  if (exp - now.getTime() < (SESSION_DAYS / 2) * 86400_000)
    await db.run("UPDATE sessions SET expires_at = ? WHERE token_hash = ?", [new Date(now.getTime() + SESSION_DAYS * 86400_000).toISOString(), h]);
  return toUser(row);
}

export async function deleteSession(db: DB, token: string) {
  await db.run("DELETE FROM sessions WHERE token_hash = ?", [sha256(token)]);
}

/** Encerra as outras sessões do usuário (troca de senha). */
export async function deleteOtherSessions(db: DB, userId: string, keepToken: string) {
  await db.run("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?", [userId, sha256(keepToken)]);
}

export async function purgeExpiredSessions(db: DB, now = new Date()) {
  await db.run("DELETE FROM sessions WHERE expires_at <= ?", [now.toISOString()]);
}

/* ---------- Limite de tentativas de login (memória do processo) ---------- */

export class Throttle {
  private hits = new Map<string, { n: number; until: number }>();
  constructor(private max = 8, private windowMs = 15 * 60_000) {}
  blocked(key: string, now = Date.now()) {
    const h = this.hits.get(key);
    if (!h || h.until < now) return false;
    return h.n >= this.max;
  }
  fail(key: string, now = Date.now()) {
    const h = this.hits.get(key);
    if (!h || h.until < now) this.hits.set(key, { n: 1, until: now + this.windowMs });
    else h.n++;
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.until < now) this.hits.delete(k);
  }
  reset(key: string) {
    this.hits.delete(key);
  }
}
