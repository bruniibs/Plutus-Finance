import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { AppState } from "../domain/types";
import { todayISO } from "../domain/dates";
import { emptyState, uid } from "./defaults";
import { syncRecurrences } from "../domain/recurrence";
import { buildDemo } from "./demo";
import { ValidationError } from "./actions";
import { migrate } from "./migrate";
import { api, ApiError, type User } from "./api";

export { migrate };

/**
 * Persistência: servidor (API + SQLite), com login. Cada usuário tem um documento com versão.
 *
 * - Toda mudança é salva sozinha, logo depois de feita (uma gravação por vez).
 * - Se outra aba/aparelho salvou antes (versão diferente), o servidor recusa e o app
 *   passa a mostrar a versão mais recente, avisando que a última mudança daqui não entrou.
 * - Sem conexão, as mudanças ficam na memória e o app tenta de novo; fechar a aba avisa.
 */

/** Dados da versão antiga (só no navegador). Oferecidos para importar na primeira entrada. */
const LOCAL_KEYS = ["plutus:state:v1", "lumi:state:v1"];
const LOCAL_BACKUP = "plutus:state:v1:importado";

function readLocal(): AppState | null {
  try {
    for (const k of LOCAL_KEYS) {
      const raw = localStorage.getItem(k);
      if (raw) return migrate(JSON.parse(raw));
    }
  } catch { /* ilegível: ignora */ }
  return null;
}
function archiveLocal() {
  try {
    const raw = LOCAL_KEYS.map((k) => localStorage.getItem(k)).find(Boolean);
    if (raw) localStorage.setItem(LOCAL_BACKUP, raw);
    for (const k of LOCAL_KEYS) localStorage.removeItem(k);
  } catch { /* ignore */ }
}

export interface Toast {
  id: number;
  text: string;
  tone: "ok" | "error";
  undo?: AppState;
}

export type Session =
  | { status: "loading" }
  | { status: "anon"; reason?: string }
  | { status: "unreachable" }
  | { status: "ready"; user: User };

/** saved = tudo no servidor · saving = gravando · retrying = sem conexão, tentando de novo · error = recusado */
export type SyncStatus = "saved" | "saving" | "retrying" | "error";

interface Ctx {
  session: Session;
  user: User | null;
  state: AppState | null; // null = primeira vez (onboarding)
  today: string;
  sync: SyncStatus;
  /** Dados antigos guardados só neste navegador, se houver (para trazer para a conta). */
  localData: AppState | null;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, invite?: string) => Promise<void>;
  /** Esqueci a senha: código recebido no Telegram + senha nova (entra direto). */
  resetPassword: (email: string, code: string, next: string) => Promise<void>;
  logout: () => Promise<void>;
  retryConnection: () => void;
  /** Aplica uma ação. Retorna true se deu certo; erros de validação viram aviso. */
  run: (fn: (s: AppState) => AppState, okMsg?: string, opts?: { undoable?: boolean }) => boolean;
  replace: (s: AppState | null) => void;
  startEmpty: () => void;
  startDemo: () => void;
  importLocal: () => void;
  toasts: Toast[];
  notify: (text: string, tone?: Toast["tone"]) => void;
  dismiss: (id: number) => void;
  undo: (t: Toast) => void;
}

const StoreContext = createContext<Ctx | null>(null);
const NOT_LOADED = Symbol("not-loaded");
const RETRY_MS = [1000, 3000, 8000, 20000];

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session>({ status: "loading" });
  const [state, setState] = useState<AppState | null>(null);
  const [sync, setSync] = useState<SyncStatus>("saved");
  const [localData, setLocalData] = useState<AppState | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const today = todayISO();

  const stateRef = useRef(state);
  stateRef.current = state;
  const versionRef = useRef(0);
  /** Último estado que o servidor confirmou. Diferente do atual = há mudança para salvar. */
  const savedRef = useRef<AppState | null | typeof NOT_LOADED>(NOT_LOADED);
  const inFlight = useRef(false);
  const retry = useRef<{ n: number; timer: ReturnType<typeof setTimeout> | null }>({ n: 0, timer: null });
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);
  const push = useCallback((t: Omit<Toast, "id">) => {
    const id = ++seq.current;
    setToasts((ts) => [...ts.slice(-2), { ...t, id }]);
    setTimeout(() => dismiss(id), t.tone === "error" ? 7000 : 5000);
  }, [dismiss]);

  const hydrate = (raw: unknown, version: number) => {
    const s = raw ? syncRecurrences(migrate(raw), todayISO(), uid) : null;
    versionRef.current = version;
    savedRef.current = s; // recorrências geradas agora são determinísticas: entram no próximo salvamento
    setState(s);
    return s;
  };

  const resetSession = () => {
    if (debounce.current) clearTimeout(debounce.current);
    if (retry.current.timer) clearTimeout(retry.current.timer);
    retry.current = { n: 0, timer: null };
    savedRef.current = NOT_LOADED;
    versionRef.current = 0;
    setState(null);
    setToasts([]); // avisos com "desfazer" guardam dados: não podem sobrar para outra pessoa
    setSync("saved");
  };

  const enter = useCallback(async (user: User) => {
    const { state: raw, version } = await api.getState();
    const s = hydrate(raw, version);
    setLocalData(s ? null : readLocal());
    setSession({ status: "ready", user });
  }, []);

  const boot = useCallback(async () => {
    setSession({ status: "loading" });
    try {
      const { user } = await api.me();
      await enter(user);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setSession({ status: "anon" });
      else setSession({ status: "unreachable" });
    }
  }, [enter]);

  useEffect(() => { boot(); }, [boot]);

  /* ---------- salvamento ---------- */

  const flush = useCallback(async () => {
    if (inFlight.current || savedRef.current === NOT_LOADED) return;
    const snapshot = stateRef.current;
    if (snapshot === savedRef.current) { setSync("saved"); return; }
    inFlight.current = true;
    setSync("saving");
    try {
      const { version } = await api.putState(versionRef.current, snapshot);
      versionRef.current = version;
      savedRef.current = snapshot;
      retry.current.n = 0;
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 409) {
        hydrate((e as ApiError).data?.state ?? null, (e as ApiError).data?.version ?? 0);
        push({ text: "Seus dados foram alterados em outra aba ou aparelho. Mostrando a versão mais recente — a última mudança feita aqui não foi salva.", tone: "error" });
      } else if (status === 401) {
        resetSession();
        setSession({ status: "anon", reason: "Sua sessão expirou. Entre de novo — a última mudança pode não ter sido salva." });
      } else if (status === 0 || status >= 500) {
        setSync("retrying");
        const wait = RETRY_MS[Math.min(retry.current.n++, RETRY_MS.length - 1)];
        retry.current.timer = setTimeout(() => { retry.current.timer = null; flush(); }, wait);
      } else {
        setSync("error");
        push({ text: `Não foi possível salvar: ${(e as Error).message}`, tone: "error" });
      }
      return;
    } finally {
      inFlight.current = false;
    }
    // mudou de novo enquanto salvava? salva o que falta
    if (stateRef.current !== savedRef.current) flush();
    else setSync("saved");
  }, [push]);

  useEffect(() => {
    if (savedRef.current === NOT_LOADED || state === savedRef.current) return;
    setSync((s) => (s === "retrying" ? s : "saving"));
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => { if (!retry.current.timer) flush(); }, 350);
  }, [state, flush]);

  // fechar a aba com algo não salvo: o navegador pergunta
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (savedRef.current !== NOT_LOADED && stateRef.current !== savedRef.current) { e.preventDefault(); e.returnValue = ""; }
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, []);

  // voltar para a aba: busca o que mudou em outro aparelho (se não houver nada pendente aqui)
  useEffect(() => {
    const onVis = async () => {
      if (document.visibilityState !== "visible" || session.status !== "ready") return;
      if (inFlight.current || stateRef.current !== savedRef.current) return;
      try {
        const r = await api.getState();
        if (r.version !== versionRef.current && !inFlight.current && stateRef.current === savedRef.current) {
          hydrate(r.state, r.version);
          push({ text: "Dados atualizados com as mudanças feitas em outro lugar.", tone: "ok" });
        }
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) { resetSession(); setSession({ status: "anon", reason: "Sua sessão expirou. Entre de novo." }); }
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [session.status, push]);

  /* ---------- ações ---------- */

  const run: Ctx["run"] = useCallback((fn, okMsg, opts) => {
    const cur = stateRef.current;
    if (!cur) return false;
    try {
      // toda ação passa pela sincronização: recorrências do mês nunca ficam faltando nem duplicadas
      const next = syncRecurrences(fn(cur), today, uid);
      stateRef.current = next;
      setState(next);
      if (okMsg) push({ text: okMsg, tone: "ok", undo: opts?.undoable ? cur : undefined });
      return true;
    } catch (e) {
      push({ text: e instanceof ValidationError || e instanceof Error ? e.message : "Algo deu errado.", tone: "error" });
      return false;
    }
  }, [push, today]);

  const set = (s: AppState | null) => { stateRef.current = s; setState(s); };

  const value = useMemo<Ctx>(() => ({
    session,
    user: session.status === "ready" ? session.user : null,
    state,
    today,
    sync,
    localData,
    login: async (email, password) => { const { user } = await api.login(email, password); resetSession(); await enter(user); },
    register: async (email, password, invite) => { const { user } = await api.register(email, password, invite); resetSession(); await enter(user); },
    resetPassword: async (email, code, next) => { const { user } = await api.resetPassword(email, code, next); resetSession(); await enter(user); },
    logout: async () => {
      try { await api.logout(); } catch { /* sem conexão: o cookie expira sozinho */ }
      resetSession();
      setLocalData(null);
      setSession({ status: "anon" });
    },
    retryConnection: boot,
    run,
    replace: set,
    startEmpty: () => set(emptyState()),
    startDemo: () => set(buildDemo(today)),
    importLocal: () => {
      if (!localData) return;
      set(syncRecurrences(localData, today, uid));
      archiveLocal(); // fica uma cópia de segurança no navegador, fora do caminho
      setLocalData(null);
      push({ text: "Dados deste navegador trazidos para a sua conta.", tone: "ok" });
    },
    toasts,
    notify: (text, tone = "ok") => push({ text, tone }),
    dismiss,
    undo: (t) => { if (t.undo) { set(t.undo); dismiss(t.id); push({ text: "Ação desfeita.", tone: "ok" }); } },
  }), [session, state, today, sync, localData, enter, boot, run, toasts, push, dismiss]);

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
