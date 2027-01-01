import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState, uid } from "./defaults";
import * as A from "./actions";
import { buildDemo } from "./demo";
import { dailyReminder, dailyText, weeklyText } from "../domain/reminders";
import { syncRecurrences } from "../domain/recurrence";
import type { AppState } from "../domain/types";

const TODAY = "2027-01-11"; // segunda-feira

function base(): AppState {
  let s = emptyState();
  s = A.saveAccount(s, { id: "a1", name: "Conta", institution: "", type: "corrente", initialBalance: 200000, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveCard(s, { id: "c1", name: "Roxinho", nickname: "", institution: "", brand: "Visa", limit: 300000, closingDay: 12, dueDay: 20, color: "", paymentAccountId: "a1", archived: false });
  return s;
}
const food = (s: AppState) => s.categories.find((c) => c.name === "Alimentação")!.id;
const bill = (s: AppState, description: string, amount: number, due: string, kind: "expense" | "income" = "expense") =>
  A.saveTransaction(s, { kind, description, amount, date: due, dueDate: due, status: "pending", accountId: "a1", toAccountId: null, categoryId: null, paymentMethod: "", notes: "", tags: [] });

test("aviso da manhã: contas de hoje e amanhã, atrasadas, fatura fechando e orçamento", () => {
  let s = base();
  s = bill(s, "Internet", 9990, TODAY);
  s = bill(s, "Freela", 50000, "2027-01-12", "income");
  s = bill(s, "Luz", 12000, "2027-01-05"); // atrasada
  s = bill(s, "Aluguel", 150000, "2027-01-20"); // longe: não aparece
  s = A.saveRecurrence(s, { name: "Academia", kind: "expense", amount: 8990, frequency: "monthly", custom: null, startDate: "2027-02-12", endDate: null,
    categoryId: null, accountId: "a1", cardId: null, isSubscription: false, active: true, paymentMethod: "", notes: "", tags: [] }, TODAY);
  s = A.saveCardPurchase(s, { description: "Mercado", amount: 46000, date: "2027-01-03", installments: 1, cardId: "c1", categoryId: food(s), notes: "", tags: [], firstInvoice: null });
  s = A.setBudget(s, "2027-01", food(s), 50000);

  const r = dailyReminder(s, TODAY);
  assert.equal(r.bills.length, 2);
  assert.match(r.bills[0], /Pagar hoje: Internet — R\$\s99,90/);
  assert.match(r.bills[1], /Receber amanhã: Freela/);
  assert.deepEqual(r.overdue, { count: 1, total: 12000 });
  assert.equal(r.invoices.length, 1);
  assert.match(r.invoices[0], /Fatura do Roxinho fecha amanhã — R\$\s460,00/);
  assert.equal(r.budgets.length, 1);
  assert.match(r.budgets[0].line, /Alimentação em 92%/);
  assert.equal(r.budgets[0].key, `budget:2027-01:${food(s)}:warn`);
  const text = dailyText(r)!;
  assert.match(text, /Bom dia/);
  assert.match(text, /1 conta atrasada — R\$\s120,00/);
  // orçamento já avisado: o texto sai sem ele
  assert.doesNotMatch(dailyText(r, [])!, /Orçamento/);
});

test("aviso da manhã: nada a dizer → null; recorrência ainda não lançada também avisa", () => {
  let s = base();
  assert.equal(dailyText(dailyReminder(s, TODAY)), null);
  s = A.saveRecurrence(s, { name: "Streaming", kind: "expense", amount: 2190, frequency: "monthly", custom: null, startDate: "2027-02-01", endDate: null,
    categoryId: null, accountId: "a1", cardId: null, isSubscription: true, active: true, paymentMethod: "", notes: "", tags: [] }, TODAY);
  // véspera do dia 1º de fevereiro: a ocorrência ainda é "virtual" (mês seguinte)
  assert.match(dailyText(dailyReminder(s, "2027-01-31"))!, /Pagar amanhã: Streaming/);
});

test("fatura vencendo com valor em aberto avisa; paga não avisa", () => {
  let s = base();
  s = A.saveCardPurchase(s, { description: "Loja", amount: 30000, date: "2026-12-20", installments: 1, cardId: "c1", categoryId: null, notes: "", tags: [], firstInvoice: null });
  const due = "2027-01-20";
  const before = dailyReminder(s, "2027-01-19");
  assert.ok(before.invoices.some((l) => /vence amanhã — R\$\s300,00 em aberto/.test(l)), before.invoices.join("|"));
  const inv = s.transactions[0].invoice!;
  s = A.payInvoice(s, { cardId: "c1", invoice: inv, amount: 30000, accountId: "a1", date: "2027-01-18" }, "2027-01-18");
  assert.equal(dailyReminder(s, "2027-01-19").invoices.filter((l) => l.includes("vence")).length, 0);
  void due;
});

test("resumo semanal com os dados de exemplo", () => {
  const s = syncRecurrences(buildDemo(TODAY), TODAY, uid);
  const t = weeklyText(s, TODAY);
  assert.match(t, /Sua semana \(04\/01 a 10\/01\)/);
  assert.match(t, /Saiu: R\$/);
  assert.match(t, /Disponível hoje/);
  assert.match(t, /Investimentos: R\$/);
});
