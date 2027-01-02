// Filtro da tela de Lançamentos: período (mês, tudo, atalhos ou de/até), busca, tipo, situação,
// contas/cartões, várias categorias, várias tags e faixa de valor. Função pura, para testar e salvar.
import type { AppState, Category, Cents, EffectiveStatus, ISODate, MonthKey, Transaction } from "./types";
import { addDays, addMonths } from "./dates";
import { effectiveStatus, expenseValue, reportMonth } from "./ledger";
import { categoryParts, txCategoryIds } from "./splits";
import { formatBRL } from "./money";

export type PeriodPreset = "last30" | "last90" | "last12m" | "thisYear" | "lastYear";
export type Period =
  | { mode: "month" } // o mês escolhido na navegação (cartão: mês da fatura)
  | { mode: "all" }
  | { mode: "preset"; preset: PeriodPreset }
  | { mode: "range"; from: ISODate | null; to: ISODate | null };

export const PRESET_LABEL: Record<PeriodPreset, string> = {
  last30: "Últimos 30 dias", last90: "Últimos 3 meses", last12m: "Últimos 12 meses", thisYear: "Este ano", lastYear: "Ano passado",
};

export type TypeFilter = "all" | "income" | "expense" | "transfer";
export const NO_CATEGORY = "__none";

export interface TxFilter {
  period: Period;
  q: string;
  type: TypeFilter;
  status: "all" | EffectiveStatus;
  sources: string[]; // "acc:<id>" / "card:<id>"; vazio = todas
  categories: string[]; // ids (a categoria-mãe inclui as filhas) ou NO_CATEGORY; vazio = todas
  tags: string[]; // sem "#"; basta ter uma
  min: Cents | null;
  max: Cents | null;
}

export const EMPTY_FILTER: TxFilter = { period: { mode: "month" }, q: "", type: "all", status: "all", sources: [], categories: [], tags: [], min: null, max: null };

export interface SavedFilter { id: string; name: string; filter: TxFilter }

const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** "1.234,56" / "45,9" / "45.90" / "R$ 10" → centavos; null se não for número. */
export function parseCents(raw: string): Cents | null {
  let s = raw.replace(/[R$\s]/g, "");
  if (!s) return null;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

/** Intervalo de datas do período (null = sem limite). "month" usa o mês navegado. */
export function periodRange(p: Period, today: ISODate): { from: ISODate | null; to: ISODate | null } {
  const y = Number(today.slice(0, 4));
  switch (p.mode) {
    case "month":
    case "all": return { from: null, to: null };
    case "range": return { from: p.from, to: p.to };
    case "preset":
      switch (p.preset) {
        case "last30": return { from: addDays(today, -29), to: today };
        case "last90": return { from: addDays(addMonths(today, -3), 1), to: today };
        case "last12m": return { from: addDays(addMonths(today, -12), 1), to: today };
        case "thisYear": return { from: `${y}-01-01`, to: `${y}-12-31` };
        case "lastYear": return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
      }
  }
}

/** Ids que uma categoria escolhida cobre (ela e as filhas). */
function expandCategories(cats: Category[], ids: string[]): Set<string> {
  const out = new Set<string>();
  for (const id of ids) {
    out.add(id);
    for (const c of cats) if (c.parentId === id) out.add(c.id);
  }
  return out;
}

/** A busca: todas as palavras precisam aparecer (descrição, observação, tags, valor ou nome da categoria). */
function matcher(s: AppState, q: string): ((t: Transaction) => boolean) | null {
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const catName = new Map(s.categories.map((c) => [c.id, norm(c.name)]));
  return (t) => {
    const money = formatBRL(t.amount).replace(/[R$\s\u00a0]/g, ""); // "1.234,56"
    const hay = [norm(t.description), norm(t.notes), ...t.tags.map((g) => "#" + norm(g)), money, money.replace(/\./g, ""), ...txCategoryIds(t).map((c) => (c ? catName.get(c) ?? "" : ""))].join(" \u0001 ");
    return words.every((w) => hay.includes(w));
  };
}

export function applyFilter(s: AppState, f: TxFilter, month: MonthKey, today: ISODate): Transaction[] {
  const { from, to } = periodRange(f.period, today);
  const cats = f.categories.length ? expandCategories(s.categories, f.categories.filter((c) => c !== NO_CATEGORY)) : null;
  const wantNone = f.categories.includes(NO_CATEGORY);
  const tags = f.tags.map(norm);
  const srcAcc = new Set(f.sources.filter((x) => x.startsWith("acc:")).map((x) => x.slice(4)));
  const srcCard = new Set(f.sources.filter((x) => x.startsWith("card:")).map((x) => x.slice(5)));
  const q = matcher(s, f.q);
  return s.transactions
    .filter((t) => (f.period.mode === "month" ? reportMonth(t) === month : (!from || t.date >= from) && (!to || t.date <= to)))
    .filter((t) => f.type === "all" || (f.type === "expense" ? t.kind === "expense" || t.kind === "refund" : f.type === "transfer" ? t.kind === "transfer" || t.kind === "card_payment" : t.kind === f.type))
    .filter((t) => f.status === "all" || (!t.cardId && effectiveStatus(t, today) === f.status))
    .filter((t) => !f.sources.length || (t.cardId ? srcCard.has(t.cardId) : (!!t.accountId && srcAcc.has(t.accountId)) || (!!t.toAccountId && srcAcc.has(t.toAccountId))))
    .filter((t) => !cats || txCategoryIds(t).some((c) => (c ? cats.has(c) : wantNone)))
    .filter((t) => !tags.length || t.tags.some((g) => tags.includes(norm(g))))
    .filter((t) => (f.min == null || t.amount >= f.min) && (f.max == null || t.amount <= f.max))
    .filter((t) => !q || q(t))
    .sort((a, b) => (b.date === a.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)));
}

/** Algum filtro além do período? */
export const hasFilters = (f: TxFilter) =>
  !!f.q.trim() || f.type !== "all" || f.status !== "all" || f.sources.length > 0 || f.categories.length > 0 || f.tags.length > 0 || f.min != null || f.max != null;

export interface FilterTotals {
  count: number;
  income: Cents;
  expense: Cents; // estornos descontam
  byCategory: { categoryId: string | null; value: Cents }[]; // despesas por categoria-mãe (ou subcategoria, se tudo cai numa mãe só), maior primeiro
}

export function filterTotals(s: AppState, list: Transaction[]): FilterTotals {
  let income = 0, expense = 0;
  const parentOf = new Map(s.categories.map((c) => [c.id, c.parentId ?? c.id]));
  const by = new Map<string | null, Cents>();
  const leaf = new Map<string | null, Cents>();
  for (const t of list) {
    if (t.kind === "income") { income += t.amount; continue; }
    const v = expenseValue(t);
    if (!v) continue;
    expense += v;
    // quando o filtro é por categoria, a parte dividida de outra categoria também aparece aqui — é o gasto real do lançamento
    for (const p of categoryParts(t, v)) {
      const root = p.categoryId ? parentOf.get(p.categoryId) ?? p.categoryId : null;
      by.set(root, (by.get(root) ?? 0) + p.value);
      leaf.set(p.categoryId, (leaf.get(p.categoryId) ?? 0) + p.value);
    }
  }
  const byCategory = [...(by.size === 1 ? leaf : by)].map(([categoryId, value]) => ({ categoryId, value })).filter((x) => x.value > 0).sort((a, b) => b.value - a.value);
  return { count: list.length, income, expense, byCategory };
}

/** Tags usadas, da mais comum para a menos. */
export function allTags(s: AppState): { tag: string; count: number }[] {
  const m = new Map<string, { tag: string; count: number }>();
  for (const t of s.transactions) for (const g of t.tags) {
    const k = norm(g);
    const cur = m.get(k);
    if (cur) cur.count++; else m.set(k, { tag: g, count: 1 });
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** Filtro salvo vindo do armazenamento: só campos válidos. */
export function cleanFilter(x: unknown): TxFilter | null {
  if (!x || typeof x !== "object") return null;
  const f = x as Record<string, unknown>;
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((i): i is string => typeof i === "string" && i.length <= 80).slice(0, 50) : []);
  const cents = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
  const iso = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const p = f.period as Record<string, unknown> | undefined;
  let period: Period = { mode: "month" };
  if (p?.mode === "all") period = { mode: "all" };
  else if (p?.mode === "preset" && typeof p.preset === "string" && p.preset in PRESET_LABEL) period = { mode: "preset", preset: p.preset as PeriodPreset };
  else if (p?.mode === "range") period = { mode: "range", from: iso(p.from), to: iso(p.to) };
  const type = (["all", "income", "expense", "transfer"] as const).find((v) => v === f.type) ?? "all";
  const status = (["all", "paid", "pending", "overdue", "scheduled"] as const).find((v) => v === f.status) ?? "all";
  return { period, q: typeof f.q === "string" ? f.q.slice(0, 120) : "", type, status, sources: strs(f.sources), categories: strs(f.categories), tags: strs(f.tags), min: cents(f.min), max: cents(f.max) };
}

