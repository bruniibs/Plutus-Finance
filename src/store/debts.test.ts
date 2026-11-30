import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "./defaults";
import * as A from "./actions";
import { debtStatus, nextDueDate, nextInstallment, projectPayoff, simulatePlan, strategyOrder } from "../domain/debts";
import { balancesById } from "../domain/ledger";
import { syncRecurrences, virtualOccurrences } from "../domain/recurrence";
import type { AppState } from "../domain/types";

const TODAY = "2026-11-26";

function base(): AppState {
  let s = emptyState();
  s = A.saveAccount(s, { id: "a1", name: "Conta", institution: "", type: "corrente", initialBalance: 500000, color: "", icon: "", includeInTotal: true, archived: false });
  return s;
}
const input = (over: Partial<A.DebtInput> = {}): A.DebtInput => ({
  name: "Empréstimo", creditor: "Banco", kind: "emprestimo", color: "#b4532f", icon: "landmark",
  originalAmount: 1000000, balance: 600000, balanceDate: TODAY, monthlyRate: null,
  installment: null, dueDay: null, installmentsLeft: null, accountId: "a1", categoryId: null, notes: "", ...over,
});
const debt = (s: AppState) => s.debts[s.debts.length - 1];

test("dívida nova: valida e usa a categoria Dívidas", () => {
  assert.throws(() => A.saveDebt(base(), input({ name: " " }), TODAY), /nome/);
  assert.throws(() => A.saveDebt(base(), input({ balance: 0 }), TODAY), /quanto você ainda deve/);
  assert.throws(() => A.saveDebt(base(), input({ monthlyRate: 150 }), TODAY), /Juros/);
  assert.throws(() => A.saveDebt(base(), input({ installment: 50000, dueDay: 10, accountId: null }), TODAY), /conta/);
  const s = A.saveDebt(base(), input(), TODAY);
  const cat = s.categories.find((c) => c.id === debt(s).categoryId)!;
  assert.equal(cat.name, "Dívidas");
});

test("sem juros: saldo = saldo inicial − pagamentos; pagamento é despesa real na conta", () => {
  let s = A.saveDebt(base(), input(), TODAY);
  s = A.registerDebtPayment(s, debt(s).id, { amount: 100000, date: TODAY, accountId: "a1", note: "" }, TODAY);
  assert.equal(debtStatus(s, debt(s), TODAY).balance, 500000);
  assert.equal(balancesById(s).a1, 400000);
  const t = s.transactions.find((x) => x.debtId === debt(s).id)!;
  assert.equal(t.kind, "expense");
  assert.equal(t.status, "paid");
  // não deixa pagar mais do que deve
  assert.throws(() => A.registerDebtPayment(s, debt(s).id, { amount: 500001, date: TODAY, accountId: "a1", note: "" }, TODAY), /maior que o saldo/);
});

test("com juros: saldo cresce a cada mês completo e cai com os pagamentos", () => {
  let s = A.saveDebt(base(), input({ balance: 100000, balanceDate: "2026-09-26", monthlyRate: 2 }), TODAY);
  // 26/10: 100.000 + 2% = 102.000; 26/11: 104.040
  assert.equal(debtStatus(s, debt(s), TODAY).balance, 104040);
  s = A.registerDebtPayment(s, debt(s).id, { amount: 2000, date: "2026-10-27", accountId: "a1", note: "" }, TODAY);
  // 26/10: 102.000 → paga 2.000 em 27/10 → 100.000 → 26/11: 102.000
  const st = debtStatus(s, debt(s), TODAY);
  assert.equal(st.balance, 102000);
  assert.equal(st.interestSinceAnchor, 4000);
});

test("ajuste pelo valor do credor passa a valer a partir da data", () => {
  let s = A.saveDebt(base(), input({ balance: 100000, balanceDate: "2026-09-26", monthlyRate: 2 }), TODAY);
  s = A.adjustDebtBalance(s, debt(s).id, { date: "2026-11-20", balance: 98000, note: "extrato" });
  assert.equal(debtStatus(s, debt(s), TODAY).balance, 98000);
  assert.equal(debtStatus(s, debt(s), "2026-12-20").balance, 99960);
  s = A.deleteDebtAdjustment(s, debt(s).id, debt(s).adjustments[0].id);
  assert.equal(debtStatus(s, debt(s), TODAY).balance, 104040);
});

test("parcela vira recorrência; pagar a parcela abate o saldo; tirar a parcela remove a recorrência", () => {
  let s = A.saveDebt(base(), input({ installment: 50000, dueDay: 10, installmentsLeft: 12 }), TODAY);
  const d = debt(s);
  const rec = s.recurrences.find((r) => r.id === d.recurrenceId)!;
  assert.equal(rec.amount, 50000);
  assert.equal(rec.startDate, "2026-12-10");
  assert.equal(rec.endDate, "2027-11-10");
  // parcelas futuras aparecem na projeção
  const next = virtualOccurrences(s, "2026-12-01", "2027-02-28").filter((o) => o.recurrence.id === rec.id);
  assert.equal(next.length, 3);
  // paga a parcela de dezembro como qualquer recorrência
  s = A.payOccurrence(s, rec.id, "2026-12-10", "2026-12-10");
  assert.equal(debtStatus(s, debt(s), "2026-12-10").balance, 550000);
  // edição mantém a mesma recorrência
  s = A.saveDebt(s, { ...input({ installment: 60000, dueDay: 10, installmentsLeft: 12 }), id: d.id }, TODAY);
  assert.equal(debt(s).recurrenceId, rec.id);
  assert.equal(s.recurrences.find((r) => r.id === rec.id)!.amount, 60000);
  // sem parcela: recorrência sai, pagamento feito continua contando
  s = A.saveDebt(s, { ...input(), id: d.id }, TODAY);
  assert.equal(debt(s).recurrenceId, null);
  assert.equal(s.recurrences.some((r) => r.id === rec.id), false);
});

test("quitar encerra as parcelas futuras", () => {
  let s = A.saveDebt(base(), input({ balance: 80000, installment: 40000, dueDay: 10 }), TODAY);
  const d = debt(s);
  s = A.registerDebtPayment(s, d.id, { amount: 80000, date: TODAY, accountId: "a1", note: "quitação" }, TODAY);
  assert.equal(debtStatus(s, debt(s), TODAY).done, true);
  assert.equal(s.recurrences.find((r) => r.id === d.recurrenceId)!.active, false);
});

test("excluir a dívida tira parcelas futuras e mantém os pagamentos como despesas", () => {
  let s = A.saveDebt(base(), input({ installment: 50000, dueDay: 10 }), TODAY);
  const d = debt(s);
  s = A.registerDebtPayment(s, d.id, { amount: 10000, date: TODAY, accountId: "a1", note: "" }, TODAY);
  s = A.deleteDebt(s, d.id, TODAY);
  assert.equal(s.debts.length, 0);
  assert.equal(s.recurrences.length, 0);
  const t = s.transactions.find((x) => x.description.startsWith("Pagamento"))!;
  assert.equal(t.debtId, null);
  assert.equal(balancesById(s).a1, 490000);
});

test("próximo vencimento respeita meses curtos", () => {
  assert.equal(nextDueDate(10, "2026-11-26"), "2026-12-10");
  assert.equal(nextDueDate(31, "2027-02-01"), "2027-02-28");
  assert.equal(nextDueDate(26, "2026-11-26"), "2026-11-26");
});

test("previsão de quitação: sem juros, com juros e parcela que não cobre os juros", () => {
  const a = projectPayoff(100000, null, 25000, "2026-12-10");
  assert.equal(a.months, 4);
  assert.equal(a.payoffDate, "2027-03-10");
  assert.equal(a.totalInterest, 0);
  const b = projectPayoff(100000, 2, 25000, "2026-12-10");
  assert.equal(b.months, 5);
  assert.ok(b.totalInterest > 0);
  assert.equal(b.totalPaid, 100000 + b.totalInterest);
  const c = projectPayoff(100000, 10, 10000, "2026-12-10");
  assert.equal(c.neverEnds, true);
});

test("plano: avalanche paga menos juros; bola de neve quita a menor primeiro", () => {
  const debts = [
    { id: "cartao", balance: 300000, ratePct: 12, minPayment: 30000 },
    { id: "amigo", balance: 50000, ratePct: 0, minPayment: 10000 },
    { id: "banco", balance: 800000, ratePct: 2, minPayment: 40000 },
  ];
  assert.deepEqual(strategyOrder(debts, "avalanche"), ["cartao", "banco", "amigo"]);
  assert.deepEqual(strategyOrder(debts, "snowball"), ["amigo", "cartao", "banco"]);
  const av = simulatePlan(debts, 20000, "avalanche");
  const sn = simulatePlan(debts, 20000, "snowball");
  assert.ok(av.feasible && sn.feasible);
  assert.ok(av.totalInterest < sn.totalInterest);
  assert.ok(sn.payoffMonth.amigo < av.payoffMonth.amigo);
  // pagar a mais encurta o prazo
  assert.ok(simulatePlan(debts, 50000, "avalanche").months < av.months);
  // orçamento que não cobre os juros: inviável
  assert.equal(simulatePlan([{ id: "x", balance: 1000000, ratePct: 15, minPayment: 10000 }], 0, "avalanche").feasible, false);
});

test("próxima parcela: atrasada primeiro; senão a próxima data ainda não paga", () => {
  let s = A.saveDebt(base(), input({ installment: 50000, dueDay: 10 }), TODAY);
  const d = debt(s);
  // a primeira parcela (10/12) ainda é virtual: vem da regra
  assert.deepEqual(nextInstallment(s, d, TODAY), { date: "2026-12-10", amount: 50000, overdue: false });
  // paga a de dezembro: a próxima passa a ser janeiro
  s = A.payOccurrence(s, d.recurrenceId!, "2026-12-10", "2026-12-10");
  assert.equal(nextInstallment(s, debt(s), "2026-12-10")?.date, "2027-01-10");
  // em fevereiro, com janeiro sem pagar: janeiro aparece como atrasada
  const feb = syncRecurrences(s, "2027-02-05", () => Math.random().toString(36).slice(2));
  const n = nextInstallment(feb, debt(feb), "2027-02-05")!;
  assert.equal(n.date, "2027-01-10");
  assert.equal(n.overdue, true);
});
