// Planejamento do mês: quanto deve entrar, o que já está comprometido (contas fixas, parcelas,
// outras contas a pagar), quanto guardar e quanto dá para gastar no dia a dia — e uma sugestão
// de orçamento por categoria a partir da média dos últimos meses.
import type { AppState, Cents, ISODate, MonthKey } from "./types";
import { addMonthsToKey, daysInMonth, monthKey, parseMonth, toISO } from "./dates";
import { expenseValue, isCardItem, reportMonth } from "./ledger";
import { invoiceForPurchase } from "./invoices";
import { virtualOccurrences } from "./recurrence";
import { averageSpending, spendingByRoot } from "./budget";
import { goalProgress } from "./goals";

export interface PlanItem { label: string; amount: Cents; date: ISODate; done: boolean }
export interface BudgetSuggestion {
  categoryId: string; name: string; icon: string; color: string;
  average: Cents; // média dos 3 meses anteriores
  last: Cents; // mês anterior
  current: Cents | null; // orçamento já definido para o mês
  suggested: Cents; // média arredondada para cima (R$ 10)
}
export interface MonthPlanData {
  month: MonthKey;
  income: { total: Cents; received: Cents; items: PlanItem[] };
  committed: { fixed: PlanItem[]; installments: PlanItem[]; pending: PlanItem[]; total: Cents };
  savingsHint: Cents; // soma do que as metas pedem por mês
  saved: Cents; // já guardado no mês (transferências para reservas/investimentos)
  suggestions: BudgetSuggestion[];
}

const sumOf = (xs: PlanItem[]) => xs.reduce((a, x) => a + x.amount, 0);
const roundUp10 = (c: Cents) => (c <= 0 ? 0 : Math.ceil(c / 1000) * 1000);

export function planMonth(s: AppState, month: MonthKey, today: ISODate): MonthPlanData {
  const { y, m } = parseMonth(month);
  const start = toISO(y, m, 1), end = toISO(y, m, daysInMonth(y, m));
  const incomeItems: PlanItem[] = [];
  const fixed: PlanItem[] = [], installments: PlanItem[] = [], pending: PlanItem[] = [];

  for (const t of s.transactions) {
    if (reportMonth(t) !== month) continue;
    if (t.kind === "income") {
      incomeItems.push({ label: t.description, amount: t.amount, date: t.dueDate ?? t.date, done: t.status === "paid" });
      continue;
    }
    const v = expenseValue(t);
    if (v <= 0) continue;
    const item = { label: t.description, amount: v, date: t.dueDate ?? t.date, done: t.status === "paid" || isCardItem(t) };
    if (t.recurrence) fixed.push(item);
    else if (t.installment) installments.push({ ...item, label: `${t.description} (${t.installment.number}/${t.installment.total})` });
    else if (!isCardItem(t) && t.status !== "paid") pending.push(item);
    // gasto avulso já feito: não é "comprometido", é o dia a dia (entra nos orçamentos)
  }
  // recorrências que ainda não viraram lançamento (no cartão, vale o mês da fatura)
  const from = addMonthsToKey(month, -1) + "-01";
  for (const v of virtualOccurrences(s, from > today ? from : today, end)) {
    const r = v.recurrence;
    const card = r.cardId ? s.cards.find((c) => c.id === r.cardId) : undefined;
    const ref = card ? invoiceForPurchase(card, v.date) : monthKey(v.date);
    if (ref !== month) continue;
    const item = { label: r.name, amount: r.amount, date: v.date, done: false };
    if (r.kind === "income") incomeItems.push(item);
    else fixed.push(item);
  }

  // guardado no mês: das contas do dia a dia para reservas ou investimentos
  const daily = new Set(s.accounts.filter((a) => a.includeInTotal).map((a) => a.id));
  let saved = 0;
  for (const t of s.transactions) {
    if (t.kind !== "transfer" || t.status !== "paid" || (t.paidAt ?? t.date) < start || (t.paidAt ?? t.date) > end) continue;
    if (t.accountId && daily.has(t.accountId) && (t.investmentId || (t.toAccountId && !daily.has(t.toAccountId)))) saved += t.amount;
    if (t.toAccountId && daily.has(t.toAccountId) && t.accountId && !daily.has(t.accountId)) saved -= t.amount; // resgatou
  }

  const savingsHint = s.goals.filter((g) => !g.archived).reduce((a, g) => a + (goalProgress(g, today).monthlyNeeded ?? 0), 0);

  const budgets = new Map(s.budgets.filter((b) => b.month === month).map((b) => [b.categoryId, b.amount]));
  const lastSpend = spendingByRoot(s, addMonthsToKey(month, -1), today);
  const suggestions: BudgetSuggestion[] = s.categories
    .filter((c) => c.kind === "expense" && !c.parentId)
    .map((c) => {
      const average = averageSpending(s, c.id, month, 3, today);
      return { categoryId: c.id, name: c.name, icon: c.icon, color: c.color, average, last: lastSpend.get(c.id)?.done ?? 0, current: budgets.get(c.id) ?? null, suggested: roundUp10(average) };
    })
    .filter((x) => x.average > 0 || x.current != null)
    .sort((a, b) => (b.current ?? b.suggested) - (a.current ?? a.suggested));

  const byDate = (a: PlanItem, b: PlanItem) => a.date.localeCompare(b.date);
  [incomeItems, fixed, installments, pending].forEach((l) => l.sort(byDate));
  return {
    month,
    income: { total: sumOf(incomeItems), received: sumOf(incomeItems.filter((i) => i.done)), items: incomeItems },
    committed: { fixed, installments, pending, total: sumOf(fixed) + sumOf(installments) + sumOf(pending) },
    savingsHint, saved, suggestions,
  };
}
