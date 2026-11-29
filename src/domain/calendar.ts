import type { AppState, Cents, ISODate } from "./types";
import { addDays, parseISO, toISO } from "./dates";
import { effectiveStatus } from "./ledger";
import { invoiceDates, invoiceForPurchase, invoiceKeysForCard, summarizeInvoice, type InvoiceStatus } from "./invoices";
import { virtualOccurrences } from "./recurrence";

/**
 * EVENTOS DO CALENDÁRIO
 * Cada evento fica no dia em que o dinheiro se move (ou deveria se mover):
 * - lançamento pago: data do pagamento; pendente: vencimento (atrasado continua no dia em que venceu)
 * - fatura: dia do vencimento, com o total e o que falta pagar
 * - compra no cartão: dia da compra (informativo: o dinheiro sai na fatura)
 * - recorrência ainda não lançada: dia previsto
 * `cash` diz quanto aquele evento mexe no caixa (contas). Compras no cartão têm cash = 0.
 */

export type CalKind = "income" | "expense" | "transfer" | "invoice" | "card" | "card_payment";

export interface CalEvent {
  id: string; // id do lançamento, "inv:cardId:fatura" ou "rec:recId:data"
  date: ISODate;
  kind: CalKind;
  label: string;
  amount: Cents; // valor do evento (positivo)
  cash: Cents; // efeito no caixa: + entra, - sai, 0 neutro
  status: "done" | "pending" | "overdue" | "virtual";
  txId?: string;
  categoryId?: string | null;
  cardId?: string;
  invoice?: string;
  invoiceStatus?: InvoiceStatus;
  remaining?: Cents;
  installmentsCount?: number;
  detail?: string;
}

export function calendarEvents(state: AppState, from: ISODate, to: ISODate, today: ISODate): CalEvent[] {
  const out: CalEvent[] = [];
  const inRange = (d: ISODate) => d >= from && d <= to;

  const seenGroups = new Set<string>();
  for (const t of state.transactions) {
    if (t.cardId && (t.kind === "expense" || t.kind === "refund")) {
      if (!inRange(t.date)) continue;
      // compra parcelada aparece uma vez só, com o valor total
      if (t.installment) {
        if (seenGroups.has(t.installment.groupId)) continue;
        seenGroups.add(t.installment.groupId);
      }
      const card = state.cards.find((c) => c.id === t.cardId);
      const total = t.installment?.purchaseTotal ?? t.amount;
      out.push({
        id: t.id, txId: t.id, date: t.date, kind: "card", label: t.description, amount: total, cash: 0, status: "done",
        categoryId: t.categoryId, cardId: t.cardId, invoice: t.invoice ?? undefined,
        detail: `${card?.nickname || card?.name || "Cartão"}${t.installment ? ` · em ${t.installment.total}x` : ""}${t.kind === "refund" ? " · estorno" : ""}`,
      });
      continue;
    }
    const st = effectiveStatus(t, today);
    const date = t.status === "paid" ? t.paidAt ?? t.date : t.dueDate ?? t.date;
    if (!inRange(date)) continue;
    const kind: CalKind = t.kind === "card_payment" ? "card_payment" : t.kind === "refund" ? "income" : t.kind;
    const cash = kind === "income" ? t.amount : kind === "expense" || kind === "card_payment" ? -t.amount : 0;
    out.push({
      id: t.id, txId: t.id, date, kind, label: t.description, amount: t.amount, cash, categoryId: t.categoryId,
      status: st === "paid" ? "done" : st === "overdue" ? "overdue" : "pending",
    });
  }

  for (const card of state.cards) {
    const keys = new Set(invoiceKeysForCard(card, state.transactions, today));
    const extra = new Map<string, number>();
    for (const v of virtualOccurrences(state, today, to)) {
      if (v.recurrence.cardId !== card.id || v.recurrence.kind !== "expense") continue;
      const k = invoiceForPurchase(card, v.date);
      extra.set(k, (extra.get(k) ?? 0) + v.recurrence.amount);
      keys.add(k);
    }
    for (const key of keys) {
      const due = invoiceDates(card, key).dueDate;
      if (!inRange(due)) continue;
      const inv = summarizeInvoice(card, key, state.transactions, today);
      const add = extra.get(key) ?? 0;
      const total = inv.total + add;
      if (total <= 0 && inv.paid === 0) continue;
      const remaining = inv.remaining + add;
      out.push({
        id: `inv:${card.id}:${key}`, date: due, kind: "invoice", label: `Fatura ${card.nickname || card.name}`, amount: total,
        cash: -remaining, cardId: card.id, invoice: key, invoiceStatus: inv.status, remaining,
        installmentsCount: inv.items.filter((t) => t.installment).length,
        status: remaining <= 0 ? "done" : due < today ? "overdue" : add > 0 ? "virtual" : "pending",
      });
    }
  }

  for (const v of virtualOccurrences(state, from < today ? today : from, to)) {
    const r = v.recurrence;
    const card = r.cardId ? state.cards.find((c) => c.id === r.cardId) : undefined;
    out.push({
      id: `rec:${r.id}:${v.date}`, date: v.date, kind: card ? "card" : r.kind, label: r.name, amount: r.amount,
      cash: card ? 0 : r.kind === "income" ? r.amount : -r.amount, status: "virtual", categoryId: r.categoryId,
      cardId: card?.id, detail: card ? `${card.nickname || card.name} · recorrente` : "recorrente",
    });
  }

  const order: Record<CalKind, number> = { income: 0, invoice: 1, expense: 2, card_payment: 3, transfer: 4, card: 5 };
  return out.sort((a, b) => (a.date === b.date ? order[a.kind] - order[b.kind] || b.amount - a.amount : a.date < b.date ? -1 : 1));
}

export interface DayTotals {
  in: Cents; // entradas no caixa
  out: Cents; // saídas do caixa (positivo)
  card: Cents; // compras no cartão (não saem do caixa no dia)
  count: number;
  overdue: number;
}

export function totalsByDay(events: CalEvent[]): Map<ISODate, DayTotals> {
  const m = new Map<ISODate, DayTotals>();
  for (const e of events) {
    const t = m.get(e.date) ?? { in: 0, out: 0, card: 0, count: 0, overdue: 0 };
    if (e.kind === "card") t.card += e.amount;
    // fatura conta só o que ainda falta pagar; o que já foi pago aparece no dia do pagamento
    else if (e.cash > 0) t.in += e.cash;
    else t.out += -e.cash;
    t.count++;
    if (e.status === "overdue") t.overdue++;
    m.set(e.date, t);
  }
  return m;
}

/** Dias que aparecem na grade do mês (de domingo a sábado, semanas completas). */
export function monthGrid(year: number, month: number): ISODate[][] {
  const first = toISO(year, month, 1);
  const dow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  let d = addDays(first, -dow);
  const weeks: ISODate[][] = [];
  do {
    const w: ISODate[] = [];
    for (let i = 0; i < 7; i++, d = addDays(d, 1)) w.push(d);
    weeks.push(w);
  } while (parseISO(d).m === month && parseISO(d).y === year);
  return weeks;
}

/** Domingo da semana que contém `d`. */
export function weekStart(d: ISODate): ISODate {
  const { y, m, d: day } = parseISO(d);
  return addDays(d, -new Date(Date.UTC(y, m - 1, day)).getUTCDay());
}
