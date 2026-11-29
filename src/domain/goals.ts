import type { Cents, Goal, ISODate } from "./types";
import { addDays, addMonths, diffDays } from "./dates";

/**
 * REGRAS DE METAS
 * - Guardado = inicial + aportes - retiradas (nunca negativo: retirada maior que o guardado é bloqueada).
 * - Ritmo médio = aportes líquidos dos últimos 90 dias ÷ 3 (por mês).
 * - Previsão = hoje + (falta ÷ ritmo médio) meses. Sem ritmo positivo, não há previsão.
 * - Situação:
 *     concluída · sem prazo · prazo vencido · no ritmo (previsão até o prazo) · começando (1º mês) · atrasada
 * - "Por mês até o prazo" = falta ÷ meses restantes (arredondado para cima ao centavo).
 */

export type GoalPace = "done" | "on_track" | "behind" | "starting" | "no_date" | "overdue";

export const GOAL_PACE_LABEL: Record<GoalPace, string> = {
  done: "Concluída",
  on_track: "No ritmo",
  behind: "Atrasada",
  starting: "Começando",
  no_date: "Sem prazo",
  overdue: "Prazo vencido",
};

export function goalSaved(g: Goal): Cents {
  return g.initial + g.entries.reduce((a, e) => a + (e.kind === "deposit" ? e.amount : -e.amount), 0);
}

/** Meses (fracionados) entre duas datas. */
export function monthsBetween(a: ISODate, b: ISODate): number {
  return diffDays(a, b) / (365.25 / 12);
}

export interface GoalProgress {
  saved: Cents;
  remaining: Cents;
  pct: number;
  done: boolean;
  monthsLeft: number | null;
  monthlyNeeded: Cents | null; // quanto guardar por mês para chegar no prazo
  avgMonthly: Cents; // ritmo dos últimos 90 dias
  eta: ISODate | null; // previsão de conclusão no ritmo atual
  pace: GoalPace;
}

export function goalProgress(g: Goal, today: ISODate): GoalProgress {
  const saved = goalSaved(g);
  const remaining = Math.max(0, g.target - saved);
  const pct = g.target > 0 ? Math.min(1, saved / g.target) : 0;
  const done = saved >= g.target;
  const since = addDays(today, -90);
  const net90 = g.entries.filter((e) => e.date > since && e.date <= today).reduce((a, e) => a + (e.kind === "deposit" ? e.amount : -e.amount), 0);
  const avgMonthly = Math.round(net90 / 3);
  const eta = !done && avgMonthly > 0 ? addMonths(today, Math.ceil(remaining / avgMonthly)) : done ? today : null;
  const monthsLeft = g.targetDate ? monthsBetween(today, g.targetDate) : null;
  const monthlyNeeded = monthsLeft != null && monthsLeft > 0 && !done ? Math.ceil(remaining / Math.max(1, monthsLeft)) : null;
  let pace: GoalPace;
  if (done) pace = "done";
  else if (!g.targetDate) pace = "no_date";
  else if (g.targetDate < today) pace = "overdue";
  else if (eta && eta <= g.targetDate) pace = "on_track";
  // meta recém-criada ainda não tem ritmo para julgar: não chamamos de "atrasada" no primeiro mês
  else pace = diffDays(g.createdAt, today) < 30 ? "starting" : "behind";
  return { saved, remaining, pct, done, monthsLeft, monthlyNeeded, avgMonthly, eta, pace };
}

/** Saldo guardado ao longo do tempo (para o gráfico de evolução da meta). */
export function goalTimeline(g: Goal): { date: ISODate; balance: Cents }[] {
  const pts = [{ date: g.createdAt, balance: g.initial }];
  let b = g.initial;
  for (const e of [...g.entries].sort((x, y) => x.date.localeCompare(y.date))) {
    b += e.kind === "deposit" ? e.amount : -e.amount;
    pts.push({ date: e.date, balance: b });
  }
  return pts;
}
