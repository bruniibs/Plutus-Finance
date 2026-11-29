import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "./defaults";
import * as A from "./actions";
import { calendarEvents, monthGrid, totalsByDay, weekStart } from "../domain/calendar";

const TODAY = "2026-11-20";

function base() {
  let s = emptyState();
  s = A.saveAccount(s, { id: "a1", name: "Conta", institution: "", type: "corrente", initialBalance: 100000, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveCard(s, { id: "c1", name: "Roxo", nickname: "", institution: "", brand: "Visa", limit: 100000, closingDay: 5, dueDay: 12, color: "", paymentAccountId: "a1", archived: false });
  return s;
}
const tx = (over: Partial<A.TxInput>): A.TxInput => ({ kind: "expense", description: "x", amount: 1000, date: TODAY, dueDate: null, status: "paid", accountId: "a1", toAccountId: null, categoryId: null, paymentMethod: "", notes: "", tags: [], ...over });

test("grade do mês começa no domingo e cobre semanas completas", () => {
  const g = monthGrid(2026, 11); // 1/11/2026 é domingo
  assert.equal(g[0][0], "2026-11-01");
  assert.equal(g.length, 5);
  assert.equal(g[4][6], "2026-12-05");
  const f = monthGrid(2027, 2); // 1/2/2027 é segunda
  assert.equal(f[0][0], "2027-01-31");
  assert.equal(weekStart("2026-11-26"), "2026-11-22");
});

test("pendente no vencimento, pago no dia do pagamento, atrasado marcado", () => {
  let s = base();
  s = A.saveTransaction(s, tx({ description: "Luz", status: "pending", date: "2026-11-01", dueDate: "2026-11-25" }));
  s = A.saveTransaction(s, tx({ description: "Água", status: "pending", date: "2026-11-01", dueDate: "2026-11-10" }));
  s = A.saveTransaction(s, tx({ description: "Pago", status: "paid", date: "2026-11-03" }));
  const ev = calendarEvents(s, "2026-11-01", "2026-11-30", TODAY);
  assert.equal(ev.find((e) => e.label === "Luz")!.date, "2026-11-25");
  assert.equal(ev.find((e) => e.label === "Água")!.status, "overdue");
  assert.equal(ev.find((e) => e.label === "Pago")!.date, "2026-11-03");
});

test("compra no cartão no dia da compra (sem mexer no caixa) e fatura no vencimento", () => {
  let s = base();
  s = A.saveCardPurchase(s, { description: "Fone", amount: 60000, date: "2026-11-08", installments: 6, cardId: "c1", categoryId: null, notes: "", tags: [], firstInvoice: null });
  const ev = calendarEvents(s, "2026-11-01", "2026-12-31", TODAY);
  const buys = ev.filter((e) => e.kind === "card");
  assert.equal(buys.length, 1); // a compra aparece uma vez, com o total, na data da compra
  assert.equal(buys[0].amount, 60000);
  assert.ok(buys.every((e) => e.cash === 0 && e.date === "2026-11-08"));
  const inv = ev.find((e) => e.kind === "invoice")!;
  assert.equal(inv.date, "2026-12-12");
  assert.equal(inv.cash, -10000);
  const tot = totalsByDay(ev);
  assert.equal(tot.get("2026-12-12")!.out, 10000);
  assert.equal(tot.get("2026-11-08")!.card, 60000);
});

test("recorrência futura aparece como prevista e soma na fatura do cartão", () => {
  let s = base();
  s = A.saveRecurrence(s, { name: "Aluguel", kind: "expense", amount: 80000, frequency: "monthly", custom: null, startDate: "2026-12-05", endDate: null, categoryId: null, accountId: "a1", cardId: null, isSubscription: false, active: true, paymentMethod: "", notes: "", tags: [] }, TODAY);
  s = A.saveRecurrence(s, { name: "Streaming", kind: "expense", amount: 3990, frequency: "monthly", custom: null, startDate: "2026-12-01", endDate: null, categoryId: null, accountId: null, cardId: "c1", isSubscription: true, active: true, paymentMethod: "", notes: "", tags: [] }, TODAY);
  const ev = calendarEvents(s, "2026-12-01", "2026-12-31", TODAY);
  const rent = ev.find((e) => e.label === "Aluguel")!;
  assert.equal(rent.status, "virtual");
  assert.equal(rent.cash, -80000);
  const inv = ev.find((e) => e.kind === "invoice")!; // streaming de 01/12 cai na fatura que vence 12/12
  assert.equal(inv.remaining, 3990);
});
