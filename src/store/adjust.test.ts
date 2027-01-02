import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "./defaults";
import * as A from "./actions";
import { migrate } from "./migrate";
import { cardUsage, currentInvoice, summarizeInvoice } from "../domain/invoices";
import { monthTotals } from "../domain/ledger";
import { budgetRows } from "../domain/budget";
import type { AppState } from "../domain/types";

const TODAY = "2027-01-03";

function setup(): AppState {
  let s = emptyState();
  s = A.saveAccount(s, { id: "a1", name: "Conta", institution: "", type: "corrente", initialBalance: 500000, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveCard(s, { id: "c1", name: "Cartão", nickname: "", institution: "", brand: "Visa", limit: 500000, closingDay: 5, dueDay: 12, color: "", paymentAccountId: "a1", archived: false });
  return s;
}
const inv = (s: AppState, key: string) => summarizeInvoice(s.cards[0], key, s.transactions, TODAY);
const adjs = (s: AppState) => s.transactions.filter((t) => t.adjustment);

test("começar do zero: a fatura passa a ter o valor informado, ocupa o limite e não vira gasto", () => {
  let s = setup();
  const key = currentInvoice(s.cards[0], TODAY); // fecha dia 5 → fatura de janeiro
  assert.equal(key, "2027-01");
  s = A.adjustInvoice(s, { cardId: "c1", invoice: key, target: 184390, categoryId: null }, TODAY);
  assert.equal(inv(s, key).total, 184390);
  const [a] = adjs(s);
  assert.equal(a.kind, "expense");
  assert.equal(a.description, "Ajuste de fatura");
  assert.equal(a.date, TODAY); // hoje está dentro do período da fatura
  assert.equal(cardUsage(s.cards[0], s.transactions).used, 184390);
  assert.equal(monthTotals(s.transactions, "2027-01").expenseDone, 0); // sem categoria: não entra nos gastos
  // pagar a fatura zera o restante normalmente
  s = A.payInvoice(s, { cardId: "c1", invoice: key, amount: 184390, accountId: "a1", date: "2027-01-12" }, TODAY);
  assert.equal(inv(s, key).remaining, 0);
  assert.equal(inv(s, key).status, "open"); // ainda antes do fechamento, mas quitada
});

test("já tem compras: o ajuste completa a diferença; ajustar de novo substitui; para baixo vira crédito", () => {
  let s = setup();
  s = A.saveCardPurchase(s, { description: "Mercado", amount: 30000, date: "2027-01-02", installments: 1, cardId: "c1", categoryId: null, notes: "", tags: [], firstInvoice: null });
  s = A.adjustInvoice(s, { cardId: "c1", invoice: "2027-01", target: 100000, categoryId: null }, TODAY);
  assert.equal(adjs(s).length, 1);
  assert.equal(adjs(s)[0].amount, 70000);
  s = A.adjustInvoice(s, { cardId: "c1", invoice: "2027-01", target: 50000, categoryId: null }, TODAY);
  assert.equal(adjs(s).length, 1); // não empilha
  assert.equal(adjs(s)[0].amount, 20000);
  assert.equal(inv(s, "2027-01").total, 50000);
  s = A.adjustInvoice(s, { cardId: "c1", invoice: "2027-01", target: 25000, categoryId: null }, TODAY);
  assert.equal(adjs(s)[0].kind, "refund");
  assert.equal(adjs(s)[0].amount, 5000);
  assert.equal(inv(s, "2027-01").total, 25000);
  // igual ao que as compras somam: o ajuste some
  s = A.adjustInvoice(s, { cardId: "c1", invoice: "2027-01", target: 30000, categoryId: null }, TODAY);
  assert.equal(adjs(s).length, 0);
  assert.throws(() => A.adjustInvoice(s, { cardId: "c1", invoice: "2027-01", target: -1, categoryId: null }, TODAY), /valor válido/);
});

test("fatura passada: data no último dia de compras; com categoria, conta como gasto", () => {
  let s = setup();
  const food = s.categories.find((c) => c.name === "Alimentação")!.id;
  s = A.setBudget(s, "2026-12", food, 50000);
  s = A.adjustInvoice(s, { cardId: "c1", invoice: "2026-12", target: 40000, categoryId: food }, TODAY);
  const [a] = adjs(s);
  assert.equal(a.date, "2026-12-04"); // fatura de dezembro: compras até 04/12
  assert.equal(a.invoice, "2026-12");
  assert.equal(monthTotals(s.transactions, "2026-12").expenseDone, 40000);
  assert.equal(budgetRows(s, "2026-12", TODAY).find((b) => b.category.id === food)!.done, 40000);
});

test("o marcador de ajuste sobrevive ao migrate (e só vale true)", () => {
  let s = setup();
  s = A.adjustInvoice(s, { cardId: "c1", invoice: "2027-01", target: 1000, categoryId: null }, TODAY);
  const back = migrate(JSON.parse(JSON.stringify(s)));
  assert.equal(back.transactions[0].adjustment, true);
  const bad = migrate({ ...JSON.parse(JSON.stringify(s)), transactions: [{ ...s.transactions[0], adjustment: "sim" }] });
  assert.equal(bad.transactions[0].adjustment, undefined);
});
