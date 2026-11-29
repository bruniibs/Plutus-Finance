import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "./defaults";
import * as A from "./actions";
import { goalProgress, goalSaved, goalTimeline } from "../domain/goals";
import { balancesById } from "../domain/ledger";
import type { Goal } from "../domain/types";

const TODAY = "2026-11-26";
function base() {
  let s = emptyState();
  s = A.saveAccount(s, { id: "a1", name: "Conta", institution: "", type: "corrente", initialBalance: 200000, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveAccount(s, { id: "res", name: "Reserva", institution: "", type: "reserva", initialBalance: 50000, color: "", icon: "", includeInTotal: false, archived: false });
  s = A.saveGoal(s, { name: "Notebook", description: "", target: 500000, initial: 50000, targetDate: "2027-11-26", accountId: "res", icon: "laptop", color: "#5b6cff", image: null }, TODAY);
  return s;
}
const g0 = (over: Partial<Goal> = {}): Goal => ({ id: "g", name: "x", description: "", target: 120000, initial: 0, targetDate: null, accountId: null, icon: "", color: "", image: null, entries: [], archived: false, createdAt: "2026-01-01", ...over });

test("aporte vindo de outra conta cria transferência real", () => {
  let s = base();
  const id = s.goals[0].id;
  s = A.addGoalEntry(s, id, { kind: "deposit", amount: 30000, date: TODAY, note: "", otherAccountId: "a1" });
  const b = balancesById(s);
  assert.equal(b.a1, 170000);
  assert.equal(b.res, 80000);
  assert.equal(goalSaved(s.goals[0]), 80000);
  // excluir o aporte desfaz a transferência
  s = A.deleteGoalEntry(s, id, s.goals[0].entries[0].id);
  assert.equal(balancesById(s).a1, 200000);
  assert.equal(s.transactions.length, 0);
});

test("aporte só registrado não mexe nas contas; retirada não passa do guardado", () => {
  let s = base();
  const id = s.goals[0].id;
  s = A.addGoalEntry(s, id, { kind: "deposit", amount: 10000, date: TODAY, note: "", otherAccountId: null });
  assert.equal(s.transactions.length, 0);
  assert.throws(() => A.addGoalEntry(s, id, { kind: "withdraw", amount: 60001, date: TODAY, note: "", otherAccountId: null }), /maior que o guardado/);
  s = A.addGoalEntry(s, id, { kind: "withdraw", amount: 60000, date: TODAY, note: "", otherAccountId: "a1" });
  assert.equal(goalSaved(s.goals[0]), 0);
  assert.equal(balancesById(s).a1, 260000); // voltou para a conta
});

test("progresso, ritmo e previsão", () => {
  const g = g0({ targetDate: "2027-05-26", entries: [
    { id: "1", kind: "deposit", amount: 10000, date: "2026-09-10", note: "", txId: null },
    { id: "2", kind: "deposit", amount: 10000, date: "2026-10-10", note: "", txId: null },
    { id: "3", kind: "deposit", amount: 10000, date: "2026-11-10", note: "", txId: null },
  ] });
  const p = goalProgress(g, TODAY);
  assert.equal(p.saved, 30000);
  assert.equal(p.remaining, 90000);
  assert.equal(p.avgMonthly, 10000);
  assert.equal(p.eta, "2027-08-26"); // 9 meses
  assert.equal(p.pace, "behind"); // prazo em maio
  assert.equal(p.monthlyNeeded, Math.ceil(90000 / (181 / (365.25 / 12))));
  assert.equal(goalProgress({ ...g, targetDate: "2027-12-01" }, TODAY).pace, "on_track");
  assert.equal(goalProgress({ ...g, targetDate: null }, TODAY).pace, "no_date");
  assert.equal(goalProgress({ ...g, targetDate: "2026-11-01" }, TODAY).pace, "overdue");
  assert.equal(goalProgress({ ...g, initial: 90000 }, TODAY).pace, "done");
  assert.equal(goalProgress({ ...g, entries: [], createdAt: "2026-11-20" }, TODAY).pace, "starting");
  assert.deepEqual(goalTimeline(g).map((x) => x.balance), [0, 10000, 20000, 30000]);
});

test("validações da meta", () => {
  const s = base();
  assert.throws(() => A.saveGoal(s, { name: "", description: "", target: 100, initial: 0, targetDate: null, accountId: null, icon: "", color: "", image: null }, TODAY), /nome/);
  assert.throws(() => A.saveGoal(s, { name: "x", description: "", target: 0, initial: 0, targetDate: null, accountId: null, icon: "", color: "", image: null }, TODAY), /maior que zero/);
});

test("excluir a transferência pelos lançamentos remove o aporte da meta", () => {
  let s = base();
  const id = s.goals[0].id;
  s = A.addGoalEntry(s, id, { kind: "deposit", amount: 30000, date: TODAY, note: "", otherAccountId: "a1" });
  s = A.deleteTransaction(s, s.transactions[0].id);
  assert.equal(s.goals[0].entries.length, 0);
  assert.equal(balancesById(s).a1, 200000);
});
