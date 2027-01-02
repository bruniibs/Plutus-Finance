import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "./defaults";
import * as A from "./actions";
import { migrate } from "./migrate";
import { buildPlan } from "../domain/importers/plan";
import { firstRule, parseTerms, ruleMatches } from "../domain/rules";
import { balancesById, monthTotals } from "../domain/ledger";
import type { AppState, Rule } from "../domain/types";

const TODAY = "2027-01-10";
const rule = (over: Partial<A.RuleInput>): A.RuleInput => ({ name: "", terms: "", direction: "any", min: null, max: null, sourceId: null, categoryId: null, rename: null, tags: [], transferTo: null, ignore: false, active: true, ...over });

function setup(): AppState {
  let s = emptyState();
  s = A.saveAccount(s, { id: "bb", name: "Banco do Brasil", institution: "Banco do Brasil", type: "corrente", initialBalance: 100000, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveAccount(s, { id: "poup", name: "Poupança", institution: "Nubank", type: "poupanca", initialBalance: 0, color: "", icon: "", includeInTotal: false, archived: false });
  return s;
}
const cat = (s: AppState, n: string) => s.categories.find((c) => c.name === n)!.id;

test("combinação: palavras sem acento/maiúscula, sentido, faixa de valor e origem", () => {
  assert.deepEqual(parseTerms(" Uber, 99 APP ;uber "), ["uber", "99 app"]);
  const r: Rule = { id: "r", name: "x", terms: ["uber", "99 app"], direction: "out", min: 500, max: 10000, sourceId: "acc:bb", categoryId: null, rename: null, tags: [], transferTo: null, ignore: false, active: true };
  assert.ok(ruleMatches(r, { description: "UBER *TRIP", amount: -2350, source: "acc:bb" }));
  assert.ok(ruleMatches(r, { description: "Pagamento 99 App", amount: -900, source: "acc:bb" }));
  assert.equal(ruleMatches(r, { description: "Uber", amount: 2350, source: "acc:bb" }), false); // entrada
  assert.equal(ruleMatches(r, { description: "Uber", amount: -200, source: "acc:bb" }), false); // abaixo do mínimo
  assert.equal(ruleMatches(r, { description: "Uber", amount: -2350, source: "card:x" }), false); // outra origem
  assert.equal(ruleMatches({ ...r, active: false }, { description: "Uber", amount: -2350, source: "acc:bb" }), false);
  // a primeira da lista vence
  assert.equal(firstRule([{ ...r, id: "a", sourceId: null }, { ...r, id: "b", sourceId: null }], { description: "uber", amount: -1000, source: null })?.id, "a");
});

test("salvar regra: valida e ajusta o sentido pela categoria", () => {
  let s = setup();
  assert.throws(() => A.saveRule(s, rule({ terms: " , " , categoryId: cat(s, "Transporte") })), /palavra/);
  assert.throws(() => A.saveRule(s, rule({ terms: "uber" })), /o que a regra faz/);
  s = A.saveRule(s, rule({ terms: "Uber, 99", categoryId: cat(s, "Transporte") }));
  assert.equal(s.rules![0].direction, "out"); // categoria de despesa → só saídas
  assert.equal(s.rules![0].name, "uber, 99");
  s = A.saveRule(s, rule({ terms: "padaria", categoryId: cat(s, "Alimentação"), name: "Padaria" }));
  s = A.moveRule(s, s.rules![1].id, -1);
  assert.equal(s.rules![0].name, "Padaria");
  assert.equal(migrate(JSON.parse(JSON.stringify(s))).rules!.length, 2);
});

test("importação: regra define categoria, nome, tags, transferência e ignorar", () => {
  let s = setup();
  s = A.saveRule(s, rule({ name: "Uber", terms: "uber", categoryId: cat(s, "Transporte"), rename: "Uber", tags: ["trabalho"] }));
  s = A.saveRule(s, rule({ name: "Guardar", terms: "bruna da silva", direction: "out", transferTo: "poup" }));
  s = A.saveRule(s, rule({ name: "Pix rejeitado", terms: "pix rejeitado", ignore: true }));
  const src = [
    { line: 1, date: "2027-01-05", description: "UBER *TRIP HELP.UBER.COM", amount: -2350 },
    { line: 2, date: "2027-01-06", description: "Pix Enviado - Bruna da Silva Sant Ana", amount: -300000 },
    { line: 3, date: "2027-01-06", description: "Pix Rejeitado - Ordem Rejeitada", amount: 13671 },
  ];
  const plan = buildPlan(s, { kind: "account", accountId: "bb" }, src);
  assert.deepEqual([plan[0].action, plan[0].categoryId, plan[0].label, plan[0].tags], ["expense", cat(s, "Transporte"), "Uber", ["trabalho"]]);
  assert.deepEqual([plan[1].action, plan[1].toAccountId], ["transfer", "poup"]);
  assert.deepEqual([plan[2].include, plan[2].state], [false, "ignored"]);
  assert.match(plan[2].reason!, /Regra “Pix rejeitado”/);
  s = A.applyImport(s, { kind: "account", accountId: "bb" }, plan, TODAY).state;
  const uber = s.transactions.find((t) => t.description === "Uber")!;
  assert.deepEqual(uber.tags, ["importado", "trabalho"]);
  assert.equal(balancesById(s).poup, 300000); // virou transferência, não despesa
  assert.equal(monthTotals(s.transactions, "2027-01").expenseDone, 2350);
});

test("aplicar nos lançamentos que já existem: categoria e despesa que vira transferência", () => {
  let s = setup();
  const add = (description: string, amount: number) =>
    (s = A.saveTransaction(s, { kind: "expense", description, amount, date: "2027-01-05", dueDate: null, status: "paid", accountId: "bb", toAccountId: null, categoryId: null, paymentMethod: "", notes: "", tags: [] }));
  add("Pix Enviado - Bruna da Silva", 300000);
  add("Pix Enviado - Bruna da Silva", 100000);
  add("Uber", 2000);
  s = A.saveRule(s, rule({ name: "Guardar", terms: "bruna da silva", direction: "out", transferTo: "poup" }));
  const r = s.rules![0];
  assert.equal(A.ruleTargets(s, r).length, 2);
  const out = A.applyRuleToExisting(s, r.id);
  assert.equal(out.changed, 2);
  s = out.state;
  assert.equal(s.transactions.filter((t) => t.kind === "transfer").length, 2);
  assert.equal(balancesById(s).poup, 400000);
  assert.equal(monthTotals(s.transactions, "2027-01").expenseDone, 2000);
  assert.equal(A.ruleTargets(s, r).length, 0); // aplicar de novo não muda nada
});
