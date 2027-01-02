import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { openDb, type DB } from "./db";
import { startServer } from "./app";
import { webhookSecret, type TelegramConfig } from "./telegram";
import { extractTransaction, type ExtractInput } from "./extract";
import { emptyState } from "../src/store/defaults";
import type { AppState } from "../src/domain/types";
import { describeDraft } from "../src/domain/inbox";
import { migrate } from "../src/store/migrate";
import { applyInboxItem, saveInvestment, saveRule } from "../src/store/actions";
import { investmentStatus } from "../src/domain/investments";

const TOKEN = "123456:TESTE";
let server: Server;
let db: DB;
let base = "";

/** Tudo que o "Telegram" recebeu do servidor. */
const sent: { method: string; body: any }[] = [];
const said = (chat: number) => sent.filter((s) => s.method === "sendMessage" && s.body.chat_id === String(chat)).map((s) => s.body.text as string);
const lastSaid = (chat: number) => said(chat).at(-1) ?? "";

let fileBytes = Buffer.from("FOTO-BYTES");
const extractCalls: ExtractInput[] = [];
let nextExtract: any = null;

const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  if (u.startsWith(`https://api.telegram.org/file/bot${TOKEN}/`)) return new Response(fileBytes);
  const method = u.split("/").at(-1)!;
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  sent.push({ method, body });
  const result = method === "getFile" ? { file_path: "photos/x.jpg", file_size: 10 } : true;
  return new Response(JSON.stringify({ ok: true, result }), { headers: { "Content-Type": "application/json" } });
}) as typeof fetch;

const telegram: TelegramConfig = {
  token: TOKEN,
  gemini: { apiKey: "x", model: "x" },
  botUsername: "plutus_teste_bot",
  fetch: fakeFetch,
  extract: async (input) => { extractCalls.push(input); return nextExtract; },
};

before(async () => {
  db = await openDb(":memory:");
  server = await startServer({ db, port: 0, telegram });
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});
after(() => { server.close(); db.close(); });

function client() {
  let cookie = "";
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  return { call };
}

let updateId = 1000;
async function webhook(update: any, secret = webhookSecret(TOKEN)) {
  const res = await fetch(base + "/api/telegram/webhook", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret },
    body: JSON.stringify(update),
  });
  return res.status;
}
const message = (chat: number, extra: Record<string, unknown>) =>
  ({ update_id: ++updateId, message: { message_id: updateId, chat: { id: chat, type: "private" }, date: 0, ...extra } });

function stateWithAccount(): AppState {
  const s = emptyState();
  s.accounts.push({ id: "nubank", name: "Nubank", institution: "Nubank", type: "digital", initialBalance: 0, color: "#000", icon: "bank", includeInTotal: true, archived: false });
  return s;
}

let n = 0;
async function linkedUser(chat: number) {
  const c = client();
  await c.call("POST", "/api/auth/register", { email: `tg${++n}@exemplo.com`, password: "senha-forte" });
  await c.call("PUT", "/api/state", { version: 0, state: stateWithAccount() });
  const link = await c.call("POST", "/api/telegram/link");
  assert.equal(link.status, 200);
  assert.equal(link.body.url, `https://t.me/plutus_teste_bot?start=${link.body.code}`);
  assert.equal(await webhook(message(chat, { text: `/start ${link.body.code}` })), 200);
  assert.match(lastSaid(chat), /ligado à sua conta/);
  return c;
}

const draftOk = (over: Record<string, unknown> = {}) => ({
  ok: true, transcript: "32,90 mercado no nubank",
  draft: { kind: "expense", description: "Mercado", amount: 3290, date: "2026-11-30", categoryId: null, source: "acc:nubank", installments: 1, notes: "", ...over },
});

test("webhook recusa chamada sem o segredo do Telegram", async () => {
  assert.equal(await webhook(message(1, { text: "oi" }), "errado"), 401);
  assert.equal(await webhook(message(1, { text: "oi" }), ""), 401);
});

test("chat não vinculado recebe instruções e nada é processado", async () => {
  const before = extractCalls.length;
  await webhook(message(77, { text: "gastei 10 no pão" }));
  assert.match(lastSaid(77), /Configurações → Telegram/);
  assert.equal(extractCalls.length, before);
});

test("código inválido não vincula; código só vale uma vez", async () => {
  await webhook(message(78, { text: "/start ABCDEFGH" }));
  assert.match(lastSaid(78), /não vale mais/);

  const c = client();
  await c.call("POST", "/api/auth/register", { email: "codigo@exemplo.com", password: "senha-forte" });
  const { body } = await c.call("POST", "/api/telegram/link");
  await webhook(message(79, { text: `/start ${body.code}` }));
  assert.match(lastSaid(79), /ligado/);
  await webhook(message(80, { text: `/start ${body.code}` })); // outro chat tentando reaproveitar
  assert.match(lastSaid(80), /não vale mais/);
  assert.equal((await c.call("GET", "/api/telegram")).body.linked, true);
});

test("texto vira item na caixa de entrada, com os cadastros da pessoa como contexto", async () => {
  const c = await linkedUser(100);
  nextExtract = draftOk();
  await webhook(message(100, { text: "32,90 mercado no nubank" }));
  const call = extractCalls.at(-1)!;
  assert.equal(call.text, "32,90 mercado no nubank");
  assert.equal(call.state?.accounts[0].id, "nubank");
  assert.match(call.today, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(lastSaid(100), /Mercado · R\$ 32,90 · Nubank/);

  const inbox = await c.call("GET", "/api/inbox");
  assert.equal(inbox.body.items.length, 1);
  assert.equal(inbox.body.items[0].draft.amount, 3290);
  assert.equal(inbox.body.items[0].origin, "texto");
});

test("a mesma atualização reenviada pelo Telegram só é processada uma vez", async () => {
  const c = await linkedUser(101);
  nextExtract = draftOk();
  const u = message(101, { text: "uber 20" });
  await webhook(u);
  await webhook(u);
  assert.equal((await c.call("GET", "/api/inbox")).body.items.length, 1);
});

test("foto: baixa o arquivo e manda para a IA; avisa o que faltou", async () => {
  const c = await linkedUser(102);
  nextExtract = draftOk({ amount: null, source: null });
  await webhook(message(102, { photo: [{ file_id: "pequena", file_size: 5 }, { file_id: "grande", file_size: 9 }], caption: "nota" }));
  assert.equal(sent.filter((s) => s.method === "getFile").at(-1)!.body.file_id, "grande");
  const call = extractCalls.at(-1)!;
  assert.equal(call.file?.mime, "image/jpeg");
  assert.equal(call.file?.data.toString(), "FOTO-BYTES");
  assert.match(lastSaid(102), /Não identifiquei o valor nem a conta\/cartão/);
  assert.equal((await c.call("GET", "/api/inbox")).body.items[0].origin, "foto");
});

test("mensagem que não é lançamento não entra na caixa", async () => {
  const c = await linkedUser(103);
  nextExtract = { ok: false, reason: "Isso parece uma pergunta, não um gasto.", transcript: "quanto gastei?" };
  await webhook(message(103, { text: "quanto gastei?" }));
  assert.match(lastSaid(103), /parece uma pergunta/);
  assert.equal((await c.call("GET", "/api/inbox")).body.items.length, 0);
});

test("/desfazer apaga o último item; app apaga item só da própria conta", async () => {
  const a = await linkedUser(104);
  const b = await linkedUser(105);
  nextExtract = draftOk();
  await webhook(message(104, { text: "a" }));
  await webhook(message(104, { text: "b" }));
  await webhook(message(104, { text: "/desfazer" }));
  assert.match(lastSaid(104), /Apaguei/);
  const items = (await a.call("GET", "/api/inbox")).body.items;
  assert.equal(items.length, 1);

  await b.call("DELETE", `/api/inbox/${items[0].id}`); // outra pessoa: não apaga
  assert.equal((await a.call("GET", "/api/inbox")).body.items.length, 1);
  await a.call("DELETE", `/api/inbox/${items[0].id}`);
  assert.equal((await a.call("GET", "/api/inbox")).body.items.length, 0);
});

test("desvincular pelo app faz o bot parar de aceitar o chat", async () => {
  const c = await linkedUser(106);
  assert.equal((await c.call("DELETE", "/api/telegram")).status, 200);
  assert.equal((await c.call("GET", "/api/telegram")).body.linked, false);
  await webhook(message(106, { text: "pão 8" }));
  assert.match(lastSaid(106), /ligue este chat/);
});

test("vincular de novo troca o chat antigo pelo novo", async () => {
  const c = await linkedUser(107);
  const { body } = await c.call("POST", "/api/telegram/link");
  await webhook(message(108, { text: `/start ${body.code}` }));
  await webhook(message(107, { text: "pão 8" }));
  assert.match(lastSaid(107), /ligue este chat/);
});

test("grupos são ignorados", async () => {
  const before = sent.length;
  await webhook({ update_id: ++updateId, message: { chat: { id: -5, type: "group" }, text: "oi" } });
  assert.equal(sent.length, before);
});

/* ---------- leitura da resposta do Gemini ---------- */

const gemini = (payload: unknown, status = 200) => (async () =>
  new Response(JSON.stringify(status === 200 ? { candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] } : { error: {} }), { status })) as unknown as typeof fetch;

test("extração: confere ids e valores que vieram da IA", async () => {
  const s = stateWithAccount();
  const food = s.categories.find((c) => c.kind === "expense")!;
  const base = { ehLancamento: true, motivo: "", transcript: "t", kind: "expense", description: "  Padaria  ", date: "2026-11-29", installments: 3, notes: "" };

  const ok = await extractTransaction({ apiKey: "k", model: "m", fetch: gemini({ ...base, amountCents: 1250, categoryId: food.id, sourceType: "account", sourceId: "nubank" }) }, { text: "x", state: s, today: "2026-11-30" });
  assert.ok(ok.ok);
  if (ok.ok === true) {
    assert.deepEqual([ok.draft.amount, ok.draft.categoryId, ok.draft.source, ok.draft.description, ok.draft.date], [1250, food.id, "acc:nubank", "Padaria", "2026-11-29"]);
    assert.equal(ok.draft.installments, 1); // parcelas só valem para cartão
  }

  const bad = await extractTransaction({ apiKey: "k", model: "m", fetch: gemini({ ...base, amountCents: -5, date: "ontem", categoryId: "inventada", sourceType: "card", sourceId: "nubank" }) }, { text: "x", state: s, today: "2026-11-30" });
  assert.ok(bad.ok);
  if (bad.ok === true) assert.deepEqual([bad.draft.amount, bad.draft.date, bad.draft.categoryId, bad.draft.source], [null, "2026-11-30", null, null]);

  const no = await extractTransaction({ apiKey: "k", model: "m", fetch: gemini({ ...base, ehLancamento: false, motivo: "Só um oi." }) }, { text: "oi", state: s, today: "2026-11-30" });
  assert.deepEqual(no.ok ? null : no.reason, "Só um oi.");

  await assert.rejects(extractTransaction({ apiKey: "k", model: "m", fetch: gemini({}, 429) }, { text: "x", state: s, today: "2026-11-30" }), /limite de uso/);
});

test("extração: compra dividida em categorias (a principal fica com o resto)", async () => {
  const s = stateWithAccount();
  const cat = (n: string) => s.categories.find((c) => c.name === n)!.id;
  const base = { ehLancamento: true, motivo: "", transcript: "t", kind: "expense", description: "Mercado", date: "2026-11-29", installments: 1, notes: "", sourceType: "account", sourceId: "nubank", categoryId: cat("Mercado") };
  const run = (amountCents: number, outras: unknown) => extractTransaction({ apiKey: "k", model: "m", fetch: gemini({ ...base, amountCents, outrasCategorias: outras }) }, { text: "x", state: s, today: "2026-11-30" });

  const ok = await run(25000, [{ categoryId: cat("Lanches"), amountCents: 3000 }, { categoryId: cat("Farmácia"), amountCents: 2500 }]);
  assert.ok(ok.ok);
  if (ok.ok === true) {
    assert.equal(ok.draft.categoryId, cat("Mercado"));
    assert.deepEqual(ok.draft.splits, [{ categoryId: cat("Mercado"), amount: 19500 }, { categoryId: cat("Lanches"), amount: 3000 }, { categoryId: cat("Farmácia"), amount: 2500 }]);
    assert.match(describeDraft(ok.draft, s), /Mercado R\$\s195,00 \+ Lanches R\$\s30,00 \+ Farmácia R\$\s25,00/);
  }
  // categoria inventada é ignorada; partes que passam do total anulam a divisão
  const odd = await run(25000, [{ categoryId: "inventada", amountCents: 3000 }, { categoryId: cat("Lanches"), amountCents: 1000 }]);
  if (odd.ok === true) assert.deepEqual(odd.draft.splits!.map((p) => p.amount), [24000, 1000]);
  const over = await run(2000, [{ categoryId: cat("Lanches"), amountCents: 3000 }]);
  if (over.ok === true) assert.equal(over.draft.splits, null);
  const none = await run(2000, []);
  if (none.ok === true) assert.equal(none.draft.splits, null);
});

test("extração: Google sobrecarregado (503) tenta de novo e depois usa o modelo reserva", async () => {
  const s = stateWithAccount();
  const okBody = { ehLancamento: true, motivo: "", transcript: "t", kind: "expense", description: "Pão", amountCents: 800, date: "2026-11-30", categoryId: null, sourceType: null, sourceId: null, installments: 1, notes: "", outrasCategorias: [] };
  const seq = (statuses: number[]) => {
    const models: string[] = [];
    const f = (async (url: string) => {
      models.push(decodeURIComponent(String(url).split("/models/")[1].split(":")[0]));
      const st = statuses[models.length - 1] ?? 200;
      return new Response(JSON.stringify(st === 200 ? { candidates: [{ content: { parts: [{ text: JSON.stringify(okBody) }] } }] } : { error: {} }), { status: st });
    }) as unknown as typeof fetch;
    return { f, models };
  };
  const cfg = (f: typeof fetch) => ({ apiKey: "k", model: "principal", fallbackModel: "reserva", retryDelayMs: 0, fetch: f });
  const input = { text: "pão 8", state: s, today: "2026-11-30" };

  const a = seq([503, 503, 200]);
  const r = await extractTransaction(cfg(a.f), input);
  assert.ok(r.ok);
  assert.deepEqual(a.models, ["principal", "principal", "reserva"]);

  const b = seq([503, 200]);
  assert.ok((await extractTransaction(cfg(b.f), input)).ok);
  assert.deepEqual(b.models, ["principal", "principal"]);

  const c = seq([503, 503, 503]);
  await assert.rejects(extractTransaction(cfg(c.f), input), /sobrecarregada/);

  const d = seq([429, 200]); // sem cota no principal: vai direto para a reserva
  assert.ok((await extractTransaction(cfg(d.f), input)).ok);
  assert.deepEqual(d.models, ["principal", "reserva"]);

  const e = seq([400]); // erro de configuração: não insiste
  await assert.rejects(extractTransaction(cfg(e.f), input), /erro 400/);
  assert.deepEqual(e.models, ["principal"]);
});

test("extração: modelo reserva inexistente não esconde o motivo real", async () => {
  const s = stateWithAccount();
  let n = 0;
  const f = (async () => new Response("{}", { status: ++n <= 2 ? 503 : 404 })) as unknown as typeof fetch;
  await assert.rejects(extractTransaction({ apiKey: "k", model: "principal", fallbackModel: "nao-existe", retryDelayMs: 0, fetch: f }, { text: "x", state: s, today: "2026-11-30" }), /sobrecarregada/);
});

/* ---------- esqueci minha senha ---------- */

test("esqueci a senha: código pelo Telegram, troca a senha, desconecta os outros e entra", async () => {
  const chat = 501;
  const c = await linkedUser(chat);
  const email = `tg${n}@exemplo.com`;
  const health = await client().call("GET", "/api/health");
  assert.equal(health.body.telegramReset, true);

  const anon = client();
  assert.equal((await anon.call("POST", "/api/auth/forgot", { email })).status, 200);
  const msg = lastSaid(chat);
  const code = /: ([A-Z2-9]{8})/.exec(msg)?.[1];
  assert.ok(code, msg);

  // e-mail sem conta: mesma resposta, nada enviado
  const before = sent.length;
  assert.equal((await anon.call("POST", "/api/auth/forgot", { email: "ninguem@exemplo.com" })).status, 200);
  assert.equal(sent.length, before);

  assert.equal((await anon.call("POST", "/api/auth/reset", { email, code: "ERRADO12", next: "senha-nova-123" })).status, 400);
  assert.equal((await anon.call("POST", "/api/auth/reset", { email, code, next: "curta" })).status, 400);
  const ok = await anon.call("POST", "/api/auth/reset", { email, code: code!.toLowerCase().slice(0, 4) + "-" + code!.slice(4), next: "senha-nova-123" });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.email, email);
  assert.equal((await anon.call("GET", "/api/auth/me")).status, 200); // já entrou
  assert.equal((await c.call("GET", "/api/auth/me")).status, 401); // outro aparelho saiu
  assert.match(lastSaid(chat), /redefinida/);

  // código só vale uma vez; senha nova funciona, a antiga não
  assert.equal((await anon.call("POST", "/api/auth/reset", { email, code, next: "outra-senha-123" })).status, 400);
  assert.equal((await client().call("POST", "/api/auth/login", { email, password: "senha-forte" })).status, 401);
  assert.equal((await client().call("POST", "/api/auth/login", { email, password: "senha-nova-123" })).status, 200);
});

test("esqueci a senha: código chutado é bloqueado depois de algumas tentativas", async () => {
  const chat = 502;
  await linkedUser(chat);
  const email = `tg${n}@exemplo.com`;
  const anon = client();
  await anon.call("POST", "/api/auth/forgot", { email });
  const code = /: ([A-Z2-9]{8})/.exec(lastSaid(chat))![1];
  for (let i = 0; i < 5; i++) assert.equal((await anon.call("POST", "/api/auth/reset", { email, code: "AAAAAAA" + i, next: "senha-nova-123" })).status, 400);
  assert.equal((await anon.call("POST", "/api/auth/reset", { email, code, next: "senha-nova-123" })).status, 429);
});

/* ---------- atualizar investimentos pelo bot ---------- */

const callback = (chat: number, data: string, messageId = 1) =>
  ({ update_id: ++updateId, callback_query: { id: `q${updateId}`, from: { id: chat }, data, message: { message_id: messageId, chat: { id: chat, type: "private" } } } });
const lastEdit = () => sent.filter((x) => x.method === "editMessageText").at(-1)?.body.text as string;

test("investimento pelo bot: pergunta com botões e só grava ao confirmar", async () => {
  const chat = 601;
  const c = await linkedUser(chat);
  const cur = await c.call("GET", "/api/state");
  const s = saveInvestment(migrate(cur.body.state), { name: "CDB Inter", kind: "renda_fixa", institution: "Inter", maturity: null, notes: "", startAmount: 100000, startDate: "2026-01-05" }, "2026-01-05");
  const put = await c.call("PUT", "/api/state", { version: cur.body.version, state: s });
  const v0 = put.body.version;
  const invId = s.investments[0].id;

  nextExtract = { ok: "investimentos", transcript: "o cdb tá em 1050", updates: [{ investmentId: invId, value: 105000 }] };
  await webhook(message(chat, { text: "o cdb tá em 1050" }));
  const ask = sent.filter((x) => x.method === "sendMessage" && x.body.chat_id === String(chat)).at(-1)!;
  assert.match(ask.body.text, /CDB Inter: R\$\s1\.000,00 → R\$\s1\.050,00 \(\+R\$\s50,00\)/);
  const [ok] = ask.body.reply_markup.inline_keyboard[0].map((b: any) => b.callback_data);
  assert.equal((await c.call("GET", "/api/state")).body.version, v0); // nada mudou ainda

  // outro chat (não vinculado a esta conta) não confirma
  await webhook(callback(999, ok));
  assert.equal((await c.call("GET", "/api/state")).body.version, v0);

  await webhook(callback(chat, ok, 7));
  const after = await c.call("GET", "/api/state");
  assert.equal(after.body.version, v0 + 1);
  const inv = after.body.state.investments[0];
  assert.equal(investmentStatus(inv, "2099-01-01").value, 105000);
  assert.equal(inv.entries.at(-1).note, "pelo Telegram");
  assert.match(lastEdit(), /Valor atualizado: CDB Inter/);

  // tocar de novo no mesmo botão: já resolvido
  await webhook(callback(chat, ok, 7));
  assert.match(lastEdit(), /já foi resolvido/);
  assert.equal((await c.call("GET", "/api/state")).body.version, v0 + 1);

  // cancelar não grava nada
  nextExtract = { ok: "investimentos", transcript: "x", updates: [{ investmentId: invId, value: 999900 }] };
  await webhook(message(chat, { text: "cdb 9999" }));
  const ask2 = sent.filter((x) => x.method === "sendMessage" && x.body.chat_id === String(chat)).at(-1)!;
  await webhook(callback(chat, ask2.body.reply_markup.inline_keyboard[0][1].callback_data));
  assert.match(lastEdit(), /Cancelado/);
  assert.equal((await c.call("GET", "/api/state")).body.version, v0 + 1);
});

test("extração: atualização de investimento só com ids que existem", async () => {
  const s = saveInvestment(stateWithAccount(), { name: "Tesouro", kind: "tesouro", institution: "", maturity: null, notes: "", startAmount: 50000, startDate: "2026-11-01" }, "2026-11-30");
  const id = s.investments[0].id;
  const base = { ehLancamento: false, motivo: "", transcript: "print", kind: "expense", description: "", amountCents: null, date: "2026-11-30", categoryId: null, sourceType: null, sourceId: null, installments: 1, notes: "", outrasCategorias: [] };
  const r = await extractTransaction({ apiKey: "k", model: "m", fetch: gemini({ ...base, atualizacoesInvestimento: [{ investmentId: id, valueCents: 51234 }, { investmentId: "inventado", valueCents: 1 }, { investmentId: id, valueCents: -3 }] }) }, { text: "", state: s, today: "2026-11-30" });
  assert.equal(r.ok, "investimentos");
  if (r.ok === "investimentos") assert.deepEqual(r.updates, [{ investmentId: id, value: 51234 }]);
  const none = await extractTransaction({ apiKey: "k", model: "m", fetch: gemini({ ...base, motivo: "Aplicações se registram no app.", atualizacoesInvestimento: [{ investmentId: "inventado", valueCents: 1 }] }) }, { text: "apliquei 500", state: s, today: "2026-11-30" });
  assert.equal(none.ok, false);
});

test("foto de nota vira comprovante do item (e vai junto ao confirmar)", async () => {
  const c = await linkedUser(701);
  fileBytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("nota-fiscal")]);
  try {
    nextExtract = draftOk();
    await webhook(message(701, { photo: [{ file_id: "nota", file_size: 20 }] }));
    const item = (await c.call("GET", "/api/inbox")).body.items[0];
    const att = item.draft.attachments?.[0];
    assert.ok(att, "o rascunho tem o comprovante");
    assert.equal(att.mime, "image/jpeg");
    const s = applyInboxItem(migrate((await c.call("GET", "/api/state")).body.state), item);
    assert.deepEqual(s.transactions.at(-1)!.attachments, [att]);
    // áudio não vira comprovante
    nextExtract = draftOk();
    await webhook(message(701, { voice: { file_id: "voz", mime_type: "audio/ogg", file_size: 20 } }));
    const items = (await c.call("GET", "/api/inbox")).body.items;
    assert.equal(items.at(-1).draft.attachments, undefined);
  } finally {
    fileBytes = Buffer.from("FOTO-BYTES");
  }
});

/* ---------- lembretes ---------- */

test("lembretes: manda o aviso do dia uma vez só e o resumo na segunda; respeita quem desligou", async () => {
  const { runReminders } = await import("./reminders");
  const chat = 801;
  const c = await linkedUser(chat);
  const cur = await c.call("GET", "/api/state");
  const s = migrate(cur.body.state);
  // conta a pagar "hoje" (segunda, 11/01/2027, 9h em Brasília)
  s.transactions.push({ id: "luz", kind: "expense", description: "Conta de luz", amount: 18990, date: "2027-01-11", dueDate: "2027-01-11", status: "pending", paidAt: null,
    accountId: "nubank", toAccountId: null, cardId: null, invoice: null, categoryId: null, paymentMethod: "", notes: "", tags: [], installment: null, createdAt: "" });
  const put = await c.call("PUT", "/api/state", { version: cur.body.version, state: s });
  assert.equal(put.status, 200);
  const monday = new Date("2027-01-11T12:00:00Z");
  const before = said(chat).length;
  await runReminders(db, telegram, monday);
  const got = said(chat).slice(before);
  assert.ok(got.some((t) => /Bom dia/.test(t) && /Pagar hoje: Conta de luz — R\$\s189,90/.test(t)), got.join("\n---\n"));
  assert.ok(got.some((t) => /Sua semana/.test(t)), "segunda tem resumo");
  // chamar de novo no mesmo dia não repete
  const n = said(chat).length;
  await runReminders(db, telegram, new Date("2027-01-11T15:00:00Z"));
  assert.equal(said(chat).length, n);
  // desligou os lembretes no app: nada no dia seguinte
  const cur2 = await c.call("GET", "/api/state");
  await c.call("PUT", "/api/state", { version: cur2.body.version, state: { ...cur2.body.state, settings: { ...cur2.body.state.settings, reminders: { daily: false, weekly: false } } } });
  await runReminders(db, telegram, new Date("2027-01-12T12:00:00Z"));
  assert.equal(said(chat).length, n);
});

test("lembretes: /hoje responde na hora e o agendador exige o segredo", async () => {
  const chat = 802;
  await linkedUser(chat);
  await webhook(message(chat, { text: "/hoje" }));
  assert.match(lastSaid(chat), /Nada vencendo hoje nem amanhã|Bom dia/);
  await webhook(message(chat, { text: "/resumo" }));
  assert.match(lastSaid(chat), /Sua semana/);
  // este servidor de teste não tem segredo configurado: sempre recusa
  const res = await fetch(base + "/api/cron/reminders", { method: "POST", headers: { Authorization: "Bearer qualquer" } });
  assert.equal(res.status, 401);
});

test("regras automáticas corrigem a categoria e o nome do que a IA sugeriu", async () => {
  const chat = 901;
  const c = await linkedUser(chat);
  const cur = await c.call("GET", "/api/state");
  let s = migrate(cur.body.state);
  const transporte = s.categories.find((x) => x.name === "Transporte")!.id;
  s = saveRule(s, { name: "Corridas", terms: "uber", direction: "out", min: null, max: null, sourceId: null, categoryId: transporte, rename: "Uber", tags: [], transferTo: null, ignore: false, active: true });
  await c.call("PUT", "/api/state", { version: cur.body.version, state: s });
  nextExtract = draftOk({ description: "UBER DO BRASIL", amount: 2350, categoryId: null });
  await webhook(message(chat, { text: "uber 23,50" }));
  const item = (await c.call("GET", "/api/inbox")).body.items.at(-1);
  assert.equal(item.draft.categoryId, transporte);
  assert.equal(item.draft.description, "Uber");
});
