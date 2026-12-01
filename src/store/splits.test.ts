import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "./defaults";
import * as A from "./actions";
import { migrate } from "./migrate";
import { allocate, categoryParts, normalizeSplits } from "../domain/splits";
import { budgetRows } from "../domain/budget";
import { expensesByCategory } from "../domain/ledger";
import { byCategory } from "../domain/reports";
import type { AppState } from "../domain/types";

const TODAY = "2026-11-15";

function base() {
  let s = emptyState();
  s = A.saveAccount(s, { id: "a1", name: "Conta", institution: "", type: "corrente", initialBalance: 100000, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveCard(s, { id: "c1", name: "Cartão", nickname: "", institution: "", brand: "Visa", limit: 500000, closingDay: 5, dueDay: 12, color: "", paymentAccountId: "a1", archived: false });
  const cat = (n: string) => s.categories.find((c) => c.name === n)!;
  return { s, food: cat("Alimentação"), market: cat("Mercado"), snack: cat("Lanches"), health: cat("Saúde"), pharmacy: cat("Farmácia"), leisure: cat("Lazer") };
}
const tx = (s: AppState, amount: number, categoryId: string | null, splits: { categoryId: string | null; amount: number }[] | null) =>
  A.saveTransaction(s, { kind: "expense", description: "Mercado", amount, date: "2026-11-10", dueDate: null, status: "paid", accountId: "a1", toAccountId: null, categoryId, splits, paymentMethod: "", notes: "", tags: [] });

test("allocate reparte com soma exata, inclusive negativos", () => {
  assert.deepEqual(allocate(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(allocate(-100, [1, 1, 1]), [-34, -33, -33]);
  assert.deepEqual(allocate(1000, [700, 300]), [700, 300]);
  assert.deepEqual(allocate(0, [5, 5]), [0, 0]);
});

test("normalizeSplits junta categorias repetidas, tira zeros e escolhe a principal", () => {
  const n = normalizeSplits([{ categoryId: "m", amount: 100 }, { categoryId: "b", amount: 0 }, { categoryId: "m", amount: 50 }, { categoryId: "h", amount: 30 }], 180)!;
  assert.deepEqual(n.splits, [{ categoryId: "m", amount: 150 }, { categoryId: "h", amount: 30 }]);
  assert.equal(n.categoryId, "m");
  assert.equal(normalizeSplits([{ categoryId: "m", amount: 180 }, { categoryId: "b", amount: 0 }], 180)!.splits, null);
  assert.throws(() => normalizeSplits([{ categoryId: "m", amount: 100 }], 180), /soma/);
});

test("compra dividida: uma linha só, mas cada parte vai para a sua categoria", () => {
  let { s, food, market, snack, health, pharmacy } = base();
  s = A.setBudget(s, "2026-11", food.id, 50000);
  s = A.setBudget(s, "2026-11", health.id, 10000);
  s = tx(s, 25000, market.id, [{ categoryId: market.id, amount: 19500 }, { categoryId: snack.id, amount: 3000 }, { categoryId: pharmacy.id, amount: 2500 }]);
  assert.equal(s.transactions.length, 1);
  const t = s.transactions[0];
  assert.equal(t.categoryId, market.id);
  assert.equal(t.splits!.length, 3);

  const slices = new Map(expensesByCategory(s.transactions, s.categories, "2026-11").map((x) => [x.categoryId, x.value]));
  assert.equal(slices.get(food.id), 22500); // mercado + lanches (ambas de Alimentação)
  assert.equal(slices.get(health.id), 2500);

  const rows = new Map(budgetRows(s, "2026-11", TODAY).map((r) => [r.category.id, r.done]));
  assert.equal(rows.get(food.id), 22500);
  assert.equal(rows.get(health.id), 2500);

  const rep = byCategory(s, { from: "2026-11", to: "2026-11" });
  const foodLine = rep.find((l) => l.id === food.id)!;
  assert.equal(foodLine.value, 22500);
  assert.deepEqual(new Map(foodLine.subs.map((x) => [x.id, x.value])), new Map([[market.id, 19500], [snack.id, 3000]]));
});

test("divisão com soma errada ou categoria inexistente é recusada", () => {
  const { s, market, snack } = base();
  assert.throws(() => tx(s, 25000, market.id, [{ categoryId: market.id, amount: 20000 }, { categoryId: snack.id, amount: 3000 }]), /soma/);
  assert.throws(() => tx(s, 25000, market.id, [{ categoryId: market.id, amount: 20000 }, { categoryId: "nao-existe", amount: 5000 }]), /não existe/);
});

test("compra parcelada dividida: cada parcela na mesma proporção, estorno também", () => {
  let { s, market, snack, food } = base();
  s = A.saveCardPurchase(s, { description: "Atacadão", amount: 30001, date: "2026-11-10", installments: 3, cardId: "c1", categoryId: market.id,
    splits: [{ categoryId: market.id, amount: 20001 }, { categoryId: snack.id, amount: 10000 }], notes: "", tags: [], firstInvoice: null });
  const items = s.transactions;
  assert.equal(items.length, 3);
  for (const it of items) assert.equal(it.splits!.reduce((a, p) => a + p.amount, 0), it.amount);
  assert.deepEqual(A.purchaseSplits(s, items[0]), [{ categoryId: market.id, amount: 20001 }, { categoryId: snack.id, amount: 10000 }]);

  s = A.refundPurchase(s, items[0].id, 3000, "2026-11-12");
  const refund = s.transactions.find((t) => t.kind === "refund")!;
  assert.deepEqual(refund.splits!.map((p) => p.amount), [2000, 1000]);
  assert.deepEqual(categoryParts(refund, -3000).map((p) => p.value), [-2000, -1000]);

  // duplicar mantém a divisão
  s = A.duplicateTransaction(s, items[0].id);
  const copy = s.transactions.filter((t) => t.kind === "expense" && t.installment?.groupId !== items[0].installment!.groupId);
  assert.equal(copy.length, 3);
  assert.deepEqual(A.purchaseSplits(s, copy[0]), [{ categoryId: market.id, amount: 20001 }, { categoryId: snack.id, amount: 10000 }]);
  assert.ok(food); // (categoria-mãe usada nos outros testes)
});

test("excluir categoria usada numa divisão move a parte e junta se cair na mesma", () => {
  let { s, market, snack, pharmacy } = base();
  s = tx(s, 25000, market.id, [{ categoryId: market.id, amount: 19500 }, { categoryId: snack.id, amount: 3000 }, { categoryId: pharmacy.id, amount: 2500 }]);
  assert.equal(A.countCategoryUse(s, pharmacy.id), 1);
  s = A.deleteCategory(s, snack.id, market.id);
  assert.deepEqual(s.transactions[0].splits, [{ categoryId: market.id, amount: 22500 }, { categoryId: pharmacy.id, amount: 2500 }]);
  s = A.deleteCategory(s, pharmacy.id, market.id);
  assert.equal(s.transactions[0].splits, null);
  assert.equal(s.transactions[0].categoryId, market.id);
});

test("migrate descarta divisão inválida e mantém a válida", () => {
  let { s, market, snack } = base();
  s = tx(s, 25000, market.id, [{ categoryId: market.id, amount: 22000 }, { categoryId: snack.id, amount: 3000 }]);
  const good = migrate(JSON.parse(JSON.stringify(s)));
  assert.equal(good.transactions[0].splits!.length, 2);
  const broken = JSON.parse(JSON.stringify(s));
  broken.transactions[0].splits[0].amount = 1;
  assert.equal(migrate(broken).transactions[0].splits, null);
});

test("recorrência dividida: cada cobrança sai dividida e o previsto do orçamento respeita as partes", () => {
  let { s, food, market, snack, health, pharmacy } = base();
  s = A.saveRecurrence(s, {
    name: "Feira do mês", kind: "expense", amount: 40000, frequency: "monthly", custom: null, startDate: "2026-11-20", endDate: null,
    categoryId: market.id, splits: [{ categoryId: market.id, amount: 35000 }, { categoryId: pharmacy.id, amount: 5000 }],
    accountId: "a1", cardId: null, isSubscription: false, active: true, paymentMethod: "Pix", notes: "", tags: [],
  }, TODAY);
  const occ = s.transactions.find((t) => t.recurrence)!;
  assert.deepEqual(occ.splits, [{ categoryId: market.id, amount: 35000 }, { categoryId: pharmacy.id, amount: 5000 }]);
  // dezembro ainda é virtual: entra no previsto dividido
  const spend = new Map(budgetRows(A.setBudget(A.setBudget(s, "2026-12", food.id, 100000), "2026-12", health.id, 10000), "2026-12", TODAY).map((r) => [r.category.id, r.pending]));
  assert.equal(spend.get(food.id), 35000);
  assert.equal(spend.get(health.id), 5000);
  // excluir categoria também move a parte da recorrência
  s = A.deleteCategory(s, pharmacy.id, snack.id);
  assert.deepEqual(s.recurrences[0].splits, [{ categoryId: market.id, amount: 35000 }, { categoryId: snack.id, amount: 5000 }]);
  // soma errada é recusada
  assert.throws(() => A.saveRecurrence(s, { ...s.recurrences[0], splits: [{ categoryId: market.id, amount: 1 }, { categoryId: snack.id, amount: 1 }] }, TODAY), /soma/);
});

test("caixa de entrada: confirmar rascunho dividido cria o lançamento dividido", () => {
  const { s, market, snack } = base();
  const splits = [{ categoryId: market.id, amount: 22000 }, { categoryId: snack.id, amount: 3000 }];
  const n = A.applyInboxItem(s, { id: "i1", origin: "texto", text: "", createdAt: "",
    draft: { kind: "expense", description: "Mercado", amount: 25000, date: "2026-11-10", categoryId: market.id, source: "acc:a1", installments: 1, notes: "", splits } });
  assert.deepEqual(n.transactions[0].splits, splits);
});
