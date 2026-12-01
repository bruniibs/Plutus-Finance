import type { AppState, Category, Cents, ISODate, MonthKey } from "./types";
import { addMonthsToKey, daysInMonth, monthKey, parseISO, parseMonth, toISO } from "./dates";
import { expenseValue, isCardItem, reportMonth } from "./ledger";
import { invoiceForPurchase } from "./invoices";
import { virtualOccurrences } from "./recurrence";
import { categoryParts } from "./splits";

/**
 * REGRAS DE ORÇAMENTO
 * - Orçamento é por categoria-mãe e por mês; gastos nas subcategorias contam para a mãe.
 * - "Gasto" = despesas pagas + compras no cartão (no mês da fatura, como no resto do app) - estornos.
 * - "Previsto" = despesas ainda a pagar no mês + recorrências que ainda não viraram lançamento.
 * - Estados (pelo gasto, não pelo previsto):
 *     dentro (< 80%) · atenção (80% a < 100%) · atingido (100%, com folga de 1% ou R$ 1) · ultrapassado
 * - Ritmo: no mês atual, compara o gasto com a fração do mês que já passou.
 */

export type BudgetStatus = "ok" | "warn" | "reached" | "over";

export const BUDGET_STATUS_LABEL: Record<BudgetStatus, string> = {
  ok: "Dentro do orçamento",
  warn: "Atenção",
  reached: "Limite atingido",
  over: "Orçamento ultrapassado",
};

export function budgetStatus(spent: Cents, limit: Cents): BudgetStatus {
  if (limit <= 0) return spent > 0 ? "over" : "ok";
  const slack = Math.max(100, Math.round(limit * 0.01));
  if (spent > limit + slack) return "over";
  if (spent >= limit - slack && spent >= limit * 0.99) return "reached";
  if (spent >= limit * 0.8) return "warn";
  return "ok";
}

/** Raiz de uma categoria (a própria, se já for mãe). */
export function rootOf(categories: Category[], id: string | null): Category | undefined {
  let c = id ? categories.find((x) => x.id === id) : undefined;
  while (c?.parentId) {
    const p = categories.find((x) => x.id === c!.parentId);
    if (!p) break;
    c = p;
  }
  return c;
}

export interface Spending {
  done: Cents;
  pending: Cents;
}

/** Gasto feito e previsto por categoria-mãe no mês. Chave "none" = sem categoria. */
export function spendingByRoot(state: AppState, month: MonthKey, today: ISODate): Map<string, Spending> {
  const out = new Map<string, Spending>();
  const add = (catId: string | null, done: number, pending: number) => {
    const k = rootOf(state.categories, catId)?.id ?? "none";
    const cur = out.get(k) ?? { done: 0, pending: 0 };
    cur.done += done;
    cur.pending += pending;
    out.set(k, cur);
  };
  for (const t of state.transactions) {
    const v = expenseValue(t);
    if (!v || reportMonth(t) !== month) continue;
    const done = t.status === "paid" || isCardItem(t);
    for (const p of categoryParts(t, v)) add(p.categoryId, done ? p.value : 0, done ? 0 : p.value);
  }
  // Recorrências ainda não lançadas. No cartão vale o mês da fatura, então uma cobrança
  // no fim do mês anterior pode cair aqui — por isso a busca começa um mês antes.
  const { y, m } = parseMonth(month);
  const start = addMonthsToKey(month, -1) + "-01";
  const from = start > today ? start : today;
  const to = toISO(y, m, daysInMonth(y, m));
  for (const v of virtualOccurrences(state, from, to)) {
    const r = v.recurrence;
    if (r.kind !== "expense") continue;
    const card = r.cardId ? state.cards.find((c) => c.id === r.cardId) : undefined;
    const ref = card ? invoiceForPurchase(card, v.date) : monthKey(v.date);
    if (ref === month) for (const p of categoryParts(r, r.amount)) add(p.categoryId, 0, p.value);
  }
  return out;
}

export interface BudgetRow {
  budgetId: string;
  category: Category;
  limit: Cents;
  done: Cents;
  pending: Cents;
  remaining: Cents; // limite - gasto (negativo = excesso)
  pct: number; // gasto / limite
  projectedPct: number; // (gasto + previsto) / limite
  status: BudgetStatus;
  pace: number | null; // fração do mês já decorrida (só no mês atual)
}

export function monthProgress(month: MonthKey, today: ISODate): number | null {
  if (monthKey(today) !== month) return null;
  const { y, m, d } = parseISO(today);
  return d / daysInMonth(y, m);
}

export function budgetRows(state: AppState, month: MonthKey, today: ISODate): BudgetRow[] {
  const spend = spendingByRoot(state, month, today);
  const pace = monthProgress(month, today);
  return state.budgets
    .filter((b) => b.month === month)
    .map((b) => {
      const category = state.categories.find((c) => c.id === b.categoryId);
      if (!category) return null;
      const s = spend.get(b.categoryId) ?? { done: 0, pending: 0 };
      return {
        budgetId: b.id, category, limit: b.amount, done: s.done, pending: s.pending, remaining: b.amount - s.done,
        pct: b.amount > 0 ? s.done / b.amount : 0, projectedPct: b.amount > 0 ? (s.done + s.pending) / b.amount : 0,
        status: budgetStatus(s.done, b.amount), pace,
      };
    })
    .filter((r): r is BudgetRow => !!r)
    .sort((a, b) => b.pct - a.pct);
}

/** Média de gasto (feito) da categoria nos N meses anteriores — sugestão para o limite. */
export function averageSpending(state: AppState, categoryId: string, month: MonthKey, n = 3, today: ISODate): Cents {
  let total = 0;
  for (let i = 1; i <= n; i++) total += spendingByRoot(state, addMonthsToKey(month, -i), today).get(categoryId)?.done ?? 0;
  return Math.round(total / n);
}

/** Gasto acumulado dia a dia no mês, só das categorias com orçamento (para o gráfico de ritmo). */
export function cumulativeBudgetedSpending(state: AppState, month: MonthKey): { day: number; total: Cents }[] {
  const ids = new Set(state.budgets.filter((b) => b.month === month).map((b) => b.categoryId));
  const { y, m } = parseMonth(month);
  const days = daysInMonth(y, m);
  const perDay = new Array(days + 1).fill(0);
  for (const t of state.transactions) {
    const v = expenseValue(t);
    if (!v || reportMonth(t) !== month || !(t.status === "paid" || isCardItem(t))) continue;
    // item de cartão de outro mês (compra antes da virada) conta no dia 1
    const d = monthKey(t.date) === month ? parseISO(t.date).d : 1;
    for (const p of categoryParts(t, v)) {
      const root = rootOf(state.categories, p.categoryId);
      if (root && ids.has(root.id)) perDay[d] += p.value;
    }
  }
  let acc = 0;
  return Array.from({ length: days }, (_, i) => ({ day: i + 1, total: (acc += perDay[i + 1]) }));
}
