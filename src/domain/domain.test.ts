import { test } from "node:test";
import assert from "node:assert/strict";
import { digitsToCents, formatMoneyInput, parseBRL, splitInstallments, formatBRL } from "./money";
import { addMonths, addMonthsToKey } from "./dates";
import { invoiceForPurchase, invoiceDates, planInstallments, summarizeInvoice, cardUsage } from "./invoices";
import { accountBalance, availableTotal, monthTotals, effectiveStatus } from "./ledger";
import { projectCashflow, safeToSpend } from "./cashflow";
import type { Account, AppState, Card, Transaction } from "./types";

// ---------- helpers ----------
const card = (closingDay: number, dueDay: number, over: Partial<Card> = {}): Card => ({
  id: "c1", name: "Roxinho", nickname: "", institution: "Banco", brand: "Mastercard",
  limit: 200000, closingDay, dueDay, color: "#000", paymentAccountId: "a1", archived: false, ...over,
});
const acc = (id: string, initial: number, over: Partial<Account> = {}): Account => ({
  id, name: id, institution: "", type: "corrente", initialBalance: initial, color: "#000", icon: "bank",
  includeInTotal: true, archived: false, ...over,
});
let n = 0;
const tx = (over: Partial<Transaction>): Transaction => ({
  id: `t${++n}`, kind: "expense", description: "x", amount: 1000, date: "2026-11-10", dueDate: null,
  status: "paid", paidAt: null, accountId: "a1", toAccountId: null, cardId: null, invoice: null, categoryId: null,
  paymentMethod: "", notes: "", tags: [], installment: null, createdAt: "", ...over,
});
const state = (over: Partial<AppState>): AppState => ({
  schemaVersion: 1, isDemo: false, accounts: [], cards: [], categories: [], transactions: [], recurrences: [], budgets: [], goals: [], debts: [], investments: [],
  settings: { theme: "light", palette: "classico", accent: "azul", widgets: [], hideValues: false, userName: "" }, ...over,
});

// ---------- dinheiro ----------
test("parseBRL entende formatos brasileiros", () => {
  assert.equal(parseBRL("1.234,56"), 123456);
  assert.equal(parseBRL("R$ 50"), 5000);
  assert.equal(parseBRL("10,5"), 1050);
  assert.equal(parseBRL("1234.56"), 123456);
  assert.equal(parseBRL("1.000"), 100000);
  assert.equal(parseBRL("abc"), null);
  assert.equal(parseBRL(""), null);
});

test("campo de valor: dígitos entram pela direita (estilo Mobills)", () => {
  // digitando 5, 0, 0, 0
  assert.equal(digitsToCents("5"), 5);
  assert.equal(digitsToCents("0,05" + "0"), 50);
  assert.equal(digitsToCents("0,50" + "0"), 500);
  assert.equal(digitsToCents("5,00" + "0"), 5000);
  // apagar o último caractere tira o último dígito
  assert.equal(digitsToCents("50,0"), 500);
  // ponto de milhar no meio não atrapalha
  assert.equal(digitsToCents("1.234,567"), 1234567);
  assert.equal(formatMoneyInput(1234567), "12.345,67");
  assert.equal(formatMoneyInput(5), "0,05");
  assert.equal(formatMoneyInput(0), "0,00");
  assert.equal(formatMoneyInput(100000000), "1.000.000,00");
  // vazio ou só zeros = sem valor
  assert.equal(digitsToCents(""), null);
  assert.equal(digitsToCents("0,0"), null);
  // negativo só quando permitido
  assert.equal(digitsToCents("-12,34", true), -1234);
  assert.equal(digitsToCents("-12,34"), 1234);
  assert.equal(formatMoneyInput(-1234), "-12,34");
  // limite de 11 dígitos
  assert.equal(digitsToCents("1234567890123"), 12345678901);
});

test("formatBRL", () => {
  assert.equal(formatBRL(123456), "R$ 1.234,56");
});

test("parcelas sempre somam o total exato", () => {
  assert.deepEqual(splitInstallments(60000, 6), [10000, 10000, 10000, 10000, 10000, 10000]);
  assert.deepEqual(splitInstallments(10000, 3), [3334, 3333, 3333]);
  for (let total = 1; total < 5000; total += 37)
    for (let k = 1; k <= 12; k++) assert.equal(splitInstallments(total, k).reduce((a, b) => a + b), total);
});

// ---------- datas ----------
test("datas: meses e fim de mês", () => {
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonthsToKey("2026-12", 1), "2027-01");
  assert.equal(addMonthsToKey("2026-01", -1), "2025-12");
});

// ---------- faturas ----------
test("compra antes do fechamento entra na fatura do mês; no dia do fechamento vai para a próxima", () => {
  const c = card(5, 12); // fecha 5, vence 12 (mesmo mês)
  assert.equal(invoiceForPurchase(c, "2026-11-03"), "2026-11");
  assert.equal(invoiceForPurchase(c, "2026-11-05"), "2026-12");
  assert.equal(invoiceForPurchase(c, "2026-12-20"), "2027-01");
});

test("vencimento antes do fechamento empurra a fatura para o mês seguinte", () => {
  const c = card(25, 5); // fecha 25, vence 5 do mês seguinte
  assert.equal(invoiceForPurchase(c, "2026-11-24"), "2026-12");
  assert.equal(invoiceForPurchase(c, "2026-11-25"), "2027-01");
  const d = invoiceDates(c, "2026-12");
  assert.equal(d.closingDate, "2026-11-25");
  assert.equal(d.dueDate, "2026-12-05");
  assert.equal(d.openFrom, "2026-10-25");
});

test("fechamento dia 31 em fevereiro usa o último dia do mês", () => {
  const c = card(31, 10);
  assert.equal(invoiceDates(c, "2027-03").closingDate, "2027-02-28");
  assert.equal(invoiceForPurchase(c, "2027-02-27"), "2027-03");
  assert.equal(invoiceForPurchase(c, "2027-02-28"), "2027-04");
});

test("R$ 600 em 6x gera 6 parcelas de R$ 100 em faturas consecutivas", () => {
  const plan = planInstallments(card(5, 12), 60000, 6, "2026-11-20");
  assert.deepEqual(plan.map((p) => p.invoice), ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05"]);
  assert.ok(plan.every((p) => p.amount === 10000));
});

test("limite: parcelado ocupa tudo, pagamento libera, estorno devolve", () => {
  const c = card(5, 12);
  const txs: Transaction[] = planInstallments(c, 60000, 6, "2026-11-20").map((p) =>
    tx({ cardId: "c1", invoice: p.invoice, amount: p.amount, accountId: null }));
  assert.equal(cardUsage(c, txs).available, 200000 - 60000);
  txs.push(tx({ kind: "card_payment", cardId: "c1", invoice: "2026-12", amount: 10000 }));
  assert.equal(cardUsage(c, txs).available, 200000 - 50000);
  txs.push(tx({ kind: "refund", cardId: "c1", invoice: "2027-01", amount: 2500, accountId: null }));
  assert.equal(cardUsage(c, txs).available, 200000 - 47500);
});

test("status da fatura ao longo do tempo", () => {
  const c = card(5, 12);
  const txs = [tx({ cardId: "c1", invoice: "2026-12", amount: 5000, accountId: null })];
  assert.equal(summarizeInvoice(c, "2026-12", txs, "2026-11-01").status, "future");
  assert.equal(summarizeInvoice(c, "2026-12", txs, "2026-11-20").status, "open");
  assert.equal(summarizeInvoice(c, "2026-12", txs, "2026-12-08").status, "closed");
  assert.equal(summarizeInvoice(c, "2026-12", txs, "2026-12-13").status, "overdue");
  txs.push(tx({ kind: "card_payment", cardId: "c1", invoice: "2026-12", amount: 5000 }));
  assert.equal(summarizeInvoice(c, "2026-12", txs, "2026-12-13").status, "paid");
});

// ---------- saldos ----------
test("saldo: só pago conta; transferência não é receita nem despesa; cartão não mexe na conta", () => {
  const a1 = acc("a1", 100000), a2 = acc("a2", 0);
  const txs = [
    tx({ kind: "income", amount: 50000 }),
    tx({ kind: "expense", amount: 20000 }),
    tx({ kind: "expense", amount: 99999, status: "pending" }),
    tx({ kind: "transfer", amount: 30000, accountId: "a1", toAccountId: "a2" }),
    tx({ kind: "expense", amount: 7000, cardId: "c1", invoice: "2026-12", accountId: null }),
    tx({ kind: "card_payment", amount: 7000, cardId: "c1", invoice: "2026-12", accountId: "a1" }),
  ];
  assert.equal(accountBalance(a1, txs), 100000 + 50000 - 20000 - 30000 - 7000);
  assert.equal(accountBalance(a2, txs), 30000);
  assert.equal(availableTotal(state({ accounts: [a1, a2], transactions: txs })), 100000 + 50000 - 20000 - 7000);
  // relatório: despesa = 200 (conta) + 70 (cartão, na fatura de dez). Pagamento da fatura NÃO duplica.
  const nov = monthTotals(txs, "2026-11");
  assert.equal(nov.incomeDone, 50000);
  assert.equal(nov.expenseDone, 20000);
  assert.equal(nov.expenseExpected, 99999);
  assert.equal(monthTotals(txs, "2026-12").expenseDone, 7000);
});

test("pendente vencido vira atrasado", () => {
  const t = tx({ status: "pending", dueDate: "2026-11-10" });
  assert.equal(effectiveStatus(t, "2026-11-11"), "overdue");
  assert.equal(effectiveStatus(t, "2026-11-10"), "pending");
});

// ---------- fluxo de caixa ----------
test("exemplo do documento: R$ 1.000 hoje, +800 no dia 20, -600 antes", () => {
  const s = state({
    accounts: [acc("a1", 100000)],
    transactions: [
      tx({ kind: "expense", amount: 60000, status: "pending", dueDate: "2026-11-15" }),
      tx({ kind: "income", amount: 80000, status: "pending", dueDate: "2026-11-20" }),
    ],
  });
  const r = projectCashflow(s, "2026-11-10", "2026-11-30");
  assert.equal(r.start, 100000); // receita futura NÃO entra no disponível
  assert.deepEqual(r.events.map((e) => e.balanceAfter), [40000, 120000]);
  assert.equal(r.lowest.balance, 40000);
  assert.equal(r.lowest.date, "2026-11-15");
  assert.equal(r.end, 120000);
  assert.equal(safeToSpend(s, "2026-11-10"), 40000);
});

test("fluxo inclui restante da fatura no vencimento e atrasados hoje", () => {
  const c = card(5, 12);
  const s = state({
    accounts: [acc("a1", 100000)],
    cards: [c],
    transactions: [
      tx({ cardId: "c1", invoice: "2026-12", amount: 30000, accountId: null }),
      tx({ kind: "card_payment", cardId: "c1", invoice: "2026-12", amount: 10000 }),
      tx({ kind: "expense", amount: 5000, status: "pending", dueDate: "2026-11-01" }),
    ],
  });
  const r = projectCashflow(s, "2026-11-20", "2026-12-31");
  const inv = r.events.find((e) => e.type === "invoice")!;
  assert.equal(inv.amount, -20000);
  assert.equal(inv.date, "2026-12-12");
  const late = r.events.find((e) => e.overdue)!;
  assert.equal(late.date, "2026-11-20");
  assert.equal(r.start, 100000 - 10000);
});
