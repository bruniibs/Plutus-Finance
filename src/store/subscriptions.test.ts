import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "./defaults";
import * as A from "./actions";
import { migrate } from "./migrate";
import { detectSubscriptions, merchantKey, priceAlerts } from "../domain/subscriptions";
import { nextOccurrence } from "../domain/recurrence";
import type { AppState } from "../domain/types";

const TODAY = "2027-01-10";

function setup(): AppState {
  let s = emptyState();
  s = A.saveAccount(s, { id: "a1", name: "Conta", institution: "", type: "corrente", initialBalance: 500000, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveCard(s, { id: "c1", name: "Cartão", nickname: "", institution: "", brand: "Visa", limit: 500000, closingDay: 5, dueDay: 12, color: "", paymentAccountId: "a1", archived: false });
  return s;
}
const cat = (s: AppState, n: string) => s.categories.find((c) => c.name === n)?.id ?? null;
const pay = (s: AppState, description: string, amount: number, date: string, categoryId: string | null = null) =>
  A.saveTransaction(s, { kind: "expense", description, amount, date, dueDate: null, status: "paid", accountId: "a1", toAccountId: null, categoryId, paymentMethod: "Débito", notes: "", tags: [] });
const buy = (s: AppState, description: string, amount: number, date: string) =>
  A.saveCardPurchase(s, { description, amount, date, installments: 1, cardId: "c1", categoryId: null, notes: "", tags: [], firstInvoice: null });

test("nome do lojista: tira prefixo do banco, intermediário, cidade e códigos", () => {
  assert.equal(merchantKey("PAYPAL *NETFLIX.COM SAO PAULO"), "netflix");
  assert.equal(merchantKey("Netflix.com"), "netflix");
  assert.equal(merchantKey("Compra no cartão - Spotify P2A3B4C"), "spotify");
  assert.equal(merchantKey("Pix enviado - Smart Fit Academia 0042"), "smart fit");
  assert.equal(merchantKey("12/34 5678"), "");
});

test("acha a assinatura mensal (mesmo com descrição variando) e ignora compras avulsas e gastos irregulares", () => {
  let s = setup();
  for (const [d, desc] of [["2026-09-05", "NETFLIX.COM"], ["2026-10-05", "Netflix.com SP"], ["2026-11-06", "PAYPAL *NETFLIX"], ["2026-12-05", "NETFLIX.COM"]] as const)
    s = buy(s, desc, 3990, d);
  // mercado toda semana com valores bem diferentes: não é assinatura
  for (const [d, v] of [["2026-11-02", 18000], ["2026-11-09", 4500], ["2026-11-20", 32000], ["2026-12-01", 9000], ["2026-12-15", 21000]] as const)
    s = pay(s, "Supermercado Bom Preço", v, d);
  // mesma loja: assinatura de 14,90 + compras avulsas grandes
  for (const d of ["2026-10-12", "2026-11-12", "2026-12-12"]) s = pay(s, "Amazon Prime", 1490, d, cat(s, "Streaming"));
  s = pay(s, "Amazon Prime", 25000, "2026-11-28");
  // só duas vezes: ainda é cedo para dizer
  s = pay(s, "Deezer", 2290, "2026-11-20"); s = pay(s, "Deezer", 2290, "2026-12-20");

  const found = detectSubscriptions(s, TODAY);
  assert.deepEqual(found.map((d) => d.name), ["Netflix", "Amazon Prime"]);
  const n = found[0];
  assert.equal(n.frequency, "monthly");
  assert.equal(n.amount, 3990);
  assert.equal(n.yearly, 3990 * 12);
  assert.equal(n.count, 4);
  assert.equal(n.cardId, "c1");
  assert.equal(n.next, "2027-01-05");
  assert.equal(n.day, 5);
  const amz = found[1];
  assert.equal(amz.count, 3); // a compra de R$ 250 ficou de fora
  assert.equal(amz.categoryId, cat(s, "Streaming"));
});

test("parou de cobrar há mais de 50 dias: não sugere; anual aparece com 2 cobranças", () => {
  let s = setup();
  for (const d of ["2026-06-01", "2026-07-01", "2026-08-01", "2026-09-01"]) s = pay(s, "Globoplay", 2490, d);
  s = pay(s, "Google One anual", 11990, "2025-03-08"); s = pay(s, "Google One anual", 11990, "2026-03-08");
  const found = detectSubscriptions(s, TODAY);
  assert.deepEqual(found.map((d) => [d.name, d.frequency, d.monthly]), [["Google One", "annual", 999]]);
  assert.equal(found[0].next, "2027-03-08");
});

test("subiu de preço: a sugestão mostra o antes e o depois", () => {
  let s = setup();
  for (const [d, v] of [["2026-09-10", 2190], ["2026-10-10", 2190], ["2026-11-10", 2190], ["2026-12-10", 2390]] as const) s = pay(s, "Spotify", v, d);
  const [sp] = detectSubscriptions(s, TODAY);
  assert.deepEqual(sp.priceChange, { from: 2190, to: 2390, date: "2026-12-10" });
  assert.equal(sp.amount, 2390);
});

test("virar recorrência: começa na próxima cobrança, leva as antigas junto e some das sugestões", () => {
  const T2 = "2027-01-02";
  let s = setup();
  for (const d of ["2026-10-05", "2026-11-05", "2026-12-05"]) s = buy(s, "Netflix", 3990, d);
  const [det] = detectSubscriptions(s, T2);
  const before = s.transactions.length;
  s = A.adoptSubscription(s, det, { name: "Netflix", isSubscription: true, categoryId: cat(s, "Streaming") }, T2);
  const r = s.recurrences.find((x) => x.name === "Netflix")!;
  assert.equal(r.isSubscription, true);
  assert.equal(r.cardId, "c1");
  assert.equal(r.amount, 3990);
  assert.equal(r.startDate, "2027-01-05");
  assert.equal(nextOccurrence(r, T2), "2027-01-05");
  assert.equal(s.transactions.filter((t) => t.recurrence?.id === r.id && t.date < T2).length, 3);
  // não cria de novo as cobranças que já existiam (só a de janeiro, no cartão)
  assert.equal(s.transactions.length, before + 1);
  assert.deepEqual(detectSubscriptions(s, T2), []);
  // se a próxima cobrança já passou (ainda não importada), começa na seguinte e não cria a atrasada
  let u = setup();
  for (const d of ["2026-10-05", "2026-11-05", "2026-12-05"]) u = pay(u, "Netflix", 3990, d);
  const n0 = u.transactions.length;
  u = A.adoptSubscription(u, detectSubscriptions(u, TODAY)[0], { name: "Netflix", isSubscription: true, categoryId: null }, TODAY);
  assert.equal(nextOccurrence(u.recurrences[0], TODAY), "2027-02-05");
  assert.equal(u.transactions.length, n0);
});

test("não é assinatura: some e não volta; a lista de descartes sobrevive ao migrate", () => {
  let s = setup();
  for (const d of ["2026-10-15", "2026-11-15", "2026-12-15"]) s = pay(s, "Padaria Pão Quente", 1200, d);
  const [det] = detectSubscriptions(s, TODAY);
  s = A.dismissDetection(s, `sub:${det.key}`);
  assert.deepEqual(detectSubscriptions(s, TODAY), []);
  const back = migrate(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(back.settings.dismissedDetections, [`sub:${det.key}`]);
  assert.equal(migrate({ ...JSON.parse(JSON.stringify(s)), settings: { ...s.settings, dismissedDetections: "x" } }).settings.dismissedDetections, undefined);
});

test("já cadastrada como recorrência: não sugere; cobrança mais cara gera aviso de preço", () => {
  let s = setup();
  s = A.saveRecurrence(s, { name: "Netflix", kind: "expense", amount: 3990, frequency: "monthly", custom: null, startDate: "2027-02-05", endDate: null, categoryId: null, accountId: null, cardId: "c1", isSubscription: true, active: true, paymentMethod: "Crédito", notes: "", tags: [] }, TODAY);
  for (const [d, v] of [["2026-10-05", 3990], ["2026-11-05", 3990], ["2026-12-05", 3990], ["2027-01-05", 4490]] as const) s = buy(s, "NETFLIX.COM", v, d);
  assert.deepEqual(detectSubscriptions(s, TODAY), []);
  const alerts = priceAlerts(s, TODAY);
  assert.equal(alerts.length, 1);
  assert.deepEqual([alerts[0].from, alerts[0].to], [3990, 4490]);
  // compra grande na mesma loja não conta como cobrança da assinatura
  assert.equal(priceAlerts(buy(setup(), "x", 1, TODAY), TODAY).length, 0);
  s = A.applyPriceAlert(s, alerts[0], TODAY);
  assert.equal(s.recurrences[0].amount, 4490);
  assert.deepEqual(priceAlerts(s, TODAY), []);
  // ignorar também tira o aviso
  let t = setup();
  t = A.saveRecurrence(t, { name: "Academia", kind: "expense", amount: 9990, frequency: "monthly", custom: null, startDate: "2027-02-07", endDate: null, categoryId: null, accountId: "a1", cardId: null, isSubscription: true, active: true, paymentMethod: "Pix", notes: "", tags: [] }, TODAY);
  t = pay(t, "Academia Corpo Livre", 10990, "2027-01-07");
  const [al] = priceAlerts(t, TODAY);
  assert.equal(al.to, 10990);
  t = A.dismissDetection(t, al.key);
  assert.deepEqual(priceAlerts(t, TODAY), []);
});

test("aviso da manhã no Telegram: assinatura que acabou de ficar mais cara", async () => {
  const { dailyReminder, dailyText } = await import("../domain/reminders");
  let s = setup();
  for (const [d, v] of [["2026-10-08", 2190], ["2026-11-08", 2190], ["2026-12-08", 2190], ["2027-01-08", 2390]] as const) s = pay(s, "Spotify", v, d);
  const r = dailyReminder(s, TODAY);
  const a = r.budgets.find((b) => b.key.startsWith("price:"))!;
  assert.match(a.line, /Spotify ficou mais cara: R\$\s21,90 → R\$\s23,90/);
  assert.match(dailyText(r)!, /Spotify/);
  // uma semana depois já não repete
  assert.equal(dailyReminder(s, "2027-01-17").budgets.some((b) => b.key.startsWith("price:")), false);
});
