import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState, uid } from "./defaults";
import * as A from "./actions";
import { migrate } from "./migrate";
import { planMonth } from "../domain/planning";
import { syncRecurrences } from "../domain/recurrence";
import type { AppState } from "../domain/types";

const TODAY = "2027-01-03";

function setup(): AppState {
  let s = emptyState();
  s = A.saveAccount(s, { id: "a1", name: "Conta", institution: "", type: "corrente", initialBalance: 100000, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveAccount(s, { id: "res", name: "Reserva", institution: "", type: "reserva", initialBalance: 0, color: "", icon: "", includeInTotal: false, archived: false });
  s = A.saveCard(s, { id: "c1", name: "Cartão", nickname: "", institution: "", brand: "Visa", limit: 500000, closingDay: 25, dueDay: 5, color: "", paymentAccountId: "a1", archived: false });
  const cat = (n: string) => s.categories.find((c) => c.name === n)!.id;
  const rec = (name: string, kind: "income" | "expense", amount: number, day: string, categoryId: string | null) =>
    (s = A.saveRecurrence(s, { name, kind, amount, frequency: "monthly", custom: null, startDate: day, endDate: null, categoryId, accountId: "a1", cardId: null, isSubscription: false, active: true, paymentMethod: "", notes: "", tags: [], backfillPaid: true }, TODAY));
  rec("Salário", "income", 300000, "2026-10-05", cat("Salário"));
  rec("Aluguel", "expense", 120000, "2026-10-10", cat("Moradia"));
  // compra parcelada com parcela caindo na fatura de janeiro
  s = A.saveCardPurchase(s, { description: "Notebook", amount: 300000, date: "2026-11-10", installments: 10, cardId: "c1", categoryId: cat("Tecnologia"), notes: "", tags: [], firstInvoice: null });
  // conta avulsa a pagar em janeiro
  s = A.saveTransaction(s, { kind: "expense", description: "IPVA", amount: 80000, date: "2027-01-20", dueDate: "2027-01-20", status: "pending", accountId: "a1", toAccountId: null, categoryId: null, paymentMethod: "", notes: "", tags: [] });
  // gastos de mercado nos 3 meses anteriores (média 50.000 → sugestão R$ 500)
  for (const [d, v] of [["2026-10-12", 45000], ["2026-11-12", 52000], ["2026-12-12", 53000]] as const)
    s = A.saveTransaction(s, { kind: "expense", description: "Mercado", amount: v, date: d, dueDate: null, status: "paid", accountId: "a1", toAccountId: null, categoryId: cat("Mercado"), paymentMethod: "", notes: "", tags: [] });
  // guardou 200 na reserva em janeiro
  s = A.saveTransaction(s, { kind: "transfer", description: "Guardar", amount: 20000, date: "2027-01-02", dueDate: null, status: "paid", accountId: "a1", toAccountId: "res", categoryId: null, paymentMethod: "", notes: "", tags: [] });
  return syncRecurrences(s, TODAY, uid);
}

test("planejamento: renda prevista, comprometido separado e sem contar duas vezes", () => {
  const s = setup();
  const p = planMonth(s, "2027-01", TODAY);
  assert.equal(p.income.total, 300000);
  assert.equal(p.income.received, 0); // salário do dia 5 ainda não caiu
  assert.deepEqual(p.committed.fixed.map((i) => [i.label, i.amount]), [["Aluguel", 120000]]);
  assert.equal(p.committed.installments.length, 1);
  assert.match(p.committed.installments[0].label, /Notebook \(\d+\/10\)/);
  assert.equal(p.committed.installments[0].amount, 30000);
  assert.deepEqual(p.committed.pending.map((i) => i.label), ["IPVA"]);
  assert.equal(p.committed.total, 120000 + 30000 + 80000);
  assert.equal(p.saved, 20000);
});

test("planejamento: fevereiro ainda virtual também aparece (recorrências não lançadas)", () => {
  const p = planMonth(setup(), "2027-02", TODAY);
  assert.equal(p.income.total, 300000);
  assert.ok(p.committed.fixed.some((i) => i.label === "Aluguel" && !i.done));
});

test("planejamento: sugestão de orçamento pela média arredondada para cima", () => {
  const s = setup();
  const food = s.categories.find((c) => c.name === "Alimentação")!;
  const sug = planMonth(s, "2027-01", TODAY).suggestions.find((x) => x.categoryId === food.id)!;
  assert.equal(sug.average, 50000);
  assert.equal(sug.suggested, 50000);
  assert.equal(sug.last, 53000);
  assert.equal(sug.current, null);
});

test("salvar o plano grava renda, guardar e orçamentos (e remove os desmarcados)", () => {
  let s = setup();
  const food = s.categories.find((c) => c.name === "Alimentação")!.id;
  const fun = s.categories.find((c) => c.name === "Lazer")!.id;
  s = A.setBudget(s, "2027-01", fun, 30000);
  s = A.savePlan(s, { month: "2027-01", income: 310000, save: 40000, budgets: [{ categoryId: food, amount: 55000 }, { categoryId: fun, amount: null }] });
  assert.deepEqual(s.plans, [{ month: "2027-01", income: 310000, save: 40000 }]);
  assert.deepEqual(s.budgets.filter((b) => b.month === "2027-01").map((b) => [b.categoryId, b.amount]), [[food, 55000]]);
  // refazer o plano do mesmo mês substitui
  s = A.savePlan(s, { month: "2027-01", income: 300000, save: 30000, budgets: [] });
  assert.equal(s.plans!.length, 1);
  assert.equal(migrate(JSON.parse(JSON.stringify(s))).plans![0].save, 30000);
});
