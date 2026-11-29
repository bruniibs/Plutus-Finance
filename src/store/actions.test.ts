import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "./defaults";
import * as A from "./actions";
import { cardUsage, summarizeInvoice } from "../domain/invoices";
import { accountBalance, monthTotals } from "../domain/ledger";
import type { AppState } from "../domain/types";

const TODAY = "2026-11-25";

function setup(): AppState {
  let s = emptyState();
  s = A.saveAccount(s, { id: "a1", name: "Conta", institution: "", type: "corrente", initialBalance: 100000, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveAccount(s, { id: "a2", name: "Poupança", institution: "", type: "poupanca", initialBalance: 0, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveCard(s, { id: "c1", name: "Cartão", nickname: "", institution: "", brand: "Visa", limit: 200000, closingDay: 5, dueDay: 12, color: "", paymentAccountId: "a1", archived: false });
  return s;
}
const buy = (s: AppState, amount: number, n: number, date = TODAY) =>
  A.saveCardPurchase(s, { description: "Compra", amount, date, installments: n, cardId: "c1", categoryId: null, notes: "", tags: [], firstInvoice: null });

test("transferência para a mesma conta é bloqueada", () => {
  const s = setup();
  assert.throws(() => A.saveTransaction(s, { kind: "transfer", description: "", amount: 100, date: TODAY, dueDate: null, status: "paid", accountId: "a1", toAccountId: "a1", categoryId: null, paymentMethod: "", notes: "", tags: [] }), /diferentes/);
});

test("valor zero ou negativo é bloqueado", () => {
  assert.throws(() => buy(setup(), 0, 1), /maior que zero/);
});

test("pagamento de fatura: reduz conta, não vira despesa, não pode passar do restante", () => {
  let s = buy(setup(), 30000, 1, "2026-11-20"); // fatura 2026-12
  assert.throws(() => A.payInvoice(s, { cardId: "c1", invoice: "2026-12", amount: 30001, accountId: "a1", date: TODAY }, TODAY), /maior que o restante/);
  s = A.payInvoice(s, { cardId: "c1", invoice: "2026-12", amount: 30000, accountId: "a1", date: TODAY }, TODAY);
  assert.equal(accountBalance(s.accounts[0], s.transactions), 70000);
  assert.equal(monthTotals(s.transactions, "2026-12").expenseDone, 30000); // só a compra
  assert.equal(monthTotals(s.transactions, "2026-11").expenseDone, 0);
  assert.equal(cardUsage(s.cards[0], s.transactions).available, 200000);
  assert.throws(() => A.payInvoice(s, { cardId: "c1", invoice: "2026-12", amount: 1, accountId: "a1", date: TODAY }, TODAY), /não tem valor em aberto/);
});

test("editar compra parcelada recria as parcelas sem duplicar", () => {
  let s = buy(setup(), 60000, 6);
  const g = s.transactions[0].installment!.groupId;
  s = A.saveCardPurchase(s, { description: "Editada", amount: 90000, date: TODAY, installments: 3, cardId: "c1", categoryId: null, notes: "", tags: [], firstInvoice: null }, g);
  assert.equal(s.transactions.length, 3);
  assert.ok(s.transactions.every((t) => t.amount === 30000 && t.description === "Editada"));
});

test("estorno não passa do valor da compra e devolve limite", () => {
  let s = buy(setup(), 10000, 1);
  const id = s.transactions[0].id;
  s = A.refundPurchase(s, id, 4000, TODAY);
  assert.throws(() => A.refundPurchase(s, id, 6001, TODAY), /maior que o valor/);
  assert.equal(cardUsage(s.cards[0], s.transactions).used, 6000);
});

test("antecipar traz parcelas futuras para a fatura atual", () => {
  let s = buy(setup(), 60000, 6, "2026-11-01"); // 1ª parcela na fatura 2026-11 (já fechada em 05/11)
  s = A.anticipateInstallments(s, s.transactions[0].id, TODAY);
  const inv = summarizeInvoice(s.cards[0], "2026-12", s.transactions, TODAY);
  assert.equal(inv.total, 50000);
});

test("cancelar compra remove todas as parcelas", () => {
  let s = buy(setup(), 60000, 6);
  s = A.cancelPurchase(s, s.transactions[2].id);
  assert.equal(s.transactions.length, 0);
});

test("conta com movimentação não pode ser excluída", () => {
  let s = setup();
  s = A.saveTransaction(s, { kind: "expense", description: "x", amount: 100, date: TODAY, dueDate: null, status: "paid", accountId: "a2", toAccountId: null, categoryId: null, paymentMethod: "", notes: "", tags: [] });
  assert.throws(() => A.deleteAccount(s, "a2"), /Arquive/);
});

test("excluir categoria move os lançamentos para outra", () => {
  let s = setup();
  const [from, to] = s.categories.filter((c) => c.kind === "expense" && !c.parentId);
  s = A.saveTransaction(s, { kind: "expense", description: "x", amount: 100, date: TODAY, dueDate: null, status: "paid", accountId: "a1", toAccountId: null, categoryId: from.id, paymentMethod: "", notes: "", tags: [] });
  s = A.deleteCategory(s, from.id, to.id);
  assert.equal(s.transactions[0].categoryId, to.id);
  assert.ok(!s.categories.some((c) => c.id === from.id || c.parentId === from.id));
});
