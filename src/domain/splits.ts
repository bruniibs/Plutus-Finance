// Lançamento dividido em categorias (ex.: compra no mercado com besteira e higiene junto).
// O lançamento continua sendo UM só (uma linha no extrato, um valor na conta/fatura);
// `splits` só diz como esse valor se reparte entre categorias nos relatórios e orçamentos.
import type { Cents, Split, Transaction } from "./types";

export type { Split };

export const isSplit = (t: Pick<Transaction, "splits">): boolean => !!t.splits && t.splits.length > 1;

/**
 * Reparte `total` em inteiros proporcionais aos pesos, com soma exata.
 * Os centavos que sobram vão para as maiores frações (e, no empate, para as primeiras).
 */
export function allocate(total: Cents, weights: number[]): Cents[] {
  const W = weights.reduce((a, b) => a + b, 0);
  if (!weights.length) return [];
  if (W <= 0) return weights.map((_, i) => (i === 0 ? total : 0));
  const abs = Math.abs(total);
  const raw = weights.map((w) => (abs * w) / W);
  const out = raw.map(Math.floor);
  let rest = abs - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; rest > 0; k = (k + 1) % order.length, rest--) out[order[k][1]]++;
  return total < 0 ? out.map((v) => -v) : out;
}

/**
 * Como um valor do lançamento (ex.: o que ele pesa nas despesas, que é negativo num estorno)
 * se distribui entre as categorias. Sem divisão: tudo na categoria do lançamento.
 */
export function categoryParts(t: Pick<Transaction, "categoryId" | "splits">, value: Cents): { categoryId: string | null; value: Cents }[] {
  if (!isSplit(t)) return [{ categoryId: t.categoryId, value }];
  const vs = allocate(value, t.splits!.map((p) => p.amount));
  return t.splits!.map((p, i) => ({ categoryId: p.categoryId, value: vs[i] }));
}

/** Mesma divisão, ajustada para outro total (ex.: cada parcela de uma compra parcelada). */
export function scaleSplits(splits: Split[], total: Cents): Split[] | null {
  const vs = allocate(total, splits.map((p) => p.amount));
  const out = splits.map((p, i) => ({ categoryId: p.categoryId, amount: vs[i] })).filter((p) => p.amount !== 0);
  return out.length > 1 ? out : null; // valor pequeno demais para dividir
}

/** Todas as categorias usadas pelo lançamento. */
export const txCategoryIds = (t: Pick<Transaction, "categoryId" | "splits">): (string | null)[] =>
  isSplit(t) ? t.splits!.map((p) => p.categoryId) : [t.categoryId];

/**
 * Valida e normaliza a divisão vinda do formulário: junta partes da mesma categoria, descarta
 * partes zeradas e devolve null quando sobra uma categoria só (aí não é divisão).
 * A categoria "principal" do lançamento passa a ser a da maior parte.
 */
export function normalizeSplits(splits: Split[] | null | undefined, total: Cents): { splits: Split[] | null; categoryId: string | null } | null {
  if (!splits || splits.length === 0) return null;
  const merged = new Map<string, Split>();
  for (const p of splits) {
    if (!Number.isInteger(p.amount) || p.amount < 0) throw new Error("Os valores da divisão precisam ser positivos.");
    if (p.amount === 0) continue;
    const k = p.categoryId ?? "";
    const cur = merged.get(k);
    if (cur) cur.amount += p.amount;
    else merged.set(k, { categoryId: p.categoryId, amount: p.amount });
  }
  const parts = [...merged.values()];
  const sum = parts.reduce((a, p) => a + p.amount, 0);
  if (sum !== total) throw new Error("A soma das categorias precisa dar o valor total do lançamento.");
  const main = parts.reduce((a, p) => (p.amount > a.amount ? p : a), parts[0]);
  return { splits: parts.length > 1 ? parts : null, categoryId: main?.categoryId ?? null };
}
