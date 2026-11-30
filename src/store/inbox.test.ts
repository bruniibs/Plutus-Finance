import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "./defaults";
import * as A from "./actions";
import { accountBalance } from "../domain/ledger";
import type { AppState } from "../domain/types";
import type { InboxDraft, InboxItem } from "../domain/inbox";

function setup(): AppState {
  let s = emptyState();
  s = A.saveAccount(s, { id: "a1", name: "Conta", institution: "", type: "corrente", initialBalance: 100000, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveCard(s, { id: "c1", name: "Cartão", nickname: "", institution: "", brand: "Visa", limit: 200000, closingDay: 5, dueDay: 12, color: "", paymentAccountId: "a1", archived: false });
  return s;
}
const item = (d: Partial<InboxDraft>, id = "i1"): InboxItem => ({
  id, origin: "texto", text: "", createdAt: "",
  draft: { kind: "expense", description: "Mercado", amount: 3290, date: "2026-11-25", categoryId: null, source: "acc:a1", installments: 1, notes: "", ...d },
});

test("caixa de entrada: confirmar despesa em conta abate o saldo", () => {
  const s = A.applyInboxItem(setup(), item({}));
  assert.equal(accountBalance(s.accounts[0], s.transactions), 100000 - 3290);
  assert.equal(s.transactions[0].importKey, "inbox:i1");
  assert.equal(s.transactions[0].status, "paid");
});

test("caixa de entrada: confirmar o mesmo item duas vezes não duplica", () => {
  const once = A.applyInboxItem(setup(), item({}));
  assert.equal(A.applyInboxItem(once, item({})), once);
  assert.ok(A.inboxAlreadyApplied(once, "i1"));
});

test("caixa de entrada: compra parcelada no cartão marca todas as parcelas", () => {
  const s = A.applyInboxItem(setup(), item({ source: "card:c1", installments: 3, amount: 30000 }));
  assert.equal(s.transactions.length, 3);
  assert.ok(s.transactions.every((t) => t.cardId === "c1" && t.importKey === "inbox:i1"));
});

test("caixa de entrada: sem valor ou sem conta pede revisão", () => {
  assert.throws(() => A.applyInboxItem(setup(), item({ amount: null })), /valor/);
  assert.throws(() => A.applyInboxItem(setup(), item({ source: null })), /conta ou o cartão/);
});
