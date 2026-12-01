import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { openDb, type DB } from "./db";
import { startServer } from "./app";
import { emptyState } from "../src/store/defaults";

let server: Server;
let db: DB;
let base = "";

before(async () => {
  db = await openDb(":memory:");
  server = await startServer({ db, port: 0 });
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});
after(() => { server.close(); db.close(); });

/** Cliente com "pote de cookies" próprio, como um navegador. */
function client() {
  let cookie = "";
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0].endsWith("=") ? "" : set.split(";")[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, setCookie: set };
  };
  return { call, get cookie() { return cookie; } };
}

let n = 0;
const newEmail = () => `pessoa${++n}@exemplo.com`;

test("cadastro cria sessão em cookie HttpOnly e /me devolve o usuário", async () => {
  const c = client();
  const r = await c.call("POST", "/api/auth/register", { email: " Ana@Exemplo.com ", password: "senha-forte" });
  assert.equal(r.status, 201);
  assert.equal(r.body.user.email, "ana@exemplo.com");
  assert.match(r.setCookie!, /HttpOnly/);
  assert.match(r.setCookie!, /SameSite=Lax/);
  const me = await c.call("GET", "/api/auth/me");
  assert.equal(me.status, 200);
  assert.equal(me.body.user.email, "ana@exemplo.com");
  assert.equal(me.body.user.password_hash, undefined);
});

test("cadastro valida e-mail, senha e duplicidade", async () => {
  const c = client();
  assert.equal((await c.call("POST", "/api/auth/register", { email: "nao-e-email", password: "senha-forte" })).status, 400);
  assert.equal((await c.call("POST", "/api/auth/register", { email: newEmail(), password: "curta" })).status, 400);
  const e = newEmail();
  assert.equal((await c.call("POST", "/api/auth/register", { email: e, password: "senha-forte" })).status, 201);
  assert.equal((await client().call("POST", "/api/auth/register", { email: e.toUpperCase(), password: "outra-senha" })).status, 409);
});

test("senha nunca é guardada em texto", async () => {
  const e = newEmail();
  await client().call("POST", "/api/auth/register", { email: e, password: "minha-senha-123" });
  const row = (await db.get<{ password_hash: string }>("SELECT password_hash FROM users WHERE email = ?", [e]))!;
  assert.ok(row.password_hash.startsWith("scrypt$"));
  assert.ok(!row.password_hash.includes("minha-senha-123"));
});

test("login: senha errada e e-mail inexistente dão a mesma resposta", async () => {
  const e = newEmail();
  await client().call("POST", "/api/auth/register", { email: e, password: "senha-certa" });
  const wrong = await client().call("POST", "/api/auth/login", { email: e, password: "senha-errada" });
  const none = await client().call("POST", "/api/auth/login", { email: newEmail(), password: "senha-errada" });
  assert.equal(wrong.status, 401);
  assert.equal(none.status, 401);
  assert.equal(wrong.body.error, none.body.error);
  const ok = await client().call("POST", "/api/auth/login", { email: e, password: "senha-certa" });
  assert.equal(ok.status, 200);
});

test("sem sessão, os dados não são acessíveis", async () => {
  assert.equal((await client().call("GET", "/api/state")).status, 401);
  assert.equal((await client().call("PUT", "/api/state", { version: 0, state: emptyState() })).status, 401);
  assert.equal((await client().call("GET", "/api/state", undefined, { Cookie: "plutus_sid=inventado" })).status, 401);
});

test("cada usuário só vê os próprios dados", async () => {
  const a = client(), b = client();
  await a.call("POST", "/api/auth/register", { email: newEmail(), password: "senha-forte" });
  await b.call("POST", "/api/auth/register", { email: newEmail(), password: "senha-forte" });
  const s = emptyState();
  s.settings.userName = "Ana";
  assert.equal((await a.call("PUT", "/api/state", { version: 0, state: s })).status, 200);
  const ra = await a.call("GET", "/api/state");
  const rb = await b.call("GET", "/api/state");
  assert.equal(ra.body.state.settings.userName, "Ana");
  assert.equal(ra.body.version, 1);
  assert.equal(rb.body.state, null);
  assert.equal(rb.body.version, 0);
});

test("versão desatualizada é recusada com 409 e devolve os dados atuais", async () => {
  const c = client();
  await c.call("POST", "/api/auth/register", { email: newEmail(), password: "senha-forte" });
  const s = emptyState();
  assert.equal((await c.call("PUT", "/api/state", { version: 0, state: s })).body.version, 1);
  assert.equal((await c.call("PUT", "/api/state", { version: 1, state: { ...s, isDemo: true } })).body.version, 2);
  const stale = await c.call("PUT", "/api/state", { version: 1, state: s });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.version, 2);
  assert.equal(stale.body.state.isDemo, true);
});

test("dados inválidos são recusados; null volta para a tela inicial", async () => {
  const c = client();
  await c.call("POST", "/api/auth/register", { email: newEmail(), password: "senha-forte" });
  assert.equal((await c.call("PUT", "/api/state", { version: 0, state: { qualquer: 1 } })).status, 400);
  assert.equal((await c.call("PUT", "/api/state", { version: 0, state: emptyState() })).status, 200);
  assert.equal((await c.call("PUT", "/api/state", { version: 1, state: null })).status, 200);
  const r = await c.call("GET", "/api/state");
  assert.equal(r.body.state, null);
  assert.equal(r.body.version, 2);
});

test("pedido sem JSON ou de outra origem é recusado (CSRF)", async () => {
  const c = client();
  await c.call("POST", "/api/auth/register", { email: newEmail(), password: "senha-forte" });
  const form = await fetch(base + "/api/state", { method: "PUT", headers: { Cookie: c.cookie, "Content-Type": "text/plain" }, body: "{}" });
  assert.equal(form.status, 415);
  const cross = await c.call("PUT", "/api/state", { version: 0, state: emptyState() }, { Origin: "https://site-malicioso.com" });
  assert.equal(cross.status, 403);
});

test("sair encerra a sessão no servidor", async () => {
  const c = client();
  await c.call("POST", "/api/auth/register", { email: newEmail(), password: "senha-forte" });
  const old = c.cookie;
  await c.call("POST", "/api/auth/logout", {});
  const r = await client().call("GET", "/api/auth/me", undefined, { Cookie: old });
  assert.equal(r.status, 401);
});

test("trocar a senha encerra as outras sessões e exige a senha atual", async () => {
  const e = newEmail();
  const a = client(), b = client();
  await a.call("POST", "/api/auth/register", { email: e, password: "senha-antiga" });
  await b.call("POST", "/api/auth/login", { email: e, password: "senha-antiga" });
  assert.equal((await a.call("POST", "/api/auth/password", { current: "errada", next: "senha-nova-1" })).status, 400);
  assert.equal((await a.call("POST", "/api/auth/password", { current: "senha-antiga", next: "senha-nova-1" })).status, 200);
  assert.equal((await a.call("GET", "/api/auth/me")).status, 200);
  assert.equal((await b.call("GET", "/api/auth/me")).status, 401);
  assert.equal((await client().call("POST", "/api/auth/login", { email: e, password: "senha-nova-1" })).status, 200);
});

test("excluir a conta apaga usuário, sessões e dados", async () => {
  const c = client();
  const r = await c.call("POST", "/api/auth/register", { email: newEmail(), password: "senha-forte" });
  const id = r.body.user.id;
  await c.call("PUT", "/api/state", { version: 0, state: emptyState() });
  assert.equal((await c.call("DELETE", "/api/account", { password: "errada" })).status, 400);
  assert.equal((await c.call("DELETE", "/api/account", { password: "senha-forte" })).status, 200);
  assert.equal((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM states WHERE user_id = ?", [id]))!.n, 0);
  assert.equal((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", [id]))!.n, 0);
  assert.equal((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE id = ?", [id]))!.n, 0);
  assert.equal((await c.call("GET", "/api/auth/me")).status, 401);
});

test("muitas senhas erradas bloqueiam novas tentativas por um tempo", async () => {
  const e = newEmail();
  await client().call("POST", "/api/auth/register", { email: e, password: "senha-certa" });
  let last = 0;
  for (let i = 0; i < 9; i++) last = (await client().call("POST", "/api/auth/login", { email: e, password: "x" })).status;
  assert.equal(last, 429);
  assert.equal((await client().call("POST", "/api/auth/login", { email: e, password: "senha-certa" })).status, 429);
});

test("com código de convite, só cria conta quem tem o código", async () => {
  const db2 = await openDb(":memory:");
  const s2 = await startServer({ db: db2, port: 0, inviteCode: "abre-te-sesamo" });
  const addr = s2.address();
  const url = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  const post = (body: unknown) => fetch(url + "/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  try {
    const h = await (await fetch(url + "/api/health")).json();
    assert.equal(h.inviteRequired, true);
    assert.equal(h.version, "dev");
    assert.equal((await post({ email: "a@exemplo.com", password: "senha-forte" })).status, 403);
    assert.equal((await post({ email: "a@exemplo.com", password: "senha-forte", invite: "errado" })).status, 403);
    assert.equal((await post({ email: "a@exemplo.com", password: "senha-forte", invite: " abre-te-sesamo " })).status, 201);
  } finally { s2.close(); db2.close(); }
});

test("atrás de proxy, aceita a origem pública informada em X-Forwarded-Host", async () => {
  const db2 = await openDb(":memory:");
  const s2 = await startServer({ db: db2, port: 0, trustProxy: true });
  const addr = s2.address();
  const url = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  const post = (headers: Record<string, string>) => fetch(url + "/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://plutus.exemplo.app", ...headers }, body: JSON.stringify({ email: newEmail(), password: "senha-forte" }) });
  try {
    assert.equal((await post({ "X-Forwarded-Host": "plutus.exemplo.app" })).status, 201);
    assert.equal((await post({ "X-Forwarded-Host": "outro.site" })).status, 403);
  } finally { s2.close(); db2.close(); }
});

test("esqueci a senha sem bot configurado: avisa que não está ligado", async () => {
  const res = await fetch(base + "/api/auth/forgot", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "a@b.com" }) });
  assert.equal(res.status, 503);
  const h = await (await fetch(base + "/api/health")).json();
  assert.equal(h.telegramReset, false);
});
