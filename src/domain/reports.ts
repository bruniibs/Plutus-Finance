import type { AppState, Cents, ISODate, MonthKey } from "./types";
import { addMonthsToKey, daysInMonth, monthKey, parseMonth, toISO } from "./dates";
import { accountEffect, expenseValue, isCardItem, reportMonth } from "./ledger";
import { cardSignedAmount, invoiceForPurchase } from "./invoices";
import { rootOf } from "./budget";
import { monthlyEquivalent, virtualOccurrences } from "./recurrence";
import { formatBRL, sum } from "./money";
import { categoryParts } from "./splits";
import { investmentsValueAt } from "./investments";

/**
 * RELATÓRIOS
 * Todos usam o mesmo regime do resto do app:
 * - itens de cartão contam no mês da fatura; o resto, no mês da data (competência)
 * - transferências e pagamentos de fatura nunca entram como receita/despesa
 * - "realizado" = pago/recebido (cartão conta como gasto feito); "previsto" = ainda pendente
 * O período é um intervalo de meses [from, to].
 */

export interface Period {
  from: MonthKey;
  to: MonthKey;
}

export function monthsOf(p: Period): MonthKey[] {
  const out: MonthKey[] = [];
  for (let m = p.from; m <= p.to && out.length < 240; m = addMonthsToKey(m, 1)) out.push(m);
  return out;
}

/** Período anterior de mesmo tamanho (para comparar). */
export function previousPeriod(p: Period): Period {
  const n = monthsOf(p).length;
  return { from: addMonthsToKey(p.from, -n), to: addMonthsToKey(p.from, -1) };
}

const endOf = (m: MonthKey) => { const { y, m: mm } = parseMonth(m); return toISO(y, mm, daysInMonth(y, mm)); };

export interface Totals {
  income: Cents;
  expense: Cents;
  incomePending: Cents;
  expensePending: Cents;
  net: Cents; // receitas - despesas (realizado + previsto)
  savingsRate: number | null; // net / income
}

export function totalsFor(state: AppState, months: MonthKey[]): Totals {
  const set = new Set(months);
  let income = 0, expense = 0, incomePending = 0, expensePending = 0;
  for (const t of state.transactions) {
    if (!set.has(reportMonth(t))) continue;
    if (t.kind === "income") {
      if (t.status === "paid") income += t.amount; else incomePending += t.amount;
    } else {
      const v = expenseValue(t);
      if (!v) continue;
      if (t.status === "paid" || isCardItem(t)) expense += v; else expensePending += v;
    }
  }
  const inc = income + incomePending, exp = expense + expensePending;
  return { income, expense, incomePending, expensePending, net: inc - exp, savingsRate: inc > 0 ? (inc - exp) / inc : null };
}

export interface MonthPoint { month: MonthKey; income: Cents; expense: Cents; net: Cents }

export function monthlySeries(state: AppState, months: MonthKey[]): MonthPoint[] {
  return months.map((m) => {
    const t = totalsFor(state, [m]);
    const income = t.income + t.incomePending, expense = t.expense + t.expensePending;
    return { month: m, income, expense, net: income - expense };
  });
}

export interface CategoryLine {
  id: string; // "none" = sem categoria
  name: string;
  color: string;
  icon: string;
  value: Cents;
  prev: Cents; // mesmo tamanho de período, imediatamente antes
  delta: number | null; // variação relativa
  share: number; // fatia do total
  subs: { id: string; name: string; value: Cents }[];
}

/** Despesas (ou receitas) por categoria-mãe, com subcategorias e comparação com o período anterior. */
export function byCategory(state: AppState, p: Period, kind: "expense" | "income" = "expense"): CategoryLine[] {
  const collect = (months: MonthKey[]) => {
    const set = new Set(months);
    const roots = new Map<string, number>();
    const subs = new Map<string, Map<string, number>>();
    for (const t of state.transactions) {
      if (!set.has(reportMonth(t))) continue;
      const v = kind === "expense" ? expenseValue(t) : t.kind === "income" ? t.amount : 0;
      if (!v) continue;
      for (const { categoryId, value } of categoryParts(t, v)) {
        const root = rootOf(state.categories, categoryId);
        const rk = root?.id ?? "none";
        roots.set(rk, (roots.get(rk) ?? 0) + value);
        if (categoryId && root && categoryId !== root.id) {
          const m = subs.get(rk) ?? new Map();
          m.set(categoryId, (m.get(categoryId) ?? 0) + value);
          subs.set(rk, m);
        }
      }
    }
    return { roots, subs };
  };
  const cur = collect(monthsOf(p));
  const prev = collect(monthsOf(previousPeriod(p)));
  const total = sum([...cur.roots.values()].filter((v) => v > 0));
  return [...cur.roots.entries()]
    .filter(([, v]) => v > 0)
    .map(([id, value]) => {
      const c = state.categories.find((x) => x.id === id);
      const pv = prev.roots.get(id) ?? 0;
      return {
        id, value, prev: pv, delta: pv > 0 ? (value - pv) / pv : null, share: total ? value / total : 0,
        name: c?.name ?? "Sem categoria", color: c?.color ?? "#9aa0b4", icon: c?.icon ?? "tag",
        subs: [...(cur.subs.get(id) ?? new Map()).entries()].map(([sid, v]) => ({ id: sid, name: state.categories.find((x) => x.id === sid)?.name ?? "?", value: v })).sort((a, b) => b.value - a.value),
      };
    })
    .sort((a, b) => b.value - a.value);
}

export interface SourceLine { id: string; name: string; color: string; kind: "account" | "card"; out: Cents; in: Cents }

/** Quanto saiu de cada conta (despesas pagas) e de cada cartão (compras na fatura) no período. */
export function bySource(state: AppState, months: MonthKey[]): SourceLine[] {
  const set = new Set(months);
  const map = new Map<string, SourceLine>();
  const get = (id: string, kind: "account" | "card") => {
    const k = `${kind}:${id}`;
    if (!map.has(k)) {
      const a = kind === "account" ? state.accounts.find((x) => x.id === id) : undefined;
      const c = kind === "card" ? state.cards.find((x) => x.id === id) : undefined;
      map.set(k, { id, kind, name: a?.name ?? (c ? c.nickname || c.name : "?"), color: a?.color ?? c?.color ?? "#9aa0b4", out: 0, in: 0 });
    }
    return map.get(k)!;
  };
  for (const t of state.transactions) {
    if (!set.has(reportMonth(t))) continue;
    if (isCardItem(t)) { get(t.cardId!, "card").out += cardSignedAmount(t); continue; }
    if (!t.accountId) continue;
    if (t.kind === "expense") get(t.accountId, "account").out += t.amount;
    if (t.kind === "income") get(t.accountId, "account").in += t.amount;
  }
  return [...map.values()].filter((l) => l.out || l.in).sort((a, b) => b.out - a.out);
}

export interface RecurringReport {
  recurringExpense: Cents; // lançamentos gerados por recorrências no período
  share: number; // fatia das despesas totais
  subscriptionsMonthly: Cents; // assinaturas ativas hoje (equivalente mensal)
  items: { id: string; name: string; value: Cents; subscription: boolean }[];
}

export function recurringReport(state: AppState, months: MonthKey[]): RecurringReport {
  const set = new Set(months);
  const per = new Map<string, number>();
  let total = 0;
  for (const t of state.transactions) {
    if (!set.has(reportMonth(t))) continue;
    const v = expenseValue(t);
    if (!v) continue;
    total += v;
    if (t.recurrence) per.set(t.recurrence.id, (per.get(t.recurrence.id) ?? 0) + v);
  }
  const recurringExpense = sum([...per.values()]);
  const items = [...per.entries()].map(([id, value]) => {
    const r = state.recurrences.find((x) => x.id === id);
    return { id, name: r?.name ?? "Recorrência excluída", value, subscription: !!r?.isSubscription };
  }).sort((a, b) => b.value - a.value);
  const subscriptionsMonthly = sum(state.recurrences.filter((r) => r.active && r.kind === "expense" && r.isSubscription).map(monthlyEquivalent));
  return { recurringExpense, share: total ? recurringExpense / total : 0, subscriptionsMonthly, items };
}

export interface InstallmentPurchase {
  groupId: string;
  description: string;
  cardId: string;
  total: Cents;
  count: number;
  paidCount: number; // parcelas em faturas já vencidas
  remaining: Cents; // valor das parcelas futuras (a partir da fatura atual)
  lastInvoice: MonthKey;
}

/** Compras parceladas que ainda têm parcelas a partir do mês atual. */
export function activeInstallments(state: AppState, today: ISODate): InstallmentPurchase[] {
  const cur = monthKey(today);
  const groups = new Map<string, InstallmentPurchase>();
  for (const t of state.transactions) {
    if (!t.installment || !t.cardId || t.kind !== "expense") continue;
    const g = groups.get(t.installment.groupId) ?? {
      groupId: t.installment.groupId, description: t.description, cardId: t.cardId, total: t.installment.purchaseTotal,
      count: t.installment.total, paidCount: 0, remaining: 0, lastInvoice: t.invoice!,
    };
    if (t.invoice! < cur) g.paidCount++; else g.remaining += t.amount;
    if (t.invoice! > g.lastInvoice) g.lastInvoice = t.invoice!;
    groups.set(t.installment.groupId, g);
  }
  return [...groups.values()].filter((g) => g.remaining > 0).sort((a, b) => b.remaining - a.remaining);
}

export interface FuturePoint { month: MonthKey; installments: Cents; recurring: Cents; pending: Cents; total: Cents }

/**
 * Comprometimento futuro, mês a mês (a partir do mês atual):
 * parcelas já lançadas + recorrências (lançadas e ainda virtuais) + outras despesas pendentes.
 */
export function futureCommitment(state: AppState, today: ISODate, months = 12): FuturePoint[] {
  const start = monthKey(today);
  const keys = Array.from({ length: months }, (_, i) => addMonthsToKey(start, i));
  const pts = new Map(keys.map((k) => [k, { month: k, installments: 0, recurring: 0, pending: 0, total: 0 }]));
  for (const t of state.transactions) {
    const v = expenseValue(t);
    if (!v) continue;
    const p = pts.get(reportMonth(t));
    if (!p) continue;
    if (t.installment) p.installments += v;
    else if (t.recurrence) { if (isCardItem(t) || t.status !== "paid") p.recurring += v; }
    else if (!isCardItem(t) && t.status !== "paid") p.pending += v;
    else if (isCardItem(t) && reportMonth(t) > start) p.pending += v; // compra à vista em fatura futura
  }
  for (const v of virtualOccurrences(state, today, endOf(keys[keys.length - 1]))) {
    const r = v.recurrence;
    if (r.kind !== "expense") continue;
    const card = r.cardId ? state.cards.find((c) => c.id === r.cardId) : undefined;
    const p = pts.get(card ? invoiceForPurchase(card, v.date) : monthKey(v.date));
    if (p) p.recurring += r.amount;
  }
  return keys.map((k) => { const p = pts.get(k)!; p.total = p.installments + p.recurring + p.pending; return p; });
}

export interface WorthPoint { month: MonthKey; assets: Cents; investments: Cents; cardDebt: Cents; net: Cents }

/**
 * Patrimônio financeiro no fim de cada mês = saldo de TODAS as contas (inclusive reservas) + investimentos
 * - dívida de cartão (compras feitas até a data menos pagamentos feitos até a data).
 * Observação: o saldo inicial de cada conta é considerado desde sempre.
 */
export function netWorthSeries(state: AppState, months: MonthKey[]): WorthPoint[] {
  return months.map((m) => {
    const end = endOf(m);
    let assets = sum(state.accounts.map((a) => a.initialBalance));
    let debt = 0;
    for (const t of state.transactions) {
      if (t.status === "paid" && !t.cardId) {
        const when = t.paidAt ?? t.date;
        if (when > end) continue;
        for (const id of new Set([t.accountId, t.toAccountId])) if (id) assets += accountEffect(t, id);
      } else if (t.kind === "card_payment") {
        if ((t.paidAt ?? t.date) > end) continue;
        if (t.accountId) assets -= t.amount;
        debt -= t.amount;
      } else if (isCardItem(t)) {
        if (t.date > end) continue;
        debt += cardSignedAmount(t);
      }
    }
    debt = Math.max(0, debt);
    const investments = investmentsValueAt(state.investments, end);
    return { month: m, assets, investments, cardDebt: debt, net: assets + investments - debt };
  });
}

export interface Opportunity { tone: "warn" | "info"; text: string; value?: Cents }

/** Pistas objetivas de onde dá para reduzir. Não julga: aponta o que cresceu ou pesa. */
export function savingOpportunities(state: AppState, p: Period, today: ISODate): Opportunity[] {
  const out: Opportunity[] = [];
  const n = monthsOf(p).length;
  for (const c of byCategory(state, p).filter((c) => c.delta != null && c.delta > 0.15 && c.value - c.prev > 5000 * n).slice(0, 3))
    out.push({ tone: "warn", text: `${c.name} subiu ${Math.round(c.delta! * 100)}% em relação ao período anterior.`, value: c.value - c.prev });
  const rec = recurringReport(state, monthsOf(p));
  if (rec.subscriptionsMonthly > 0) out.push({ tone: "info", text: `Assinaturas ativas custam ${formatBRL(rec.subscriptionsMonthly)} por mês — ${formatBRL(rec.subscriptionsMonthly * 12)} por ano.`, value: rec.subscriptionsMonthly * 12 });
  const inst = activeInstallments(state, today);
  if (inst.length) out.push({ tone: "info", text: `${inst.length} compras parceladas ainda vão consumir parte das próximas faturas.`, value: sum(inst.map((i) => i.remaining)) });
  const top = byCategory(state, p)[0];
  if (top && top.share > 0.3) out.push({ tone: "info", text: `${top.name} concentra ${Math.round(top.share * 100)}% das despesas do período.`, value: top.value });
  return out;
}
