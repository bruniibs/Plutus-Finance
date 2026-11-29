import type { AppState, ISODate } from "./types";
import { addMonthsToKey, endOfMonth, formatDate, formatMonth, monthKey, parseISO } from "./dates";
import { expensesByCategory, monthTotals, expenseValue } from "./ledger";
import { formatBRL, sum } from "./money";
import { projectCashflow } from "./cashflow";
import { budgetRows } from "./budget";

export interface Insight {
  tone: "good" | "warn" | "info";
  text: string;
}

/** Observações simples e verificáveis sobre os dados. Nada de adivinhação. */
export function buildInsights(state: AppState, today: ISODate): Insight[] {
  const out: Insight[] = [];
  const cur = monthKey(today);
  const prev = addMonthsToKey(cur, -1);
  const next = addMonthsToKey(cur, 1);
  const txs = state.transactions;

  // 1. categoria que mais cresceu vs mês anterior
  const nowCats = expensesByCategory(txs, state.categories, cur);
  const prevCats = new Map(expensesByCategory(txs, state.categories, prev).map((c) => [c.categoryId, c.value]));
  let best: { name: string; diff: number; pct: number } | null = null;
  for (const c of nowCats) {
    const p = prevCats.get(c.categoryId) ?? 0;
    const diff = c.value - p;
    if (p > 0 && diff > 5000 && diff / p > 0.2 && (!best || diff > best.diff)) best = { name: c.name, diff, pct: diff / p };
  }
  if (best) out.push({ tone: "warn", text: `${best.name} está ${Math.round(best.pct * 100)}% acima de ${formatMonth(prev, false)} (+${formatBRL(best.diff)}).` });

  // 1b. orçamentos em alerta (o mais crítico)
  const rows = budgetRows(state, cur, today).filter((r) => r.status !== "ok");
  if (rows.length) {
    const r = rows[0];
    out.unshift({ tone: "warn", text: r.status === "over"
      ? `Orçamento de ${r.category.name} ultrapassado em ${formatBRL(-r.remaining)}.`
      : `Você já usou ${Math.round(r.pct * 100)}% do orçamento de ${r.category.name}.` });
  }

  // 2. parcelas do próximo mês vs este
  const inst = (m: string) => sum(txs.filter((t) => t.installment && t.invoice === m).map((t) => t.amount));
  const iNow = inst(cur), iNext = inst(next);
  if (iNext > iNow && iNext - iNow > 2000) out.push({ tone: "info", text: `${formatMonth(next)} tem ${formatBRL(iNext)} em parcelas — ${formatBRL(iNext - iNow)} a mais que este mês.` });
  else if (iNow > 0 && iNext < iNow) out.push({ tone: "good", text: `Suas parcelas diminuem ${formatBRL(iNow - iNext)} no mês que vem.` });

  // 3. mês fechado: economizou mais ou menos que o anterior?
  const tPrev = monthTotals(txs, prev), tPrev2 = monthTotals(txs, addMonthsToKey(prev, -1));
  const savedPrev = tPrev.incomeDone - tPrev.expenseDone, savedPrev2 = tPrev2.incomeDone - tPrev2.expenseDone;
  if (tPrev.incomeDone > 0 && savedPrev > savedPrev2 && savedPrev > 0)
    out.push({ tone: "good", text: `Em ${formatMonth(prev, false)} sobraram ${formatBRL(savedPrev)}, mais que no mês anterior.` });

  // 4. ponto mais apertado do fluxo
  const flow = projectCashflow(state, today, endOfMonth(addMonthsToKey(cur, 1) + "-01"));
  if (flow.lowest.balance < 0) out.push({ tone: "warn", text: `Seu saldo fica negativo em ${formatDate(flow.lowest.date)} (${formatBRL(flow.lowest.balance)}) se nada mudar.` });

  // 5. despesas concentradas numa semana (do mês atual, a pagar)
  const weeks = new Map<number, number>();
  for (const t of txs) {
    if (t.kind !== "expense" || t.cardId || t.status === "paid") continue;
    const d = t.dueDate ?? t.date;
    if (monthKey(d) !== cur || d < today) continue;
    const w = Math.floor((parseISO(d).d - 1) / 7);
    weeks.set(w, (weeks.get(w) ?? 0) + expenseValue(t));
  }
  const totalPending = sum([...weeks.values()]);
  for (const [w, v] of weeks) if (totalPending > 30000 && v / totalPending > 0.6) {
    out.push({ tone: "info", text: `${Math.round((v / totalPending) * 100)}% das contas a pagar do mês vencem entre os dias ${w * 7 + 1} e ${w * 7 + 7}.` });
    break;
  }
  return out.slice(0, 4);
}
