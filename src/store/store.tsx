import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { AppState } from "../domain/types";
import { todayISO } from "../domain/dates";
import { SCHEMA_VERSION, defaultSettings, emptyState, uid } from "./defaults";
import { syncRecurrences } from "../domain/recurrence";
import { buildDemo } from "./demo";
import { ValidationError } from "./actions";

/**
 * Persistência: por enquanto no próprio navegador (localStorage).
 * Fica isolada aqui de propósito — trocar por uma API/banco no futuro
 * significa reescrever só este arquivo, não as telas nem as regras.
 */
const KEY = "plutus:state:v1";
const OLD_KEYS = ["lumi:state:v1"]; // nome antigo do app: os dados são trazidos na primeira abertura

function load(): AppState | null {
  try {
    let raw = localStorage.getItem(KEY);
    for (const k of OLD_KEYS) if (!raw) raw = localStorage.getItem(k);
    if (!raw) return null;
    return migrate(JSON.parse(raw));
  } catch {
    return null;
  }
}

function save(s: AppState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* armazenamento indisponível: o app continua funcionando nesta sessão */
  }
}

/** Garante que dados antigos ou importados tenham todos os campos atuais. */
export function migrate(raw: unknown): AppState {
  const s = raw as Partial<AppState>;
  if (!s || !Array.isArray(s.accounts) || !Array.isArray(s.transactions) || !Array.isArray(s.categories))
    throw new Error("Arquivo não parece um backup do Plutus.");
  const defaults = defaultSettings();
  const widgets = s.settings?.widgets ?? defaults.widgets;
  for (const w of defaults.widgets) if (!widgets.some((x) => x.id === w.id)) widgets.push(w);
  return {
    schemaVersion: SCHEMA_VERSION,
    isDemo: !!s.isDemo,
    accounts: s.accounts,
    cards: s.cards ?? [],
    categories: s.categories,
    transactions: s.transactions.map((t) => ({ paidAt: null, refundOf: null, recurrence: null, ...t })),
    budgets: s.budgets ?? [],
    goals: (s.goals ?? []).map((g) => ({ entries: [], image: null, archived: false, description: "", ...g })),
    recurrences: (s.recurrences ?? []).map((r) => ({ skipped: [], custom: null, tags: [], notes: "", ...r })),
    settings: { ...defaults, ...s.settings, widgets },
  };
}

export interface Toast {
  id: number;
  text: string;
  tone: "ok" | "error";
  undo?: AppState;
}

interface Ctx {
  state: AppState | null; // null = primeira vez (onboarding)
  today: string;
  /** Aplica uma ação. Retorna true se deu certo; erros de validação viram aviso. */
  run: (fn: (s: AppState) => AppState, okMsg?: string, opts?: { undoable?: boolean }) => boolean;
  replace: (s: AppState | null) => void;
  startEmpty: () => void;
  startDemo: () => void;
  toasts: Toast[];
  notify: (text: string, tone?: Toast["tone"]) => void;
  dismiss: (id: number) => void;
  undo: (t: Toast) => void;
}

const StoreContext = createContext<Ctx | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AppState | null>(() => {
    const s = load();
    return s ? syncRecurrences(s, todayISO(), uid) : null;
  });
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const stateRef = useRef(state);
  stateRef.current = state;
  const today = todayISO();

  useEffect(() => {
    if (state) save(state);
    else try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  }, [state]);

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);
  const push = useCallback((t: Omit<Toast, "id">) => {
    const id = ++seq.current;
    setToasts((ts) => [...ts.slice(-2), { ...t, id }]);
    setTimeout(() => dismiss(id), t.tone === "error" ? 6000 : 5000);
  }, [dismiss]);

  const run: Ctx["run"] = useCallback((fn, okMsg, opts) => {
    const cur = stateRef.current;
    if (!cur) return false;
    try {
      // toda ação passa pela sincronização: recorrências do mês nunca ficam faltando nem duplicadas
      const next = syncRecurrences(fn(cur), today, uid);
      setState(next);
      if (okMsg) push({ text: okMsg, tone: "ok", undo: opts?.undoable ? cur : undefined });
      return true;
    } catch (e) {
      push({ text: e instanceof ValidationError || e instanceof Error ? e.message : "Algo deu errado.", tone: "error" });
      return false;
    }
  }, [push, today]);

  const value = useMemo<Ctx>(() => ({
    state,
    today,
    run,
    replace: setState,
    startEmpty: () => setState(emptyState()),
    startDemo: () => setState(buildDemo(today)),
    toasts,
    notify: (text, tone = "ok") => push({ text, tone }),
    dismiss,
    undo: (t) => { if (t.undo) { setState(t.undo); dismiss(t.id); push({ text: "Ação desfeita.", tone: "ok" }); } },
  }), [state, today, run, toasts, push, dismiss]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const c = useContext(StoreContext);
  if (!c) throw new Error("useStore fora do StoreProvider");
  return c;
}

/** Atalho para telas que só existem depois do onboarding. */
export function useApp() {
  const c = useStore();
  return { ...c, state: c.state as AppState };
}
