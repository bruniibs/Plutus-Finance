import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState, uid } from "./defaults";
import * as A from "./actions";
import { monthlyEquivalent, nextOccurrence, occurrencesBetween, syncRecurrences, virtualOccurrences } from "../domain/recurrence";
import { projectCashflow } from "../domain/cashflow";
import type { AppState, Recurrence } from "../domain/types";

const TODAY = "2026-11-26";

function base(): AppState {
  let s = emptyState();
  s = A.saveAccount(s, { id: "a1", name: "Conta", institution: "", type: "corrente", initialBalance: 100000, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveCard(s, { id: "c1", name: "Cartão", nickname: "", institution: "", brand: "Visa", limit: 100000, closingDay: 5, dueDay: 12, color: "", paymentAccountId: "a1", archived: false });
  return s;
}
const input = (over: Partial<A.RecurrenceInput> = {}): A.RecurrenceInput => ({
  name: "Internet", kind: "expense", amount: 10000, frequency: "monthly", custom: null, startDate: "2026-12-10", endDate: null,
  categoryId: null, accountId: "a1", cardId: null, isSubscription: false, active: true, paymentMethod: "Pix", notes: "", tags: [], ...over,
});
const rule = (over: Partial<Recurrence>): Recurrence => ({
  id: "r", name: "x", kind: "expense", amount: 100, frequency: "monthly", custom: null, startDate: "2026-01-31", endDate: null, since: "2026-01-01",
  categoryId: null, accountId: "a1", cardId: null, isSubscription: false, active: true, skipped: [], paymentMethod: "", notes: "", tags: [], createdAt: "", ...over,
});

test("mensal no dia 31 não escorrega", () => {
  assert.deepEqual(occurrencesBetween(rule({}), "2026-01-01", "2026-04-30"), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
});

test("frequências semanais, anuais e personalizadas", () => {
  assert.deepEqual(occurrencesBetween(rule({ frequency: "biweekly", startDate: "2026-11-02" }), "2026-11-01", "2026-12-01"), ["2026-11-02", "2026-11-16", "2026-11-30"]);
  assert.deepEqual(occurrencesBetween(rule({ frequency: "annual", startDate: "2024-02-29", since: "2024-01-01" }), "2024-01-01", "2026-12-31"), ["2024-02-29", "2025-02-28", "2026-02-28"]);
  assert.deepEqual(occurrencesBetween(rule({ frequency: "custom", custom: { every: 10, unit: "days" }, startDate: "2026-11-01" }), "2026-11-15", "2026-12-01"), ["2026-11-21", "2026-12-01"]);
});

test("respeita data final e since", () => {
  assert.deepEqual(occurrencesBetween(rule({ startDate: "2026-01-10", since: "2026-03-01", endDate: "2026-05-10" }), "2026-01-01", "2026-12-31"), ["2026-03-10", "2026-04-10", "2026-05-10"]);
});

test("valor mensal equivalente", () => {
  assert.equal(monthlyEquivalent(rule({ amount: 12000, frequency: "annual" })), 1000);
  assert.equal(monthlyEquivalent(rule({ amount: 1000, frequency: "weekly" })), 4348);
});

test("sincronizar duas vezes não duplica", () => {
  let s = A.saveRecurrence(base(), input({ startDate: "2026-11-28" }), TODAY);
  const n = s.transactions.length;
  assert.equal(n, 1); // só 28/11 está dentro do mês atual
  const again = syncRecurrences(s, TODAY, uid);
  assert.equal(again, s); // mesmo objeto: nada mudou
  s = syncRecurrences(s, "2026-12-01", uid); // virou o mês: gera dezembro
  assert.equal(s.transactions.length, 2);
});

test("ocorrência excluída não volta", () => {
  let s = A.saveRecurrence(base(), input({ startDate: "2026-11-28" }), TODAY);
  s = A.deleteTransaction(s, s.transactions[0].id);
  s = syncRecurrences(s, TODAY, uid);
  assert.equal(s.transactions.length, 0);
});

test("editar ocorrência não gera duplicata", () => {
  let s = A.saveRecurrence(base(), input({ startDate: "2026-11-28" }), TODAY);
  const t = s.transactions[0];
  s = A.saveTransaction(s, { kind: "expense", description: "Internet (desconto)", amount: 8000, date: t.date, dueDate: t.dueDate, status: "pending", accountId: "a1", toAccountId: null, categoryId: null, paymentMethod: "Pix", notes: "", tags: [] }, t.id);
  s = syncRecurrences(s, TODAY, uid);
  assert.equal(s.transactions.length, 1);
  assert.equal(s.transactions[0].amount, 8000);
});

test("cobranças passadas: ignoradas por padrão, ou registradas como pagas", () => {
  const ignored = A.saveRecurrence(base(), input({ startDate: "2026-09-10" }), TODAY);
  assert.equal(ignored.transactions.length, 0); // próxima é 10/12, virtual
  const filled = A.saveRecurrence(base(), input({ startDate: "2026-09-10", backfillPaid: true }), TODAY);
  assert.deepEqual(filled.transactions.map((t) => [t.date, t.status]), [["2026-09-10", "paid"], ["2026-10-10", "paid"], ["2026-11-10", "paid"]]);
});

test("editar valor muda só o futuro não pago", () => {
  let s = A.saveRecurrence(base(), input({ startDate: "2026-11-10", backfillPaid: true }), TODAY);
  const rec = s.recurrences[0];
  s = A.saveRecurrence(s, { ...rec, amount: 15000 }, TODAY);
  assert.equal(s.transactions.length, 1);
  assert.equal(s.transactions[0].amount, 10000); // a de novembro já foi paga: intocada
  assert.equal(virtualOccurrences(s, TODAY, "2026-12-31")[0].recurrence.amount, 15000);
});

test("recorrência entra no fluxo: conta no dia, cartão na fatura", () => {
  let s = A.saveRecurrence(base(), input({ startDate: "2026-12-10" }), TODAY);
  s = A.saveRecurrence(s, input({ name: "Streaming", amount: 3990, startDate: "2026-12-04", accountId: null, cardId: "c1", isSubscription: true }), TODAY);
  const r = projectCashflow(s, TODAY, "2026-12-31");
  const internet = r.events.find((e) => e.label === "Internet")!;
  assert.equal(internet.date, "2026-12-10");
  assert.equal(internet.amount, -10000);
  const fatura = r.events.find((e) => e.type === "invoice")!; // compra em 04/12 cai na fatura que vence 12/12
  assert.equal(fatura.date, "2026-12-12");
  assert.equal(fatura.amount, -3990);
});

test("pausar remove cobranças futuras pendentes; pagar ocorrência virtual", () => {
  let s = A.saveRecurrence(base(), input({ startDate: "2026-11-28" }), TODAY);
  s = A.setRecurrenceActive(s, s.recurrences[0].id, false, TODAY);
  assert.equal(s.transactions.length, 0);
  assert.equal(nextOccurrence(s.recurrences[0], TODAY), null);
  s = A.setRecurrenceActive(s, s.recurrences[0].id, true, TODAY);
  s = A.payOccurrence(s, s.recurrences[0].id, "2026-12-28", TODAY);
  s = syncRecurrences(s, "2026-12-01", uid);
  assert.equal(s.transactions.filter((t) => t.recurrence?.date === "2026-12-28").length, 1);
  assert.equal(s.transactions.find((t) => t.recurrence?.date === "2026-12-28")!.status, "paid");
});

test("cancelar cobrança de assinatura no cartão não regenera", () => {
  let s = A.saveRecurrence(base(), input({ name: "Streaming", startDate: "2026-11-28", accountId: null, cardId: "c1" }), TODAY);
  assert.equal(s.transactions.length, 1);
  s = A.cancelPurchase(s, s.transactions[0].id);
  s = syncRecurrences(s, TODAY, uid);
  assert.equal(s.transactions.length, 0);
});
