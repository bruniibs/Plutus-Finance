import type { Account, AppState, Category, Cents, EffectiveStatus, ISODate, MonthKey, Transaction } from "./types";
import { addMonthsToKey, monthKey } from "./dates";
import { cardSignedAmount } from "./invoices";
import { sum } from "./money";
import { categoryParts } from "./splits";

/**
 * REGRAS DE SALDO
 * 1. Só o que está "pago" mexe no saldo atual da conta.
 * 2. Receita (+) e despesa (-) afetam a conta indicada. Compras no cartão NÃO afetam conta.
 * 3. Transferência: - na origem, + no destino. Não é receita nem despesa.
 * 4. Pagamento de fatura: - na conta pagadora. Não é despesa (a despesa são as compras).
 */

export function effectiveStatus(t: Transaction, today: ISODate): EffectiveStatus {
  if (t.status === "paid") return "paid";
  const due = t.dueDate ?? t.date;
  return due < today ? "overdue" : t.status;
}

export const isCardItem = (t: Transaction) => !!t.cardId && (t.kind === "expense" || t.kind === "refund");

/** Efeito de um lançamento sobre o saldo de uma conta (em centavos, com sinal). */
export function accountEffect(t: Transaction, accountId: string): Cents {
  if (t.status !== "paid") return 0;
  switch (t.kind) {
    case "income":
      return t.accountId === accountId ? t.amount : 0;
    case "expense":
      return !t.cardId && t.accountId === accountId ? -t.amount : 0;
    case "transfer":
      return (t.toAccountId === accountId ? t.amount : 0) - (t.accountId === accountId ? t.amount : 0);
    case "card_payment":
      return t.accountId === accountId ? -t.amount : 0;
    case "refund":
      return 0; // estorno de cartão volta para a fatura, não para a conta
  }
}

export function accountBalance(account: Account, txs: Transaction[]): Cents {
  let b = account.initialBalance;
  for (const t of txs) b += accountEffect(t, account.id);
  return b;
}

export function balancesById(state: AppState): Record<string, Cents> {
  const out: Record<string, Cents> = {};
  for (const a of state.accounts) out[a.id] = a.initialBalance;
  for (const t of state.transactions) {
    // uma transferência toca duas contas; accountEffect devolve só a parte de cada uma
    for (const id of new Set([t.accountId, t.toAccountId])) {
      if (id && id in out) out[id] += accountEffect(t, id);
    }
  }
  return out;
}

export function availableTotal(state: AppState): Cents {
  const b = balancesById(state);
  return sum(state.accounts.filter((a) => a.includeInTotal && !a.archived).map((a) => b[a.id] ?? 0));
}

/**
 * Mês de referência para relatórios e orçamento:
 * - itens de cartão contam no mês da FATURA (é quando o dinheiro sai de verdade)
 * - o resto conta no mês da data do lançamento (competência)
 */
export function reportMonth(t: Transaction): MonthKey {
  return isCardItem(t) && t.invoice ? t.invoice : monthKey(t.date);
}

/** Valor de despesa com sinal para relatórios (estorno reduz o gasto). Transferências e pagamentos de fatura = 0. */
export function expenseValue(t: Transaction): Cents {
  if (t.adjustment && !t.categoryId) return 0; // ajuste de fatura só acerta o valor, não é gasto
  if (t.kind === "expense") return t.amount;
  if (t.kind === "refund") return -t.amount;
  return 0;
}

export interface MonthTotals {
  incomeDone: Cents; // recebido
  incomeExpected: Cents; // ainda a receber
  expenseDone: Cents; // pago (ou lançado no cartão)
  expenseExpected: Cents; // ainda a pagar
}

export function monthTotals(txs: Transaction[], month: MonthKey): MonthTotals {
  const r: MonthTotals = { incomeDone: 0, incomeExpected: 0, expenseDone: 0, expenseExpected: 0 };
  for (const t of txs) {
    if (reportMonth(t) !== month) continue;
    if (t.kind === "income") {
      if (t.status === "paid") r.incomeDone += t.amount;
      else r.incomeExpected += t.amount;
    } else if (t.kind === "expense" || t.kind === "refund") {
      // compra no cartão já é um gasto feito (o pagamento é da fatura)
      if (t.status === "paid" || isCardItem(t)) r.expenseDone += expenseValue(t);
      else r.expenseExpected += expenseValue(t);
    }
  }
  return r;
}

export interface CategorySlice {
  categoryId: string | null;
  name: string;
  color: string;
  icon: string;
  value: Cents;
}

/** Gastos do mês agrupados pela categoria-mãe. */
export function expensesByCategory(txs: Transaction[], categories: Category[], month: MonthKey): CategorySlice[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const root = (id: string | null) => {
    let c = id ? byId.get(id) : undefined;
    while (c?.parentId && byId.get(c.parentId)) c = byId.get(c.parentId);
    return c;
  };
  const acc = new Map<string, CategorySlice>();
  for (const t of txs) {
    const v = expenseValue(t);
    if (!v || reportMonth(t) !== month) continue;
    for (const p of categoryParts(t, v)) {
      const c = root(p.categoryId);
      const key = c?.id ?? "none";
      const slice = acc.get(key) ?? { categoryId: c?.id ?? null, name: c?.name ?? "Sem categoria", color: c?.color ?? "#9aa0b4", icon: c?.icon ?? "tag", value: 0 };
      slice.value += p.value;
      acc.set(key, slice);
    }
  }
  return [...acc.values()].filter((s) => s.value > 0).sort((a, b) => b.value - a.value);
}

export function monthlyEvolution(txs: Transaction[], lastMonth: MonthKey, count: number) {
  return Array.from({ length: count }, (_, i) => {
    const m = addMonthsToKey(lastMonth, i - count + 1);
    const t = monthTotals(txs, m);
    return { month: m, income: t.incomeDone + t.incomeExpected, expense: t.expenseDone + t.expenseExpected };
  });
}

export { cardSignedAmount };
