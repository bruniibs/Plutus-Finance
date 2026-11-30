import type { Cents } from "./types";

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const brlCompact = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", notation: "compact", maximumFractionDigits: 1 });

/** 123456 -> "R$ 1.234,56" */
export function formatBRL(cents: Cents): string {
  return brl.format(cents / 100).replace(/ /g, " ");
}

export function formatBRLCompact(cents: Cents): string {
  if (Math.abs(cents) < 100000) return formatBRL(Math.round(cents / 100) * 100).replace(",00", "");
  return brlCompact.format(cents / 100).replace(/ /g, " ");
}

/**
 * Converte o que o usuário digitou em centavos.
 * Aceita "1.234,56", "1234,56", "1234.56", "R$ 50", "50".
 * Retorna null se não for um número válido.
 */
export function parseBRL(input: string): Cents | null {
  let s = input.replace(/[R$\s]/g, "").trim();
  if (!s) return null;
  const neg = s.startsWith("-");
  s = s.replace(/^-/, "");
  if (s.includes(",")) {
    s = s.replace(/\./g, "").replace(",", ".");
  } else if ((s.match(/\./g) || []).length > 1 || /\.\d{3}$/.test(s)) {
    s = s.replace(/\./g, ""); // "1.234" = mil duzentos e trinta e quatro
  }
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return null;
  const [int, frac = ""] = s.split(".");
  const cents = Number(int) * 100 + Number((frac + "00").slice(0, 2));
  return neg ? -cents : cents;
}

/** 1050 -> "10,50" (para preencher campos de edição) */
export function centsToInput(cents: Cents): string {
  return (cents / 100).toFixed(2).replace(".", ",");
}

/** Máximo que o campo de valor aceita: R$ 999.999.999,99 (11 dígitos). */
const MAX_DIGITS = 11;

/** Valor para mostrar no campo enquanto se digita: "1.234,56" (com "-" na frente se negativo). */
export function formatMoneyInput(cents: Cents): string {
  const abs = Math.abs(cents);
  const int = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${cents < 0 ? "-" : ""}${int},${String(abs % 100).padStart(2, "0")}`;
}

/**
 * Campo de valor "estilo caixa registradora": só os dígitos importam e eles entram pela direita.
 * "5" → 0,05 · "50" → 0,50 · "500" → 5,00. Um "-" em qualquer lugar deixa negativo (se permitido).
 * Sem dígitos (ou só zeros) → null, para o campo mostrar vazio.
 */
export function digitsToCents(input: string, allowNegative = false): Cents | null {
  const digits = input.replace(/\D/g, "").replace(/^0+/, "").slice(0, MAX_DIGITS);
  if (!digits) return null;
  const cents = Number(digits);
  return allowNegative && input.includes("-") ? -cents : cents;
}

/**
 * Divide um valor em N parcelas inteiras cuja soma é exatamente o total.
 * Os centavos que sobram vão para a PRIMEIRA parcela (convenção dos cartões brasileiros).
 * R$ 100,00 em 3x -> [3334, 3333, 3333]
 */
export function splitInstallments(total: Cents, n: number): Cents[] {
  if (!Number.isInteger(total) || total <= 0) throw new Error("Valor deve ser inteiro positivo em centavos");
  if (!Number.isInteger(n) || n < 1) throw new Error("Número de parcelas inválido");
  const base = Math.floor(total / n);
  const rest = total - base * n;
  return Array.from({ length: n }, (_, i) => (i === 0 ? base + rest : base));
}

export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
