import { cleanFilter } from "../domain/txfilter";
import type { AppState, Rule } from "../domain/types";
import { SCHEMA_VERSION, defaultSettings } from "./defaults";
import { cleanAttachments } from "../domain/attachments";
import { cleanLogo } from "../domain/banks";

/** Regra com campos faltando (versões antigas, backup editado à mão) ganha valores seguros. */
function cleanRule(r: any): Rule {
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  const cents = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : null);
  return {
    id: r.id, name: String(r.name ?? "").slice(0, 60),
    terms: r.terms.filter((t: unknown) => typeof t === "string" && t.trim()).map((t: string) => t.slice(0, 60)).slice(0, 20),
    direction: r.direction === "in" || r.direction === "out" ? r.direction : "any",
    min: cents(r.min), max: cents(r.max), sourceId: str(r.sourceId), categoryId: str(r.categoryId), rename: str(r.rename)?.slice(0, 80) ?? null,
    tags: Array.isArray(r.tags) ? r.tags.filter((t: unknown) => typeof t === "string" && t).slice(0, 10) : [],
    transferTo: str(r.transferTo), ignore: r.ignore === true, active: r.active !== false,
  };
}

/** Logo inválido (ou grande demais) é descartado: volta o ícone. */
function withLogo<T extends { logo?: unknown }>(x: T): T {
  if (x.logo === undefined) return x;
  const logo = cleanLogo(x.logo);
  if (logo) return { ...x, logo };
  const { logo: _drop, ...rest } = x;
  void _drop;
  return rest as T;
}

/** Divisão em categorias inválida (soma errada, valores estranhos) é descartada: vale a categoria principal. */
function cleanSplits<T extends { amount: number; splits?: unknown }>(t: T): T {
  const sp = t.splits;
  if (sp == null) return t;
  const ok = Array.isArray(sp) && sp.length > 1
    && sp.every((p) => p && typeof p === "object" && Number.isInteger(p.amount) && p.amount > 0 && (p.categoryId === null || typeof p.categoryId === "string"))
    && sp.reduce((a: number, p: { amount: number }) => a + p.amount, 0) === t.amount;
  return ok ? { ...t, splits: sp.map((p: { categoryId: string | null; amount: number }) => ({ categoryId: p.categoryId, amount: p.amount })) } : { ...t, splits: null };
}

/**
 * Garante que dados antigos, importados ou recebidos pela API tenham todos os campos atuais.
 * Usada no navegador (backup/restauração) e no servidor (validação do que chega).
 */
export function migrate(raw: unknown): AppState {
  const s = raw as Partial<AppState>;
  if (!s || typeof s !== "object" || !Array.isArray(s.accounts) || !Array.isArray(s.transactions) || !Array.isArray(s.categories))
    throw new Error("Arquivo não parece um backup do Plutus.");
  const defaults = defaultSettings();
  const widgets = Array.isArray(s.settings?.widgets) ? [...s.settings.widgets] : defaults.widgets;
  for (const w of defaults.widgets) if (!widgets.some((x) => x.id === w.id)) widgets.push(w);
  return {
    schemaVersion: SCHEMA_VERSION,
    isDemo: !!s.isDemo,
    accounts: s.accounts.map(withLogo),
    cards: (Array.isArray(s.cards) ? s.cards : []).map(withLogo),
    categories: s.categories,
    transactions: s.transactions.map((t) => {
      const out = cleanSplits(Object.assign({ paidAt: null, refundOf: null, recurrence: null }, t));
      if (out.attachments !== undefined) {
        const att = cleanAttachments(out.attachments);
        if (att) out.attachments = att; else delete out.attachments;
      }
      if (out.adjustment !== undefined && out.adjustment !== true) delete out.adjustment;
      return out;
    }),
    budgets: Array.isArray(s.budgets) ? s.budgets : [],
    goals: (Array.isArray(s.goals) ? s.goals : []).map((g) => Object.assign({ entries: [], image: null, archived: false, description: "" }, g)),
    recurrences: (Array.isArray(s.recurrences) ? s.recurrences : []).map((r) => cleanSplits(Object.assign({ skipped: [], custom: null, tags: [], notes: "" }, r))),
    debts: (Array.isArray(s.debts) ? s.debts : []).map((d) => Object.assign({ adjustments: [], archived: false, notes: "", recurrenceId: null }, d)),
    rules: (Array.isArray(s.rules) ? s.rules : []).filter((r) => r && typeof r.id === "string" && Array.isArray(r.terms)).map(cleanRule),
    plans: (Array.isArray(s.plans) ? s.plans : []).filter((p) => p && /^\d{4}-\d{2}$/.test(p.month) && Number.isInteger(p.income) && Number.isInteger(p.save)),
    investments: (Array.isArray(s.investments) ? s.investments : []).map((i) => Object.assign({ entries: [], archived: false, notes: "", institution: "", maturity: null, kind: "outro" }, i)),
    settings: cleanDismissed({ ...defaults, ...s.settings, widgets }),
  };
}

/** Só textos curtos; guarda no máximo os 300 mais recentes. Filtros salvos: só os válidos. */
function cleanDismissed<T extends { dismissedDetections?: unknown; savedFilters?: unknown }>(st: T): T {
  if (st.savedFilters !== undefined) {
    const raw = Array.isArray(st.savedFilters) ? st.savedFilters : [];
    const list = raw.flatMap((x) => {
      const f = x && typeof x === "object" ? cleanFilter((x as { filter?: unknown }).filter) : null;
      const { id, name } = (x ?? {}) as { id?: unknown; name?: unknown };
      return f && typeof id === "string" && typeof name === "string" && name.trim() ? [{ id, name: name.trim().slice(0, 40), filter: f }] : [];
    }).slice(0, 30);
    if (list.length) st = { ...st, savedFilters: list };
    else { const { savedFilters: _s, ...r } = st; void _s; st = r as T; }
  }
  const d = st.dismissedDetections;
  if (d === undefined) return st;
  const list = Array.isArray(d) ? d.filter((x): x is string => typeof x === "string" && x.length <= 120).slice(-300) : [];
  if (list.length) return { ...st, dismissedDetections: list };
  const { dismissedDetections: _drop, ...rest } = st;
  void _drop;
  return rest as T;
}
