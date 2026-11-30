import type { AppState } from "../domain/types";
import { SCHEMA_VERSION, defaultSettings } from "./defaults";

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
    accounts: s.accounts,
    cards: Array.isArray(s.cards) ? s.cards : [],
    categories: s.categories,
    transactions: s.transactions.map((t) => Object.assign({ paidAt: null, refundOf: null, recurrence: null }, t)),
    budgets: Array.isArray(s.budgets) ? s.budgets : [],
    goals: (Array.isArray(s.goals) ? s.goals : []).map((g) => Object.assign({ entries: [], image: null, archived: false, description: "" }, g)),
    recurrences: (Array.isArray(s.recurrences) ? s.recurrences : []).map((r) => Object.assign({ skipped: [], custom: null, tags: [], notes: "" }, r)),
    debts: (Array.isArray(s.debts) ? s.debts : []).map((d) => Object.assign({ adjustments: [], archived: false, notes: "", recurrenceId: null }, d)),
    settings: { ...defaults, ...s.settings, widgets },
  };
}
