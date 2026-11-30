/**
 * Regras das dívidas — funções puras, sem React.
 *
 * Saldo devedor: parte do último ponto conhecido (cadastro ou ajuste "o banco diz que é X"),
 * soma os juros a cada mês completo (se a taxa foi informada) e desconta os pagamentos já pagos.
 * É uma ESTIMATIVA: bancos calculam juros por dia, com IOF, seguros etc. Por isso existe o ajuste.
 */
import type { AppState, Cents, Debt, DebtKind, ISODate, Transaction } from "./types";
import { addMonths, clampDay, parseISO } from "./dates";
import { occurrencesBetween } from "./recurrence";

export const DEBT_KIND_LABEL: Record<DebtKind, string> = {
  emprestimo: "Empréstimo",
  financiamento: "Financiamento",
  cartao: "Cartão (rotativo ou parcelamento de fatura)",
  cheque_especial: "Cheque especial",
  pessoa: "Dívida com alguém",
  acordo: "Acordo / renegociação",
  outra: "Outra",
};

/** Data efetiva de um pagamento (quando o dinheiro saiu). */
const payDate = (t: Transaction) => t.paidAt ?? t.date;

/** Lançamentos ligados à dívida: marcados com debtId ou gerados pela recorrência da parcela. */
export function debtTransactions(s: Pick<AppState, "transactions">, d: Pick<Debt, "id" | "recurrenceId">): Transaction[] {
  return s.transactions.filter((t) => t.debtId === d.id || (!!d.recurrenceId && t.recurrence?.id === d.recurrenceId));
}

/** Pagamentos já feitos (pagos), em ordem de data. */
export function debtPayments(s: Pick<AppState, "transactions">, d: Pick<Debt, "id" | "recurrenceId">): Transaction[] {
  return debtTransactions(s, d)
    .filter((t) => t.status === "paid" && t.kind === "expense")
    .sort((a, b) => payDate(a).localeCompare(payDate(b)));
}

export interface DebtStatus {
  balance: Cents; // saldo devedor estimado (nunca negativo)
  anchorDate: ISODate; // data do último valor conhecido (cadastro ou ajuste)
  interestSinceAnchor: Cents; // juros estimados desde então
  paidTotal: Cents; // tudo o que já foi pago (desde sempre)
  paidSinceAnchor: Cents;
  overpaid: Cents; // pago além do saldo (se houver)
  progress: number; // 0..1 em relação ao valor de referência
  done: boolean;
}

export function debtStatus(s: Pick<AppState, "transactions">, d: Debt, asOf: ISODate): DebtStatus {
  const adj = d.adjustments.filter((a) => a.date <= asOf).sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  const anchorDate = adj?.date ?? d.balanceDate;
  let bal = adj?.balance ?? d.balance;
  const rate = (d.monthlyRate ?? 0) / 100;
  const payments = debtPayments(s, d);
  // o saldo informado vale para o início do dia: pagamentos desse mesmo dia ainda abatem
  const after = payments.filter((t) => payDate(t) >= anchorDate && payDate(t) <= asOf);

  let interest = 0;
  let k = 1;
  let nextAccrual = addMonths(anchorDate, 1);
  const accrueUntil = (date: ISODate) => {
    while (nextAccrual <= date) {
      if (rate > 0 && bal > 0) {
        const j = Math.round(bal * rate);
        bal += j;
        interest += j;
      }
      k++;
      nextAccrual = addMonths(anchorDate, k);
    }
  };
  for (const t of after) {
    accrueUntil(payDate(t));
    bal -= t.amount;
  }
  accrueUntil(asOf);

  const paidTotal = payments.filter((t) => payDate(t) <= asOf).reduce((a, t) => a + t.amount, 0);
  const balance = Math.max(0, bal);
  const reference = Math.max(d.originalAmount ?? 0, d.balance, 1);
  return {
    balance,
    anchorDate,
    interestSinceAnchor: interest,
    paidTotal,
    paidSinceAnchor: after.reduce((a, t) => a + t.amount, 0),
    overpaid: Math.max(0, -bal),
    progress: Math.min(1, Math.max(0, 1 - balance / reference)),
    done: balance <= 0,
  };
}

/** Juros de um mês sobre o saldo atual (estimativa). */
export const monthlyInterest = (balance: Cents, ratePct: number | null) => Math.round(balance * ((ratePct ?? 0) / 100));

/** Próximo vencimento da parcela a partir de `from` (inclusive). */
export function nextDueDate(dueDay: number, from: ISODate): ISODate {
  const { y, m } = parseISO(from);
  const here = clampDay(y, m, dueDay);
  if (here >= from) return here;
  const n = parseISO(addMonths(here, 1));
  return clampDay(n.y, n.m, dueDay);
}

export interface PayoffProjection {
  months: number | null; // null = nunca termina (parcela não cobre os juros) ou sem parcela
  payoffDate: ISODate | null;
  totalInterest: Cents;
  totalPaid: Cents;
  neverEnds: boolean;
  schedule: { date: ISODate; balance: Cents }[]; // saldo depois de cada parcela
}

const MAX_MONTHS = 600;

/**
 * Quanto tempo leva para quitar pagando `payment` por mês (juros compostos mensais).
 * Primeira parcela em `firstDue`; cada mês: saldo += juros; paga min(parcela, saldo).
 */
export function projectPayoff(balance: Cents, ratePct: number | null, payment: Cents | null, firstDue: ISODate): PayoffProjection {
  const rate = (ratePct ?? 0) / 100;
  const schedule: PayoffProjection["schedule"] = [];
  if (balance <= 0) return { months: 0, payoffDate: null, totalInterest: 0, totalPaid: 0, neverEnds: false, schedule };
  if (!payment || payment <= 0) return { months: null, payoffDate: null, totalInterest: 0, totalPaid: 0, neverEnds: false, schedule };
  if (rate > 0 && payment <= Math.round(balance * rate)) return { months: null, payoffDate: null, totalInterest: 0, totalPaid: 0, neverEnds: true, schedule };
  let bal = balance, interest = 0, paid = 0;
  for (let i = 0; i < MAX_MONTHS; i++) {
    const j = Math.round(bal * rate);
    bal += j;
    interest += j;
    const pay = Math.min(payment, bal);
    bal -= pay;
    paid += pay;
    const date = addMonths(firstDue, i);
    schedule.push({ date, balance: bal });
    if (bal <= 0) return { months: i + 1, payoffDate: date, totalInterest: interest, totalPaid: paid, neverEnds: false, schedule };
  }
  return { months: null, payoffDate: null, totalInterest: interest, totalPaid: paid, neverEnds: true, schedule };
}

// ---------------------------------------------------------------- plano para quitar várias dívidas

export type PayoffStrategy = "avalanche" | "snowball";

export const STRATEGY_LABEL: Record<PayoffStrategy, string> = {
  avalanche: "Avalanche — juros mais altos primeiro",
  snowball: "Bola de neve — menor dívida primeiro",
};

export interface PlanDebt {
  id: string;
  balance: Cents;
  ratePct: number | null;
  minPayment: Cents; // parcela mínima (0 se não houver)
}

export interface PlanResult {
  feasible: boolean; // false = não quita em 50 anos (pagamentos não cobrem os juros)
  months: number;
  totalInterest: Cents;
  totalPaid: Cents;
  payoffMonth: Record<string, number>; // em quantos meses cada dívida termina
  order: string[]; // ordem em que o dinheiro extra é direcionado
}

/** Ordem de prioridade do dinheiro extra. */
export function strategyOrder(debts: PlanDebt[], strategy: PayoffStrategy): string[] {
  return [...debts]
    .sort((a, b) =>
      strategy === "avalanche"
        ? (b.ratePct ?? 0) - (a.ratePct ?? 0) || a.balance - b.balance
        : a.balance - b.balance || (b.ratePct ?? 0) - (a.ratePct ?? 0))
    .map((d) => d.id);
}

/**
 * Simula mês a mês: juros em todas, paga a parcela mínima de cada uma e o que sobrar do orçamento
 * (soma das parcelas + extra) vai para a dívida prioritária. Quando uma termina, a parcela dela
 * passa a reforçar a próxima (efeito "bola de neve") — o total pago por mês fica constante.
 */
export function simulatePlan(debts: PlanDebt[], extra: Cents, strategy: PayoffStrategy): PlanResult {
  const order = strategyOrder(debts, strategy);
  const bal: Record<string, number> = Object.fromEntries(debts.map((d) => [d.id, d.balance]));
  const rate: Record<string, number> = Object.fromEntries(debts.map((d) => [d.id, (d.ratePct ?? 0) / 100]));
  const min: Record<string, number> = Object.fromEntries(debts.map((d) => [d.id, d.minPayment]));
  const budget = debts.reduce((a, d) => a + d.minPayment, 0) + Math.max(0, extra);
  const payoffMonth: Record<string, number> = {};
  let interest = 0, paid = 0;
  for (const d of debts) if (d.balance <= 0) payoffMonth[d.id] = 0;

  for (let month = 1; month <= MAX_MONTHS; month++) {
    const open = order.filter((id) => bal[id] > 0);
    if (!open.length) return { feasible: true, months: month - 1, totalInterest: interest, totalPaid: paid, payoffMonth, order };
    for (const id of open) {
      const j = Math.round(bal[id] * rate[id]);
      bal[id] += j;
      interest += j;
    }
    let left = budget;
    for (const id of open) {
      const pay = Math.min(min[id], bal[id], left);
      bal[id] -= pay;
      left -= pay;
      paid += pay;
    }
    for (const id of open) {
      if (left <= 0) break;
      const pay = Math.min(bal[id], left);
      bal[id] -= pay;
      left -= pay;
      paid += pay;
    }
    for (const id of open) if (bal[id] <= 0 && payoffMonth[id] === undefined) payoffMonth[id] = month;
  }
  return { feasible: false, months: MAX_MONTHS, totalInterest: interest, totalPaid: paid, payoffMonth, order };
}

/**
 * Próxima parcela a pagar: a mais antiga ainda não paga (pode estar atrasada) ou,
 * se não houver, a próxima data da recorrência que ainda não foi paga.
 */
export function nextInstallment(s: Pick<AppState, "transactions" | "recurrences">, d: Debt, today: ISODate): { date: ISODate; amount: Cents; overdue: boolean } | null {
  const rec = d.recurrenceId ? s.recurrences.find((r) => r.id === d.recurrenceId) : undefined;
  if (!rec || !rec.active) return null;
  const mine = s.transactions.filter((t) => t.recurrence?.id === rec.id);
  const pending = mine.filter((t) => t.status !== "paid").sort((a, b) => a.date.localeCompare(b.date))[0];
  if (pending) return { date: pending.date, amount: pending.amount, overdue: pending.date < today };
  const paid = new Set(mine.filter((t) => t.status === "paid").map((t) => t.recurrence!.date));
  const date = occurrencesBetween(rec, today, addMonths(today, 13)).find((x) => !rec.skipped.includes(x) && !paid.has(x));
  return date ? { date, amount: rec.amount, overdue: false } : null;
}
