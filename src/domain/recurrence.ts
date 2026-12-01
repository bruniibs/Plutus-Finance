import type { AppState, Cents, Frequency, ISODate, Recurrence, Transaction } from "./types";
import { addDays, addMonths, diffDays, endOfMonth } from "./dates";
import { invoiceForPurchase } from "./invoices";

/**
 * REGRAS DE RECORRÊNCIA
 * - A n-ésima ocorrência é calculada a partir da data inicial (não da anterior),
 *   então não "escorrega": mensal no dia 31 cai 31/jan, 28/fev, 31/mar...
 * - Uma ocorrência é identificada por (recorrência, data). Antes de criar um lançamento,
 *   verificamos se esse par já existe — por isso gerar de novo nunca duplica.
 * - Ocorrências excluídas pelo usuário vão para `skipped` e não voltam.
 * - Até o fim do mês atual: viram lançamentos reais (pendentes; no cartão, compras).
 *   Depois disso: são virtuais e só entram na projeção.
 */

const STEP: Record<Exclude<Frequency, "custom">, { every: number; unit: "days" | "months" }> = {
  weekly: { every: 7, unit: "days" },
  biweekly: { every: 14, unit: "days" },
  monthly: { every: 1, unit: "months" },
  bimonthly: { every: 2, unit: "months" },
  quarterly: { every: 3, unit: "months" },
  semiannual: { every: 6, unit: "months" },
  annual: { every: 12, unit: "months" },
};

export const FREQUENCY_LABEL: Record<Frequency, string> = {
  weekly: "Semanal",
  biweekly: "Quinzenal",
  monthly: "Mensal",
  bimonthly: "Bimestral",
  quarterly: "Trimestral",
  semiannual: "Semestral",
  annual: "Anual",
  custom: "Personalizada",
};

export function stepOf(r: Pick<Recurrence, "frequency" | "custom">) {
  if (r.frequency === "custom") {
    const c = r.custom ?? { every: 1, unit: "months" as const };
    return { every: Math.max(1, Math.floor(c.every)), unit: c.unit };
  }
  return STEP[r.frequency];
}

export function frequencyText(r: Pick<Recurrence, "frequency" | "custom">): string {
  if (r.frequency !== "custom") return FREQUENCY_LABEL[r.frequency];
  const s = stepOf(r);
  return `A cada ${s.every} ${s.unit === "days" ? (s.every === 1 ? "dia" : "dias") : s.every === 1 ? "mês" : "meses"}`;
}

/** Data da n-ésima ocorrência (n = 0 é a primeira). */
export function nthOccurrence(r: Pick<Recurrence, "frequency" | "custom" | "startDate">, n: number): ISODate {
  const s = stepOf(r);
  return s.unit === "days" ? addDays(r.startDate, n * s.every) : addMonths(r.startDate, n * s.every);
}

/** Todas as datas de ocorrência dentro de [from, to], respeitando início, fim e `since`. */
export function occurrencesBetween(r: Recurrence, from: ISODate, to: ISODate): ISODate[] {
  const lo = [from, r.since, r.startDate].sort().pop()!;
  const hi = r.endDate && r.endDate < to ? r.endDate : to;
  if (lo > hi) return [];
  const s = stepOf(r);
  // pula direto para perto de `lo` em vez de iterar desde o início
  let n = 0;
  if (s.unit === "days") n = Math.max(0, Math.floor(diffDays(r.startDate, lo) / s.every) - 1);
  else {
    const [ys, ms] = r.startDate.split("-").map(Number), [yl, ml] = lo.split("-").map(Number);
    n = Math.max(0, Math.floor(((yl - ys) * 12 + (ml - ms)) / s.every) - 1);
  }
  const out: ISODate[] = [];
  for (let guard = 0; guard < 2000; guard++, n++) {
    const d = nthOccurrence(r, n);
    if (d > hi) break;
    if (d >= lo) out.push(d);
  }
  return out;
}

export function nextOccurrence(r: Recurrence, today: ISODate): ISODate | null {
  if (!r.active) return null;
  const limit = addDays(today, 3700);
  const list = occurrencesBetween(r, today, limit).filter((d) => !r.skipped.includes(d));
  return list[0] ?? null;
}

/** Valor mensal equivalente (para comparar assinaturas semanais, anuais etc.). */
export function monthlyEquivalent(r: Recurrence): Cents {
  const s = stepOf(r);
  const months = s.unit === "months" ? s.every : s.every / (365.25 / 12);
  return Math.round(r.amount / months);
}

const key = (recId: string, date: ISODate) => `${recId}|${date}`;

export function materializedKeys(txs: Transaction[]): Set<string> {
  const set = new Set<string>();
  for (const t of txs) if (t.recurrence) set.add(key(t.recurrence.id, t.recurrence.date));
  return set;
}

/** Cria o lançamento correspondente a uma ocorrência. */
export function occurrenceTx(state: AppState, r: Recurrence, date: ISODate, id: string, now: string): Transaction | null {
  const card = r.cardId ? state.cards.find((c) => c.id === r.cardId) : undefined;
  if (r.cardId && !card) return null;
  if (!r.cardId && !state.accounts.some((a) => a.id === r.accountId)) return null;
  return {
    id,
    kind: r.kind,
    description: r.name,
    amount: r.amount,
    date,
    dueDate: card ? null : date,
    status: card ? "paid" : "pending",
    paidAt: null,
    accountId: card ? null : r.accountId,
    toAccountId: null,
    cardId: card?.id ?? null,
    invoice: card ? invoiceForPurchase(card, date) : null,
    categoryId: r.categoryId,
    splits: r.splits && r.splits.length > 1 ? r.splits.map((p) => ({ ...p })) : null,
    paymentMethod: card ? "Crédito" : r.paymentMethod,
    notes: r.notes,
    tags: r.tags,
    installment: null,
    recurrence: { id: r.id, date },
    createdAt: now,
  };
}

/**
 * Gera os lançamentos que faltam até o fim do mês atual. Idempotente:
 * rodar duas vezes seguidas não muda nada (e devolve o MESMO objeto de estado).
 */
export function syncRecurrences(state: AppState, today: ISODate, makeId: () => string, now = new Date().toISOString()): AppState {
  const horizon = endOfMonth(today);
  const done = materializedKeys(state.transactions);
  const fresh: Transaction[] = [];
  for (const r of state.recurrences) {
    if (!r.active) continue;
    for (const d of occurrencesBetween(r, r.since, horizon)) {
      if (r.skipped.includes(d) || done.has(key(r.id, d))) continue;
      const t = occurrenceTx(state, r, d, makeId(), now);
      if (t) {
        fresh.push(t);
        done.add(key(r.id, d));
      }
    }
  }
  return fresh.length ? { ...state, transactions: [...state.transactions, ...fresh] } : state;
}

export interface VirtualOccurrence {
  recurrence: Recurrence;
  date: ISODate;
}

/** Ocorrências futuras que ainda não viraram lançamento (para projeção e "próximos"). */
export function virtualOccurrences(state: AppState, from: ISODate, to: ISODate): VirtualOccurrence[] {
  const done = materializedKeys(state.transactions);
  const out: VirtualOccurrence[] = [];
  for (const r of state.recurrences) {
    if (!r.active) continue;
    for (const d of occurrencesBetween(r, from, to)) {
      if (r.skipped.includes(d) || done.has(key(r.id, d))) continue;
      out.push({ recurrence: r, date: d });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
