import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "./defaults";
import * as A from "./actions";
import { migrate } from "./migrate";
import { EMPTY_FILTER, NO_CATEGORY, allTags, applyFilter, filterTotals, hasFilters, parseCents, periodRange, type TxFilter } from "../domain/txfilter";
import type { AppState } from "../domain/types";

const TODAY = "2027-01-15";
const MONTH = "2027-01";

function setup(): AppState {
  let s = emptyState();
  s = A.saveAccount(s, { id: "a1", name: "Conta", institution: "", type: "corrente", initialBalance: 500000, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveAccount(s, { id: "a2", name: "Carteira", institution: "", type: "carteira", initialBalance: 0, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveCard(s, { id: "c1", name: "Cartão", nickname: "", institution: "", brand: "Visa", limit: 500000, closingDay: 5, dueDay: 12, color: "", paymentAccountId: "a1", archived: false });
  return s;
}
const cat = (s: AppState, n: string) => s.categories.find((c) => c.name === n)!.id;
const tx = (s: AppState, over: Partial<A.TxInput>) =>
  A.saveTransaction(s, { kind: "expense", description: "x", amount: 1000, date: TODAY, dueDate: null, status: "paid", accountId: "a1", toAccountId: null, categoryId: null, paymentMethod: "", notes: "", tags: [], ...over });
const f = (over: Partial<TxFilter>): TxFilter => ({ ...EMPTY_FILTER, ...over });
const names = (s: AppState, fl: TxFilter, today = TODAY) => applyFilter(s, fl, MONTH, today).map((t) => t.description).sort();

test("valor digitado: vírgula, ponto de milhar e R$", () => {
  assert.equal(parseCents("45,9"), 4590);
  assert.equal(parseCents("1.234,56"), 123456);
  assert.equal(parseCents("45.90"), 4590);
  assert.equal(parseCents("1.000"), 100000);
  assert.equal(parseCents("R$ 10"), 1000);
  assert.equal(parseCents(""), null);
  assert.equal(parseCents("abc"), null);
});

test("períodos: atalhos e de/até usam a data do lançamento", () => {
  assert.deepEqual(periodRange({ mode: "preset", preset: "last30" }, TODAY), { from: "2026-12-17", to: TODAY });
  assert.deepEqual(periodRange({ mode: "preset", preset: "thisYear" }, TODAY), { from: "2027-01-01", to: "2027-12-31" });
  assert.deepEqual(periodRange({ mode: "preset", preset: "lastYear" }, TODAY), { from: "2026-01-01", to: "2026-12-31" });
  assert.deepEqual(periodRange({ mode: "preset", preset: "last12m" }, TODAY), { from: "2026-01-16", to: TODAY });
  let s = setup();
  s = tx(s, { description: "Dezembro", date: "2026-12-20" });
  s = tx(s, { description: "Novembro", date: "2026-11-10" });
  s = tx(s, { description: "Janeiro", date: "2027-01-03" });
  assert.deepEqual(names(s, f({})), ["Janeiro"]); // mês navegado
  assert.deepEqual(names(s, f({ period: { mode: "preset", preset: "last30" } })), ["Dezembro", "Janeiro"]);
  assert.deepEqual(names(s, f({ period: { mode: "range", from: "2026-11-01", to: "2026-12-31" } })), ["Dezembro", "Novembro"]);
  assert.deepEqual(names(s, f({ period: { mode: "range", from: "2026-12-01", to: null } })), ["Dezembro", "Janeiro"]);
  assert.deepEqual(names(s, f({ period: { mode: "all" } })), ["Dezembro", "Janeiro", "Novembro"]);
});

test("várias categorias (a mãe inclui as filhas), sem categoria, várias tags e várias contas", () => {
  let s = setup();
  const alim = cat(s, "Alimentação"), mercado = cat(s, "Mercado"), transp = cat(s, "Transporte");
  assert.equal(s.categories.find((c) => c.id === mercado)!.parentId, alim);
  s = tx(s, { description: "Mercado", categoryId: mercado, tags: ["casa"] });
  s = tx(s, { description: "Ônibus", categoryId: transp, accountId: "a2", tags: ["Trabalho"] });
  s = tx(s, { description: "Sem nada" });
  s = A.saveCardPurchase(s, { description: "Livro", amount: 5000, date: TODAY, installments: 1, cardId: "c1", categoryId: null, notes: "", tags: ["presente", "casa"], firstInvoice: null, });
  const all = f({ period: { mode: "all" } });
  assert.deepEqual(names(s, { ...all, categories: [alim, transp] }), ["Mercado", "Ônibus"]);
  assert.deepEqual(names(s, { ...all, categories: [NO_CATEGORY] }), ["Livro", "Sem nada"]);
  assert.deepEqual(names(s, { ...all, tags: ["trabalho", "presente"] }), ["Livro", "Ônibus"]);
  assert.deepEqual(names(s, { ...all, sources: ["acc:a2", "card:c1"] }), ["Livro", "Ônibus"]);
  assert.deepEqual(names(s, { ...all, sources: ["acc:a1"] }), ["Mercado", "Sem nada"]);
  assert.deepEqual(allTags(s).map((t) => [t.tag, t.count]), [["casa", 2], ["presente", 1], ["Trabalho", 1]]);
});

test("busca: sem acento, várias palavras, valor e nome da categoria", () => {
  let s = setup();
  s = tx(s, { description: "Café da manhã", amount: 1290, categoryId: cat(s, "Restaurante"), notes: "com a Ana" });
  s = tx(s, { description: "Cafeteira nova", amount: 123456, tags: ["casa"] });
  s = tx(s, { description: "Padaria", amount: 800 });
  const q = (x: string) => names(s, f({ q: x }));
  assert.deepEqual(q("cafe"), ["Cafeteira nova", "Café da manhã"]);
  assert.deepEqual(q("cafe ana"), ["Café da manhã"]);
  assert.deepEqual(q("12,90"), ["Café da manhã"]);
  assert.deepEqual(q("1.234,56"), ["Cafeteira nova"]);
  assert.deepEqual(q("1234,56"), ["Cafeteira nova"]);
  assert.deepEqual(q("#casa"), ["Cafeteira nova"]);
  assert.deepEqual(q("restaurante"), ["Café da manhã"]);
});

test("faixa de valor, totais e despesas por categoria do que foi filtrado", () => {
  let s = setup();
  const alim = cat(s, "Alimentação");
  s = tx(s, { description: "Mercado", amount: 20000, categoryId: cat(s, "Mercado"), splits: [{ categoryId: cat(s, "Mercado"), amount: 15000 }, { categoryId: cat(s, "Cuidados pessoais"), amount: 5000 }] });
  s = tx(s, { description: "Lanche", amount: 3000, categoryId: cat(s, "Lanches") });
  s = tx(s, { kind: "income", description: "Salário", amount: 300000, categoryId: null });
  const list = applyFilter(s, f({ min: 2500, max: 25000 }), MONTH, TODAY);
  assert.deepEqual(list.map((t) => t.description).sort(), ["Lanche", "Mercado"]);
  const tot = filterTotals(s, applyFilter(s, f({}), MONTH, TODAY));
  assert.equal(tot.count, 3);
  assert.equal(tot.income, 300000);
  assert.equal(tot.expense, 23000);
  assert.equal(tot.byCategory[0].categoryId, alim);
  assert.equal(tot.byCategory[0].value, 18000);
  assert.equal(tot.byCategory[1].value, 5000);
  // tudo numa categoria-mãe só: separa pelas subcategorias
  let u = setup();
  u = tx(u, { description: "Mercado", amount: 15000, categoryId: cat(u, "Mercado") });
  u = tx(u, { description: "Lanche", amount: 3000, categoryId: cat(u, "Lanches") });
  const only = filterTotals(u, applyFilter(u, f({}), MONTH, TODAY));
  assert.deepEqual(only.byCategory.map((b) => [b.categoryId, b.value]), [[cat(u, "Mercado"), 15000], [cat(u, "Lanches"), 3000]]);
  assert.equal(hasFilters(f({})), false);
  assert.equal(hasFilters(f({ tags: ["x"] })), true);
});

test("filtros salvos: salvar, substituir pelo nome, apagar e sobreviver ao migrate", () => {
  let s = setup();
  assert.throws(() => A.saveFilter(s, "  ", EMPTY_FILTER), /nome/);
  s = A.saveFilter(s, "Rolês", f({ tags: ["role"], period: { mode: "preset", preset: "last90" } }));
  s = A.saveFilter(s, "rolês", f({ tags: ["role", "bar"] }));
  assert.equal(s.settings.savedFilters!.length, 1);
  assert.deepEqual(s.settings.savedFilters![0].filter.tags, ["role", "bar"]);
  s = A.saveFilter(s, "Grandes", f({ min: 50000 }));
  const back = migrate(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(back.settings.savedFilters, s.settings.savedFilters);
  const bad = migrate({ ...JSON.parse(JSON.stringify(s)), settings: { ...s.settings, savedFilters: [{ id: "x", name: "ok", filter: { period: { mode: "??" }, min: -5, type: "zzz", tags: [1, "a"] } }, { id: 3 }] } });
  assert.deepEqual(bad.settings.savedFilters, [{ id: "x", name: "ok", filter: { ...EMPTY_FILTER, tags: ["a"] } }]);
  s = A.deleteFilter(s, s.settings.savedFilters![0].id);
  assert.deepEqual(s.settings.savedFilters!.map((x) => x.name), ["Grandes"]);
});
