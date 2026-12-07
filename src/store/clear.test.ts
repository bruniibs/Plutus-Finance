import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDemo } from "./demo";
import * as A from "./actions";
import { syncRecurrences } from "../domain/recurrence";
import { debtStatus } from "../domain/debts";
import { goalProgress } from "../domain/goals";
import { investmentStatus } from "../domain/investments";
import { balancesById } from "../domain/ledger";
import { uid } from "./defaults";

const TODAY = "2026-12-07";

test("zerar movimentações: apaga lançamentos e mantém os cadastros", () => {
  const s = buildDemo(TODAY);
  assert.ok(s.transactions.length > 50);
  const n = A.clearMovements(s, "initial", TODAY);
  assert.equal(n.transactions.length, 0);
  for (const k of ["accounts", "cards", "categories", "budgets", "recurrences", "goals", "debts", "investments"] as const)
    assert.equal(n[k].length, s[k].length, k);
  assert.deepEqual(n.settings, s.settings);
});

test("zerar movimentações: escolha do saldo das contas", () => {
  const s = buildDemo(TODAY);
  const before = balancesById(s);
  const initial = Object.fromEntries(s.accounts.map((a) => [a.id, a.initialBalance]));
  assert.deepEqual(balancesById(A.clearMovements(s, "initial", TODAY)), initial);
  assert.deepEqual(balancesById(A.clearMovements(s, "current", TODAY)), before);
  assert.ok(Object.values(balancesById(A.clearMovements(s, "zero", TODAY))).every((v) => v === 0));
});

test("zerar movimentações: dívidas, metas e investimentos não mudam de valor", () => {
  const s = buildDemo(TODAY);
  const n = A.clearMovements(s, "initial", TODAY);
  for (const d of s.debts) assert.equal(debtStatus(n, n.debts.find((x) => x.id === d.id)!, TODAY).balance, debtStatus(s, d, TODAY).balance, d.name);
  for (const g of s.goals) assert.equal(goalProgress(n.goals.find((x) => x.id === g.id)!, TODAY).saved, goalProgress(g, TODAY).saved, g.name);
  for (const i of s.investments) assert.equal(investmentStatus(n.investments.find((x) => x.id === i.id)!, TODAY).value, investmentStatus(i, TODAY).value, i.name);
  assert.ok(n.goals.every((g) => g.entries.every((e) => e.txId === null)));
  // excluir um aporte depois não tenta apagar lançamento que não existe
  const g = n.goals.find((x) => x.entries.length)!;
  assert.doesNotThrow(() => A.deleteGoalEntry(n, g.id, g.entries[0].id));
});

test("zerar movimentações: recorrências recomeçam de hoje (as antigas não voltam)", () => {
  const n = syncRecurrences(A.clearMovements(buildDemo(TODAY), "initial", TODAY), TODAY, uid);
  const occ = n.transactions.filter((t) => t.recurrence);
  assert.ok(occ.length > 0, "as cobranças deste mês a partir de hoje aparecem");
  assert.ok(occ.every((t) => t.recurrence!.date >= TODAY), "nada antes de hoje é recriado");
});
