/**
 * Leitor de CSV (e de linhas vindas de planilha) com descoberta de colunas.
 * Bancos brasileiros variam muito: separador ; ou ,; cabeçalho na linha 1 ou depois de linhas de
 * resumo; valor numa coluna com sinal ou em débito/crédito separados.
 */
import type { Cents, ImportProfile, ISODate } from "../types";
import { toISO } from "../dates";

export type Grid = string[][];

/** Separa um CSV respeitando aspas. Detecta ; , tab ou |. */
export function parseCsv(text: string): Grid {
  const clean = text.replace(/^﻿/, "");
  const sample = clean.split(/\r?\n/).slice(0, 20).join("\n");
  const seps = [";", ",", "\t", "|"];
  const sep = seps.map((s) => ({ s, n: (sample.match(new RegExp(s === "|" ? "\\|" : s === "\t" ? "\t" : s, "g")) ?? []).length })).sort((a, b) => b.n - a.n)[0].s;
  const rows: Grid = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (q) {
      if (c === '"' && clean[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && clean[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ""));
}

const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

const DATE_H = /^(data|date|dt|data (do )?lancamento|data lancamento|release_date|data da transacao|data movimento|vencimento)$/;
const DESC_H = /(descri|historico|title|estabelecimento|lancamento$|transaction_type|detalhe|memo|identificacao)/;
const AMOUNT_H = /^(valor|amount|valor \(r\$\)|valor r\$|transaction_net_amount|net_amount|quantia|montante|valor da transacao)$/;
const DEBIT_H = /^(debito|saida|saidas|valor debito|debit)$/;
const CREDIT_H = /^(credito|entrada|entradas|valor credito|credit)$/;
const ORIGIN_H = /^(origem|tipo de conta|conta ou cartao|meio de pagamento|produto)$/;
const INSTALLMENTS_H = /^(quantidade de parcelas|qtd\.? (de )?parcelas|numero de parcelas|n de parcelas|total de parcelas|parcelas)$/;

/** "10" → 10 parcelas; 0, 1, vazio ou absurdo → à vista (null). */
export function installmentsOf(raw: string): number | null {
  const n = Number(raw.replace(/x$/i, "").trim());
  return Number.isInteger(n) && n >= 2 && n <= 48 ? n : null;
}

/** "Conta" / "Cartão" / "Cartão de crédito" → de onde veio a linha (null = não dá para saber). */
export function originOf(raw: string): "account" | "card" | null {
  const v = norm(raw);
  if (/^(cartao|cartao de credito|credito|card|credit card)$/.test(v)) return "card";
  if (/^(conta|conta corrente|conta poupanca|poupanca|account)$/.test(v)) return "account";
  return null;
}

/** Linha do cabeçalho: a primeira que tem algo parecido com "data" e com "valor"/"descrição". */
export function findHeader(grid: Grid): number {
  for (let i = 0; i < Math.min(grid.length, 30); i++) {
    const h = grid[i].map(norm);
    const hasDate = h.some((x) => DATE_H.test(x) || x.startsWith("data"));
    const hasOther = h.some((x) => AMOUNT_H.test(x) || DEBIT_H.test(x) || DESC_H.test(x));
    if (hasDate && hasOther && grid[i].length >= 2) return i;
  }
  return 0;
}

export const looksLikeDate = (s: string) => /^\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}/.test(s.trim()) || /^\d{5}(\.\d+)?$/.test(s.trim());

/** Sugere o mapeamento olhando o cabeçalho e as primeiras linhas. */
export function guessProfile(grid: Grid, headerRow: number): ImportProfile {
  const h = grid[headerRow].map(norm);
  const data = grid.slice(headerRow + 1, headerRow + 30);
  const find = (re: RegExp) => h.findIndex((x) => re.test(x));
  let date = h.findIndex((x) => DATE_H.test(x));
  if (date < 0) date = h.findIndex((x) => x.startsWith("data"));
  if (date < 0) date = h.findIndex((_, i) => data.filter((r) => looksLikeDate(r[i] ?? "")).length > data.length / 2);
  const amount = find(AMOUNT_H);
  const debit = amount < 0 ? find(DEBIT_H) : -1;
  const credit = amount < 0 ? find(CREDIT_H) : -1;
  let description = h.findIndex((x, i) => i !== date && DESC_H.test(x));
  const second = h.findIndex((x, i) => i !== date && i !== description && DESC_H.test(x));
  if (description < 0) {
    // a coluna com mais texto que não seja data nem número
    let best = -1, len = 0;
    h.forEach((_, i) => {
      if (i === date || i === amount) return;
      const l = data.reduce((a, r) => a + (/[a-z]/i.test(r[i] ?? "") ? (r[i] ?? "").length : 0), 0);
      if (l > len) { len = l; best = i; }
    });
    description = best;
  }
  // formato da data
  const samples = data.map((r) => r[Math.max(0, date)] ?? "").filter(Boolean);
  const dateFormat: ImportProfile["dateFormat"] = samples.some((s) => /^\d{4}/.test(s)) ? "ymd" : "dmy";
  // cartão do Nubank em CSV: "date,title,amount" com gasto positivo
  const positiveIsExpense = h.includes("title") && h.includes("amount");
  // coluna "Origem" com Conta/Cartão: só vale se a maior parte das linhas tiver um desses valores
  const origin = h.findIndex((x, i) => ORIGIN_H.test(x) && data.filter((r) => originOf(r[i] ?? "")).length > data.length / 2);
  return {
    date: Math.max(0, date), description: Math.max(0, description), description2: second >= 0 && second !== date ? second : null,
    amount: amount >= 0 ? amount : debit >= 0 || credit >= 0 ? null : h.findIndex((_, i) => i !== date && i !== description && data.every((r) => parseMoneyCell(r[i] ?? "") != null)),
    debit: debit >= 0 ? debit : null, credit: credit >= 0 ? credit : null,
    dateFormat, positiveIsExpense,
    origin: origin >= 0 ? origin : null,
    installments: (() => { const i = find(INSTALLMENTS_H); return i >= 0 ? i : null; })(),
  };
}

/** Assinatura do cabeçalho, para lembrar o mapeamento na próxima vez. */
export const headerSignature = (grid: Grid, headerRow: number) => grid[headerRow].map(norm).join("|");

/** "R$ -1.234,56" / "-1234.56" / "(12,00)" / "1.234" -> centavos. */
export function parseMoneyCell(raw: string): Cents | null {
  let s = raw.replace(/R\$|\s| /g, "").trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s.endsWith("-")) { neg = true; s = s.slice(0, -1); }
  // "-12,00" e também "--12,00" (alguns exportadores, como o do Banco do Brasil, duplicam o sinal)
  if (s.startsWith("-")) { neg = !neg; s = s.replace(/^-+/, ""); }
  if (s.startsWith("+")) s = s.slice(1);
  const lastComma = s.lastIndexOf(","), lastDot = s.lastIndexOf(".");
  if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
  else if (lastDot > lastComma && lastComma >= 0) s = s.replace(/,/g, "");
  else if (lastDot >= 0 && /\.\d{3}$/.test(s) && (s.match(/\./g) ?? []).length >= 1 && !/\.\d{1,2}$/.test(s)) s = s.replace(/\./g, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const c = Math.round(Number(s) * 100);
  return neg ? -c : c;
}

/** Converte data de célula (texto ou número serial do Excel) para ISO. */
export function parseDateCell(raw: string, fmt: ImportProfile["dateFormat"]): ISODate | null {
  const s = raw.trim();
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    // número serial do Excel (dias desde 30/12/1899)
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86400000);
    return toISO(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const m = s.match(/^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})/);
  if (!m) return null;
  let y: number, mo: number, d: number;
  if (m[1].length === 4 || fmt === "ymd") [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if (fmt === "mdy") [mo, d, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 100) y += 2000;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return toISO(y, mo, d);
}

export interface GridRow {
  line: number; // número da linha no arquivo (1 = primeira)
  date: ISODate;
  description: string;
  amount: Cents; // com sinal: negativo = saída
  origin: "account" | "card" | null; // conta ou cartão, quando o arquivo diz
  installments: number | null; // compra parcelada: o valor é o total, dividido nesta quantidade
}

export interface GridParseResult {
  rows: GridRow[];
  skipped: { line: number; reason: string }[];
}

export function rowsFromGrid(grid: Grid, headerRow: number, p: ImportProfile): GridParseResult {
  const rows: GridRow[] = [];
  const skipped: GridParseResult["skipped"] = [];
  grid.slice(headerRow + 1).forEach((r, i) => {
    const line = headerRow + i + 2;
    const date = parseDateCell(r[p.date] ?? "", p.dateFormat);
    if (!date) { skipped.push({ line, reason: "sem data válida" }); return; }
    let amount: Cents | null;
    if (p.amount != null) amount = parseMoneyCell(r[p.amount] ?? "");
    else {
      const d = p.debit != null ? parseMoneyCell(r[p.debit] ?? "") : null;
      const c = p.credit != null ? parseMoneyCell(r[p.credit] ?? "") : null;
      amount = d == null && c == null ? null : (c ?? 0) - Math.abs(d ?? 0);
    }
    if (amount == null) { skipped.push({ line, reason: "sem valor" }); return; }
    if (p.positiveIsExpense) amount = -amount;
    const parts = [r[p.description] ?? "", p.description2 != null ? r[p.description2] ?? "" : ""].map((x) => x.trim()).filter(Boolean);
    const description = [...new Set(parts)].join(" - ").replace(/\s+/g, " ").trim();
    if (/^saldo\b/.test(norm(description))) { skipped.push({ line, reason: "linha de saldo" }); return; }
    if (amount === 0) { skipped.push({ line, reason: "valor zero" }); return; }
    rows.push({ line, date, description: description || "(sem descrição)", amount, origin: p.origin != null ? originOf(r[p.origin] ?? "") : null,
      installments: p.installments != null ? installmentsOf(r[p.installments] ?? "") : null });
  });
  return { rows, skipped };
}
