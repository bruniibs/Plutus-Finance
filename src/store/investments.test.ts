import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "./defaults";
import * as A from "./actions";
import { migrate } from "./migrate";
import { buildDemo } from "./demo";
import { accountBalance, monthTotals } from "../domain/ledger";
import { investmentStatus, investmentValueAt, portfolio } from "../domain/investments";
import { netWorthSeries } from "../domain/reports";
import type { AppState } from "../domain/types";

const TODAY = "2026-11-30";

function base(): AppState {
  let s = emptyState();
  s = A.saveAccount(s, { id: "a1", name: "Conta", institution: "", type: "corrente", initialBalance: 500000, color: "", icon: "", includeInTotal: true, archived: false });
  return s;
}
const create = (s: AppState, over: Partial<A.InvestmentInput> = {}) =>
  A.saveInvestment(s, { name: "CDB", kind: "renda_fixa", institution: "Banco", maturity: null, notes: "", startAmount: 100000, startDate: "2026-09-01", ...over }, TODAY);

test("valor = último valor informado ± aplicações e resgates depois dele; rendimento sobre o aplicado", () => {
  let s = create(base());
  const id = s.investments[0].id;
  s = A.addInvestmentEntry(s, id, { kind: "value", amount: 102000, date: "2026-10-01", note: "", accountId: null });
  s = A.addInvestmentEntry(s, id, { kind: "deposit", amount: 50000, date: "2026-10-10", note: "", accountId: null });
  s = A.addInvestmentEntry(s, id, { kind: "withdraw", amount: 20000, date: "2026-11-05", note: "", accountId: null });
  const inv = s.investments[0];
  assert.equal(investmentValueAt(inv, "2026-09-15"), 100000);
  assert.equal(investmentValueAt(inv, "2026-10-01"), 102000);
  assert.equal(investmentValueAt(inv, "2026-10-20"), 152000);
  const st = investmentStatus(inv, TODAY);
  assert.equal(st.value, 132000);
  assert.equal(st.invested, 130000); // 100 + 50 − 20
  assert.equal(st.gain, 2000);
  assert.equal(st.lastValueDate, "2026-10-01");
  assert.equal(st.daysSinceUpdate, 60);

  // "hoje vale X" substitui a estimativa
  s = A.addInvestmentEntry(s, id, { kind: "value", amount: 135500, date: TODAY, note: "", accountId: null });
  const st2 = investmentStatus(s.investments[0], TODAY);
  assert.equal(st2.value, 135500);
  assert.equal(st2.gain, 5500);
  assert.ok(Math.abs(st2.gainPct! - 5500 / 130000) < 1e-9);
});

test("ao criar com valor atual diferente, registra a atualização de hoje", () => {
  const s = create(base(), { currentValue: 104000 });
  const st = investmentStatus(s.investments[0], TODAY);
  assert.equal(st.value, 104000);
  assert.equal(st.invested, 100000);
  assert.equal(s.investments[0].entries.length, 2);
});

test("aplicar a partir de uma conta tira o dinheiro dela sem virar despesa; excluir desfaz", () => {
  let s = create(base(), { startAmount: 0 });
  const id = s.investments[0].id;
  s = A.addInvestmentEntry(s, id, { kind: "deposit", amount: 80000, date: "2026-11-10", note: "", accountId: "a1" });
  const tx = s.transactions[0];
  assert.equal(tx.kind, "transfer");
  assert.equal(tx.investmentId, id);
  assert.equal(accountBalance(s.accounts[0], s.transactions), 420000);
  const m = monthTotals(s.transactions, "2026-11");
  assert.equal(m.expenseDone, 0);
  assert.equal(m.incomeDone, 0);

  // resgate volta para a conta
  s = A.addInvestmentEntry(s, id, { kind: "withdraw", amount: 30000, date: "2026-11-20", note: "", accountId: "a1" });
  assert.equal(accountBalance(s.accounts[0], s.transactions), 450000);
  assert.throws(() => A.addInvestmentEntry(s, id, { kind: "withdraw", amount: 60000, date: TODAY, note: "", accountId: null }), /maior que o valor/);

  // excluir o lançamento pela lista tira o movimento do investimento
  s = A.deleteTransaction(s, tx.id);
  assert.equal(s.investments[0].entries.filter((e) => e.kind === "deposit").length, 0);
  assert.equal(accountBalance(s.accounts[0], s.transactions), 530000);
  // e excluir o movimento tira a transferência
  const w = s.investments[0].entries.find((e) => e.kind === "withdraw")!;
  s = A.deleteInvestmentEntry(s, id, w.id);
  assert.equal(s.transactions.length, 0);
  const s2 = A.addInvestmentEntry(s, id, { kind: "deposit", amount: 100, date: TODAY, note: "", accountId: "a1" });
  assert.throws(() => A.duplicateTransaction(s2, s2.transactions[0].id), /Investimentos/);
});

test("patrimônio soma os investimentos (aplicar de uma conta não muda o total)", () => {
  let s = create(base(), { startAmount: 0 });
  const id = s.investments[0].id;
  const before = netWorthSeries(s, ["2026-11"])[0];
  s = A.addInvestmentEntry(s, id, { kind: "deposit", amount: 80000, date: "2026-11-10", note: "", accountId: "a1" });
  const after = netWorthSeries(s, ["2026-11"])[0];
  assert.equal(after.net, before.net);
  assert.equal(after.investments, 80000);
  s = A.addInvestmentEntry(s, id, { kind: "value", amount: 81000, date: "2026-11-25", note: "", accountId: null });
  assert.equal(netWorthSeries(s, ["2026-11"])[0].net, before.net + 1000);
});

test("carteira: distribuição por tipo, arquivados de fora e alerta de valor desatualizado", () => {
  let s = create(base());
  s = create(s, { name: "Ações", kind: "acoes", startAmount: 100000, currentValue: 300000 });
  s = create(s, { name: "Velho", kind: "cripto", startAmount: 50000 });
  s = A.saveInvestment(s, { ...s.investments[2], archived: true }, TODAY);
  const pf = portfolio(s.investments, TODAY);
  assert.equal(pf.value, 400000);
  assert.deepEqual(pf.slices.map((x) => [x.kind, x.share]), [["acoes", 0.75], ["renda_fixa", 0.25]]);
  assert.equal(pf.stale, 1); // o CDB nunca teve o valor atualizado
});

test("migrate: estado antigo ganha lista vazia; demo traz investimentos coerentes", () => {
  const old = JSON.parse(JSON.stringify(base()));
  delete old.investments;
  assert.deepEqual(migrate(old).investments, []);
  const demo = buildDemo(TODAY);
  assert.ok(demo.investments.length >= 3);
  for (const inv of demo.investments) assert.ok(investmentStatus(inv, TODAY).value > 0);
});
