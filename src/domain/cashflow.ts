import type { AppState, Cents, ISODate } from "./types";
import { addDays, endOfMonth, maxDate } from "./dates";
import { availableTotal } from "./ledger";
import { invoiceForPurchase, invoiceKeysForCard, summarizeInvoice } from "./invoices";
import { virtualOccurrences } from "./recurrence";
import { sum } from "./money";

/**
 * FLUXO DE CAIXA PROJETADO
 * Parte do dinheiro DISPONÍVEL hoje (só contas que entram no total, só lançamentos pagos)
 * e aplica, dia a dia, o que está PREVISTO:
 *   + receitas pendentes/agendadas
 *   - despesas pendentes/agendadas (fora do cartão)
 *   - o que falta pagar de cada fatura, na data de vencimento
 *   ± transferências pendentes entre uma conta do total e uma fora dele
 * Itens atrasados entram HOJE (é dinheiro que já deveria ter saído/entrado).
 * Receita futura nunca é tratada como disponível: ela só aparece no saldo projetado.
 */

export type FlowEventType = "income" | "expense" | "invoice" | "transfer";

export interface FlowEvent {
  date: ISODate;
  type: FlowEventType;
  label: string;
  amount: Cents; // com sinal
  overdue: boolean;
  refId: string; // id do lançamento, "cardId:fatura" ou "rec:recId:data" (recorrência ainda não lançada)
  recurring?: boolean;
  balanceAfter: Cents;
}

export interface CashflowResult {
  start: Cents;
  events: FlowEvent[];
  daily: { date: ISODate; balance: Cents }[];
  end: Cents;
  lowest: { date: ISODate; balance: Cents };
  incoming: Cents; // previsto a receber no período
  committed: Cents; // comprometido a pagar no período
}

export function projectCashflow(state: AppState, today: ISODate, until: ISODate): CashflowResult {
  const included = new Set(state.accounts.filter((a) => a.includeInTotal && !a.archived).map((a) => a.id));
  const raw: Omit<FlowEvent, "balanceAfter">[] = [];

  for (const t of state.transactions) {
    if (t.status === "paid" || t.cardId) continue;
    const due = t.dueDate ?? t.date;
    const overdue = due < today;
    const date = maxDate(due, today);
    if (date > until) continue;
    let amount = 0;
    let type: FlowEventType = "expense";
    if (t.kind === "income" && t.accountId && included.has(t.accountId)) {
      amount = t.amount;
      type = "income";
    } else if (t.kind === "expense" && t.accountId && included.has(t.accountId)) {
      amount = -t.amount;
    } else if (t.kind === "transfer") {
      const out = t.accountId && included.has(t.accountId);
      const inn = t.toAccountId && included.has(t.toAccountId);
      if (out === inn) continue; // entre contas do total: não muda o disponível
      amount = out ? -t.amount : t.amount;
      type = "transfer";
    } else continue;
    raw.push({ date, type, label: t.description, amount, overdue, refId: t.id, recurring: !!t.recurrence });
  }

  // Recorrências futuras que ainda não viraram lançamento
  const virtualCard = new Map<string, number>(); // "cardId|fatura" -> valor
  for (const v of virtualOccurrences(state, today, until)) {
    const r = v.recurrence;
    if (r.cardId) {
      const card = state.cards.find((c) => c.id === r.cardId);
      if (!card) continue;
      const k = `${card.id}|${invoiceForPurchase(card, v.date)}`;
      virtualCard.set(k, (virtualCard.get(k) ?? 0) + (r.kind === "expense" ? r.amount : 0));
    } else if (r.accountId && included.has(r.accountId)) {
      raw.push({ date: v.date, type: r.kind, label: r.name, amount: r.kind === "income" ? r.amount : -r.amount, overdue: false, refId: `rec:${r.id}:${v.date}`, recurring: true });
    }
  }

  for (const card of state.cards) {
    const keys = new Set(invoiceKeysForCard(card, state.transactions, today));
    for (const k of virtualCard.keys()) if (k.startsWith(card.id + "|")) keys.add(k.split("|")[1]);
    for (const key of [...keys].sort()) {
      const inv = summarizeInvoice(card, key, state.transactions, today);
      const remaining = inv.remaining + (virtualCard.get(`${card.id}|${key}`) ?? 0);
      if (remaining <= 0) continue;
      const overdue = inv.dueDate < today;
      const date = maxDate(inv.dueDate, today);
      if (date > until) continue;
      raw.push({ date, type: "invoice", label: `Fatura ${card.nickname || card.name}`, amount: -remaining, overdue, refId: `${card.id}:${key}` });
    }
  }

  // No mesmo dia, entradas antes das saídas (o salário cai antes do boleto debitar)
  raw.sort((a, b) => (a.date === b.date ? b.amount - a.amount : a.date < b.date ? -1 : 1));

  const start = availableTotal(state);
  let bal = start;
  const events: FlowEvent[] = raw.map((e) => ({ ...e, balanceAfter: (bal += e.amount) }));

  const daily: CashflowResult["daily"] = [];
  let lowest = { date: today, balance: start };
  let i = 0;
  let running = start;
  for (let d = today; d <= until; d = addDays(d, 1)) {
    while (i < events.length && events[i].date === d) running = events[i++].balanceAfter;
    daily.push({ date: d, balance: running });
    if (running < lowest.balance) lowest = { date: d, balance: running };
  }

  return {
    start,
    events,
    daily,
    end: running,
    lowest,
    incoming: sum(events.filter((e) => e.amount > 0).map((e) => e.amount)),
    committed: Math.abs(sum(events.filter((e) => e.amount < 0).map((e) => e.amount))),
  };
}

/**
 * "Quanto posso gastar sem comprometer minhas contas?"
 * = o menor saldo projetado até o fim do período. Gastar mais que isso hoje
 * faz o saldo ficar negativo em algum dia antes de o dinheiro previsto chegar.
 */
export function safeToSpend(state: AppState, today: ISODate, until = endOfMonth(today)): Cents {
  return Math.max(0, projectCashflow(state, today, until).lowest.balance);
}
