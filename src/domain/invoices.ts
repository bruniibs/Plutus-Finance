import type { Card, Cents, ISODate, MonthKey, Transaction } from "./types";
import { addDays, addMonthsToKey, clampDay, monthKey, monthKeyOf, parseISO, parseMonth } from "./dates";
import { splitInstallments, sum } from "./money";

/**
 * REGRAS DE FATURA
 * - Cada fatura é identificada pelo MÊS DE VENCIMENTO ("2026-12" = fatura que vence em dezembro).
 * - O cartão fecha no dia F e vence no dia V.
 *   Se V > F, a fatura fecha e vence no mesmo mês. Se V <= F, vence no mês seguinte ao fechamento.
 * - Compra feita ANTES do dia de fechamento entra na fatura que fecha naquele mês.
 *   Compra NO dia do fechamento ou depois vai para a fatura seguinte ("melhor dia de compra").
 * - Dias inexistentes (31 em fevereiro) viram o último dia do mês.
 */

type CardDays = Pick<Card, "closingDay" | "dueDay">;

const dueOffset = (c: CardDays) => (c.dueDay > c.closingDay ? 0 : 1);

/** Mês de fechamento de uma fatura identificada pelo mês de vencimento. */
export function closingMonthOf(card: CardDays, invoice: MonthKey): MonthKey {
  return addMonthsToKey(invoice, -dueOffset(card));
}

export function invoiceDates(card: CardDays, invoice: MonthKey) {
  const cm = parseMonth(closingMonthOf(card, invoice));
  const closingDate = clampDay(cm.y, cm.m, card.closingDay);
  const pm = parseMonth(closingMonthOf(card, addMonthsToKey(invoice, -1)));
  const prevClosing = clampDay(pm.y, pm.m, card.closingDay);
  const dm = parseMonth(invoice);
  const dueDate = clampDay(dm.y, dm.m, card.dueDay);
  // A fatura recebe compras de [prevClosing, closingDate)
  return { openFrom: prevClosing, lastPurchaseDay: addDays(closingDate, -1), closingDate, dueDate };
}

/** Em qual fatura (mês de vencimento) cai uma compra feita em `date`. */
export function invoiceForPurchase(card: CardDays, date: ISODate): MonthKey {
  const { y, m } = parseISO(date);
  const closingThisMonth = clampDay(y, m, card.closingDay);
  const closingMonth = date < closingThisMonth ? monthKeyOf(y, m) : addMonthsToKey(monthKeyOf(y, m), 1);
  return addMonthsToKey(closingMonth, dueOffset(card));
}

export function currentInvoice(card: CardDays, today: ISODate): MonthKey {
  return invoiceForPurchase(card, today);
}

export interface PlannedInstallment {
  number: number;
  total: number;
  amount: Cents;
  invoice: MonthKey;
}

/** R$ 600 em 6x a partir da fatura da compra -> 6 parcelas de R$ 100 em faturas consecutivas. */
export function planInstallments(card: CardDays, totalCents: Cents, n: number, purchaseDate: ISODate): PlannedInstallment[] {
  const first = invoiceForPurchase(card, purchaseDate);
  return splitInstallments(totalCents, n).map((amount, i) => ({
    number: i + 1,
    total: n,
    amount,
    invoice: addMonthsToKey(first, i),
  }));
}

/** Valor com sinal de um item de cartão: compra soma, estorno subtrai. */
export function cardSignedAmount(t: Transaction): Cents {
  if (t.kind === "expense") return t.amount;
  if (t.kind === "refund") return -t.amount;
  return 0;
}

export type InvoiceStatus = "future" | "open" | "closed" | "paid" | "overdue" | "empty";

export interface InvoiceSummary {
  cardId: string;
  invoice: MonthKey;
  total: Cents; // compras - estornos
  paid: Cents;
  remaining: Cents;
  openFrom: ISODate;
  lastPurchaseDay: ISODate;
  closingDate: ISODate;
  dueDate: ISODate;
  status: InvoiceStatus;
  items: Transaction[];
  payments: Transaction[];
}

export function summarizeInvoice(card: Card, invoice: MonthKey, txs: Transaction[], today: ISODate): InvoiceSummary {
  const items = txs.filter((t) => t.cardId === card.id && t.invoice === invoice && (t.kind === "expense" || t.kind === "refund"));
  const payments = txs.filter((t) => t.cardId === card.id && t.invoice === invoice && t.kind === "card_payment");
  const total = sum(items.map(cardSignedAmount));
  const paid = sum(payments.map((p) => p.amount));
  const remaining = Math.max(0, total - paid);
  const d = invoiceDates(card, invoice);
  let status: InvoiceStatus;
  if (today < d.openFrom) status = "future";
  else if (today < d.closingDate) status = "open"; // pode receber pagamento antecipado, mas continua aberta
  else if (total <= 0) status = "empty";
  else if (remaining === 0) status = "paid";
  else if (today > d.dueDate) status = "overdue";
  else status = "closed";
  return { cardId: card.id, invoice, total, paid, remaining, ...d, status, items, payments };
}

/** Todas as faturas que têm algum movimento, mais a atual. Ordenadas. */
export function invoiceKeysForCard(card: Card, txs: Transaction[], today: ISODate): MonthKey[] {
  const keys = new Set<MonthKey>([currentInvoice(card, today)]);
  for (const t of txs) if (t.cardId === card.id && t.invoice) keys.add(t.invoice);
  return [...keys].sort();
}

export interface CardUsage {
  limit: Cents;
  used: Cents; // tudo que ainda ocupa limite (inclui parcelas futuras)
  available: Cents;
  usedPct: number;
}

/**
 * Limite usado = compras (todas as parcelas, inclusive futuras) - estornos - pagamentos.
 * Uma compra parcelada ocupa o limite TODO na hora; cada fatura paga libera a sua parte.
 */
export function cardUsage(card: Card, txs: Transaction[]): CardUsage {
  let used = 0;
  for (const t of txs) {
    if (t.cardId !== card.id) continue;
    if (t.kind === "card_payment") used -= t.amount;
    else used += cardSignedAmount(t);
  }
  used = Math.max(0, used);
  return { limit: card.limit, used, available: card.limit - used, usedPct: card.limit > 0 ? used / card.limit : 0 };
}

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  future: "Futura",
  open: "Aberta",
  closed: "Fechada",
  paid: "Paga",
  overdue: "Atrasada",
  empty: "Sem gastos",
};

export { monthKey };
