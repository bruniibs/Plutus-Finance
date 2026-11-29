import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "./defaults";
import * as A from "./actions";
import { activeInstallments, byCategory, bySource, futureCommitment, monthlySeries, monthsOf, netWorthSeries, previousPeriod, recurringReport, totalsFor } from "../domain/reports";
import type { AppState } from "../domain/types";

const TODAY = "2026-11-20";
function base() {
  let s = emptyState();
  s = A.saveAccount(s, { id: "a1", name: "Conta", institution: "", type: "corrente", initialBalance: 100000, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveAccount(s, { id: "a2", name: "Reserva", institution: "", type: "reserva", initialBalance: 0, color: "", icon: "", includeInTotal: false, archived: false });
  s = A.saveCard(s, { id: "c1", name: "Roxo", nickname: "", institution: "", brand: "Visa", limit: 500000, closingDay: 5, dueDay: 12, color: "", paymentAccountId: "a1", archived: false });
  return s;
}
const cat = (s: AppState, n: string) => s.categories.find((c) => c.name === n)!.id;
const tx = (s: AppState, over: Partial<A.TxInput>) => A.saveTransaction(s, { kind: "expense", description: "x", amount: 1000, date: TODAY, dueDate: null, status: "paid", accountId: "a1", toAccountId: null, categoryId: null, paymentMethod: "", notes: "", tags: [], ...over });

test("período e período anterior", () => {
  assert.deepEqual(monthsOf({ from: "2026-11", to: "2027-01" }), ["2026-11", "2026-12", "2027-01"]);
  assert.deepEqual(previousPeriod({ from: "2026-11", to: "2027-01" }), { from: "2026-08", to: "2026-10" });
});

test("totais: transferência e pagamento de fatura não contam; pendente separado", () => {
  let s = base();
  s = tx(s, { kind: "income", amount: 300000, date: "2026-11-05" });
  s = tx(s, { amount: 50000, categoryId: cat(s, "Mercado") });
  s = tx(s, { amount: 20000, status: "pending", dueDate: "2026-11-28", categoryId: cat(s, "Lazer") });
  s = tx(s, { kind: "transfer", amount: 40000, toAccountId: "a2" });
  s = A.saveCardPurchase(s, { description: "Livro", amount: 6000, date: "2026-11-02", installments: 1, cardId: "c1", categoryId: cat(s, "Livros"), notes: "", tags: [], firstInvoice: null });
  s = A.payInvoice(s, { cardId: "c1", invoice: "2026-11", amount: 6000, accountId: "a1", date: TODAY }, TODAY);
  const t = totalsFor(s, ["2026-11"]);
  assert.equal(t.income, 300000);
  assert.equal(t.expense, 56000);
  assert.equal(t.expensePending, 20000);
  assert.equal(t.net, 300000 - 76000);
  assert.ok(Math.abs(t.savingsRate! - 224000 / 300000) < 1e-9);
  const cats = byCategory(s, { from: "2026-11", to: "2026-11" });
  assert.equal(cats[0].name, "Alimentação");
  assert.equal(cats[0].subs[0].name, "Mercado");
  const src = bySource(s, ["2026-11"]);
  assert.equal(src.find((x) => x.kind === "account")!.out, 70000);
  assert.equal(src.find((x) => x.kind === "card")!.out, 6000);
});

test("comparação com período anterior", () => {
  let s = base();
  const lz = cat(s, "Lazer");
  s = tx(s, { amount: 10000, date: "2026-10-10", categoryId: lz });
  s = tx(s, { amount: 15000, date: "2026-11-10", categoryId: lz });
  const [l] = byCategory(s, { from: "2026-11", to: "2026-11" });
  assert.equal(l.prev, 10000);
  assert.equal(l.delta, 0.5);
  assert.deepEqual(monthlySeries(s, ["2026-10", "2026-11"]).map((p) => p.expense), [10000, 15000]);
});

test("parcelas ativas e comprometimento futuro", () => {
  let s = base();
  s = A.saveCardPurchase(s, { description: "Notebook", amount: 300000, date: "2026-09-10", installments: 10, cardId: "c1", categoryId: null, notes: "", tags: [], firstInvoice: null });
  // 1ª parcela na fatura de out/26; em nov/26 já venceu out -> 1 paga, 9 restantes
  const [i] = activeInstallments(s, TODAY);
  assert.equal(i.paidCount, 1);
  assert.equal(i.remaining, 270000);
  assert.equal(i.lastInvoice, "2027-07");
  s = A.saveRecurrence(s, { name: "Internet", kind: "expense", amount: 10000, frequency: "monthly", custom: null, startDate: "2026-12-15", endDate: null, categoryId: null, accountId: "a1", cardId: null, isSubscription: false, active: true, paymentMethod: "", notes: "", tags: [] }, TODAY);
  const f = futureCommitment(s, TODAY, 3);
  assert.deepEqual(f.map((p) => [p.month, p.installments, p.recurring]), [["2026-11", 30000, 0], ["2026-12", 30000, 10000], ["2027-01", 30000, 10000]]);
  const r = recurringReport(s, ["2026-12"]);
  assert.equal(r.recurringExpense, 0); // dezembro ainda não lançado
});

test("patrimônio: transferência não muda; compra no cartão vira dívida até pagar", () => {
  let s = base();
  s = tx(s, { kind: "transfer", amount: 40000, toAccountId: "a2", date: "2026-10-10" });
  s = A.saveCardPurchase(s, { description: "x", amount: 20000, date: "2026-10-20", installments: 1, cardId: "c1", categoryId: null, notes: "", tags: [], firstInvoice: null });
  s = A.payInvoice(s, { cardId: "c1", invoice: "2026-11", amount: 20000, accountId: "a1", date: "2026-11-12" }, TODAY);
  const w = netWorthSeries(s, ["2026-09", "2026-10", "2026-11"]);
  assert.deepEqual(w.map((p) => p.net), [100000, 80000, 80000]);
  assert.deepEqual(w.map((p) => p.cardDebt), [0, 20000, 0]);
  assert.deepEqual(w.map((p) => p.assets), [100000, 100000, 80000]);
});
