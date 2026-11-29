import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "./defaults";
import * as A from "./actions";
import { averageSpending, budgetRows, budgetStatus, cumulativeBudgetedSpending, monthProgress } from "../domain/budget";
import type { AppState } from "../domain/types";

const TODAY = "2026-11-15";

function base() {
  let s = emptyState();
  s = A.saveAccount(s, { id: "a1", name: "Conta", institution: "", type: "corrente", initialBalance: 100000, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveCard(s, { id: "c1", name: "Cartão", nickname: "", institution: "", brand: "Visa", limit: 100000, closingDay: 5, dueDay: 12, color: "", paymentAccountId: "a1", archived: false });
  const food = s.categories.find((c) => c.name === "Alimentação")!;
  const market = s.categories.find((c) => c.name === "Mercado")!;
  return { s, food, market };
}
const exp = (s: AppState, amount: number, date: string, categoryId: string, status: "paid" | "pending" = "paid") =>
  A.saveTransaction(s, { kind: "expense", description: "x", amount, date, dueDate: null, status, accountId: "a1", toAccountId: null, categoryId, paymentMethod: "", notes: "", tags: [] });

test("estados do orçamento", () => {
  assert.equal(budgetStatus(7900, 10000), "ok");
  assert.equal(budgetStatus(8000, 10000), "warn");
  assert.equal(budgetStatus(10000, 10000), "reached");
  assert.equal(budgetStatus(10050, 10000), "reached");
  assert.equal(budgetStatus(10200, 10000), "over");
});

test("subcategoria conta na mãe; previsto separado do gasto; cartão no mês da fatura", () => {
  let { s, food, market } = base();
  s = A.setBudget(s, "2026-11", food.id, 50000);
  s = exp(s, 20000, "2026-11-03", market.id);
  s = exp(s, 10000, "2026-11-20", food.id, "pending");
  s = A.saveCardPurchase(s, { description: "iFood", amount: 5000, date: "2026-11-02", installments: 1, cardId: "c1", categoryId: food.id, notes: "", tags: [], firstInvoice: null }); // fatura nov
  s = A.saveCardPurchase(s, { description: "iFood", amount: 7000, date: "2026-11-10", installments: 1, cardId: "c1", categoryId: food.id, notes: "", tags: [], firstInvoice: null }); // fatura dez
  const [row] = budgetRows(s, "2026-11", TODAY);
  assert.equal(row.done, 25000);
  assert.equal(row.pending, 10000);
  assert.equal(row.remaining, 25000);
  assert.equal(row.status, "ok");
  assert.equal(row.pct, 0.5);
});

test("recorrência futura entra como previsto do mês", () => {
  let { s, food } = base();
  s = A.saveRecurrence(s, { name: "Marmita", kind: "expense", amount: 30000, frequency: "monthly", custom: null, startDate: "2026-12-10", endDate: null, categoryId: food.id, accountId: "a1", cardId: null, isSubscription: false, active: true, paymentMethod: "", notes: "", tags: [] }, TODAY);
  s = A.setBudget(s, "2026-12", food.id, 40000);
  const [row] = budgetRows(s, "2026-12", TODAY);
  assert.equal(row.done, 0);
  assert.equal(row.pending, 30000);
});

test("repetir nos próximos meses e copiar sem sobrescrever", () => {
  let { s, food } = base();
  s = A.setBudget(s, "2026-11", food.id, 50000, 2);
  assert.deepEqual(s.budgets.map((b) => b.month).sort(), ["2026-11", "2026-12", "2027-01"]);
  s = A.setBudget(s, "2026-12", food.id, 60000);
  const trans = s.categories.find((c) => c.name === "Transporte")!;
  s = A.setBudget(s, "2026-11", trans.id, 20000);
  s = A.copyBudgets(s, "2026-11", "2026-12");
  const dec = s.budgets.filter((b) => b.month === "2026-12");
  assert.equal(dec.find((b) => b.categoryId === food.id)!.amount, 60000); // manteve o que já existia
  assert.equal(dec.find((b) => b.categoryId === trans.id)!.amount, 20000);
});

test("validações: só categoria-mãe de despesa", () => {
  const { s, market } = base();
  assert.throws(() => A.setBudget(s, "2026-11", market.id, 100), /principal/);
  const sal = s.categories.find((c) => c.name === "Salário")!;
  assert.throws(() => A.setBudget(s, "2026-11", sal.id, 100), /despesa/);
});

test("média dos últimos meses e ritmo", () => {
  let { s, food } = base();
  s = exp(s, 30000, "2026-08-10", food.id);
  s = exp(s, 30000, "2026-09-10", food.id);
  s = exp(s, 60000, "2026-10-10", food.id);
  assert.equal(averageSpending(s, food.id, "2026-11", 3, TODAY), 40000);
  assert.equal(monthProgress("2026-11", "2026-11-15"), 0.5);
  assert.equal(monthProgress("2026-12", "2026-11-15"), null);
  s = A.setBudget(s, "2026-10", food.id, 80000);
  const cum = cumulativeBudgetedSpending(s, "2026-10");
  assert.equal(cum[8].total, 0);
  assert.equal(cum[9].total, 60000);
  assert.equal(cum[30].total, 60000);
});
