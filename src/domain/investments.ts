// Investimentos: valor atual, quanto foi aplicado, rendimento e distribuição por tipo.
// O Plutus não busca cotações: a pessoa informa o valor de tempos em tempos ("hoje vale X")
// e, entre uma atualização e outra, aplicações e resgates ajustam a estimativa.
import type { Cents, ISODate, Investment, InvestmentEntry, InvestmentKind } from "./types";
import { addDays, diffDays } from "./dates";

export const INVESTMENT_KIND: Record<InvestmentKind, { label: string; short: string; color: string; icon: string }> = {
  renda_fixa: { label: "Renda fixa (CDB, LCI, LCA)", short: "Renda fixa", color: "#2fa98c", icon: "landmark" },
  tesouro: { label: "Tesouro Direto", short: "Tesouro", color: "#4f6bed", icon: "shield" },
  acoes: { label: "Ações", short: "Ações", color: "#e8794a", icon: "trending-up" },
  fiis: { label: "Fundos imobiliários (FIIs)", short: "FIIs", color: "#b35fc9", icon: "home" },
  fundos: { label: "Fundos de investimento", short: "Fundos", color: "#d9a12b", icon: "briefcase" },
  cripto: { label: "Criptomoedas", short: "Cripto", color: "#e5a01a", icon: "coins" },
  previdencia: { label: "Previdência privada", short: "Previdência", color: "#d9557f", icon: "piggy" },
  outro: { label: "Outros", short: "Outros", color: "#7d86a3", icon: "wallet" },
};

/** Movimentos em ordem de data (no mesmo dia, na ordem em que foram registrados). */
export function sortedEntries(inv: Pick<Investment, "entries">): InvestmentEntry[] {
  return inv.entries.map((e, i) => ({ e, i })).sort((a, b) => a.e.date.localeCompare(b.e.date) || a.i - b.i).map((x) => x.e);
}

/** Valor estimado num dia: último valor informado até lá ± aplicações/resgates posteriores. */
export function investmentValueAt(inv: Pick<Investment, "entries">, date: ISODate): Cents {
  let v = 0;
  for (const e of sortedEntries(inv)) {
    if (e.date > date) break;
    v = e.kind === "value" ? e.amount : e.kind === "deposit" ? v + e.amount : v - e.amount;
  }
  return Math.max(0, v);
}

export interface InvestmentStatus {
  value: Cents; // quanto vale hoje (estimado)
  invested: Cents; // aplicado − resgatado
  deposits: Cents;
  withdrawals: Cents;
  gain: Cents; // valor + resgates − aplicações
  gainPct: number | null; // sobre o que está aplicado
  lastValueDate: ISODate | null; // última vez que o valor foi informado
  daysSinceUpdate: number | null;
  firstDate: ISODate | null;
}

export function investmentStatus(inv: Pick<Investment, "entries">, today: ISODate): InvestmentStatus {
  let deposits = 0, withdrawals = 0, lastValueDate: ISODate | null = null;
  const entries = sortedEntries(inv).filter((e) => e.date <= today);
  for (const e of entries) {
    if (e.kind === "deposit") deposits += e.amount;
    else if (e.kind === "withdraw") withdrawals += e.amount;
    else lastValueDate = e.date;
  }
  const value = investmentValueAt(inv, today);
  const invested = deposits - withdrawals;
  const gain = value + withdrawals - deposits;
  return {
    value, invested, deposits, withdrawals, gain,
    gainPct: invested > 0 ? gain / invested : null,
    lastValueDate,
    daysSinceUpdate: lastValueDate ? diffDays(lastValueDate, today) : null,
    firstDate: entries[0]?.date ?? null,
  };
}

/** Série do valor dia a dia (para o gráfico), do primeiro movimento até hoje — no máximo ~2 anos. */
export function investmentSeries(inv: Pick<Investment, "entries">, today: ISODate) {
  const first = sortedEntries(inv)[0]?.date;
  if (!first || first > today) return [];
  const n = Math.min(730, diffDays(first, today));
  const start = addDays(today, -n);
  return Array.from({ length: n + 1 }, (_, k) => {
    const date = addDays(start, k);
    return { date, balance: investmentValueAt(inv, date) };
  });
}

export interface PortfolioSlice { kind: InvestmentKind; label: string; color: string; value: Cents; share: number }

/** Carteira: totais e quanto cada tipo representa (só investimentos não arquivados). */
export function portfolio(list: Investment[], today: ISODate) {
  const active = list.filter((i) => !i.archived);
  const rows = active.map((inv) => ({ inv, st: investmentStatus(inv, today) }));
  const value = rows.reduce((a, r) => a + r.st.value, 0);
  const invested = rows.reduce((a, r) => a + r.st.invested, 0);
  const gain = rows.reduce((a, r) => a + r.st.gain, 0);
  const byKind = new Map<InvestmentKind, number>();
  for (const r of rows) byKind.set(r.inv.kind, (byKind.get(r.inv.kind) ?? 0) + r.st.value);
  const slices: PortfolioSlice[] = [...byKind.entries()]
    .filter(([, v]) => v > 0)
    .map(([kind, v]) => ({ kind, label: INVESTMENT_KIND[kind].short, color: INVESTMENT_KIND[kind].color, value: v, share: value ? v / value : 0 }))
    .sort((a, b) => b.value - a.value);
  const stale = rows.filter((r) => r.st.value > 0 && (r.st.daysSinceUpdate == null || r.st.daysSinceUpdate > 45)).length;
  return { rows, value, invested, gain, gainPct: invested > 0 ? gain / invested : null, slices, stale };
}

/** Soma do valor de todos os investimentos num dia (para o patrimônio). */
export const investmentsValueAt = (list: Investment[] | undefined, date: ISODate) =>
  (list ?? []).reduce((a, inv) => a + investmentValueAt(inv, date), 0);
