import { useEffect, useState } from "react";

/**
 * App instalável (PWA): service worker + convite de instalação.
 * O evento "beforeinstallprompt" pode chegar antes do React montar, por isso fica guardado aqui.
 */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: InstallPromptEvent | null = null;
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
  });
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
