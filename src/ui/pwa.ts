import { useEffect, useState } from "react";

/**
 * App instalável (PWA): service worker + convite de instalação.
 * O evento "beforeinstallprompt" pode chegar antes do React montar, por isso fica guardado aqui.
 */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** Versão e compilação deste app (definidas no build; "dev" em desenvolvimento). */
export const APP_VERSION = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";
export const BUILD = typeof __BUILD__ === "string" ? __BUILD__ : "dev";

let deferred: InstallPromptEvent | null = null;
let updateAvailable = false;

let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retries = 0;
const RETRY_MS = [8_000, 20_000, 45_000, 90_000]; // o servidor gratuito leva até ~1 min para acordar

/**
 * Compara a compilação deste app com a do servidor. Diferente = este app está desatualizado.
 * Devolve true/false, ou null se não deu para perguntar (servidor acordando, sem internet) —
 * nesse caso tenta de novo sozinho em alguns segundos.
 */
export async function checkVersion(): Promise<boolean | null> {
  if (BUILD === "dev") return false;
  if (updateAvailable) return true;
  try {
    const res = await fetch("/api/health", { cache: "no-store" });
    const h = await res.json();
    if (typeof h.version !== "string") throw new Error("sem versão");
    retries = 0;
    if (h.version !== "dev" && h.version !== BUILD) {
      updateAvailable = true;
      emit();
      return true;
    }
    return false;
  } catch {
    if (!retryTimer && retries < RETRY_MS.length) {
      retryTimer = setTimeout(() => { retryTimer = null; checkVersion(); }, RETRY_MS[retries++]);
    }
    return null;
  }
}

/** Joga fora a cópia guardada e recarrega do servidor. */
export async function applyUpdate() {
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
    await Promise.all(regs.map((r) => r.unregister()));
  } catch { /* ignore */ }
  try {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith("plutus-")).map((k) => caches.delete(k)));
  } catch { /* ignore */ }
  location.reload();
}
let installedNow = false;
const listeners = new Set<() => void>();
const updateListeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function setupPWA() {
  if (typeof window === "undefined") return;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // o app mostra o próprio botão "Instalar"
    deferred = e as InstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => { deferred = null; installedNow = true; emit(); });

  // em desenvolvimento o service worker atrapalharia o recarregamento automático
  if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController) updateListeners.forEach((l) => l());
  });
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => { /* sem service worker o app funciona igual, só sem cache */ });
    checkVersion();
  });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { retries = 0; checkVersion(); } });
  // app que fica aberto o dia todo (comum no computador): confere de tempos em tempos
  setInterval(() => { if (document.visibilityState === "visible") checkVersion(); }, 30 * 60_000);
}

/** true quando há uma versão mais nova no servidor do que a que está aberta. */
export function useUpdateAvailable() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  return updateAvailable;
}

export const isStandalone = () =>
  typeof window !== "undefined" &&
  (window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

export const isIOS = () =>
  typeof navigator !== "undefined" &&
  (/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

export function useInstall() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  const installed = installedNow || isStandalone();
  return {
    installed,
    /** O navegador oferece instalação direta (Chrome, Edge, Android). */
    canPrompt: !installed && !!deferred,
    /** iPhone/iPad: só dá para instalar pelo menu Compartilhar do Safari. */
    iosManual: !installed && !deferred && isIOS(),
    install: async () => {
      if (!deferred) return false;
      const ev = deferred;
      deferred = null;
      await ev.prompt();
      const { outcome } = await ev.userChoice;
      emit();
      return outcome === "accepted";
    },
  };
}

/** Avisa quando uma versão nova do app foi baixada (vale na próxima abertura). */
export function useAppUpdated(cb: () => void) {
  useEffect(() => {
    updateListeners.add(cb);
    return () => { updateListeners.delete(cb); };
  }, [cb]);
}
