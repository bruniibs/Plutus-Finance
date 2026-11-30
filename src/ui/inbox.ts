import { useEffect, useSyncExternalStore } from "react";
import type { InboxItem } from "../domain/inbox";
import { api } from "../store/api";

/**
 * Caixa de entrada (itens mandados pelo bot do Telegram), compartilhada entre o menu,
 * o aviso no topo e a tela de revisão. Atualiza ao abrir, ao voltar para a aba e a cada minuto.
 */
interface Snapshot {
  items: InboxItem[];
  loaded: boolean;
  /** o servidor tem o bot configurado? (sem bot e sem itens, a caixa nem aparece no menu) */
  botEnabled: boolean;
}

let snap: Snapshot = { items: [], loaded: false, botEnabled: false };
const listeners = new Set<() => void>();
const emit = (next: Partial<Snapshot>) => { snap = { ...snap, ...next }; listeners.forEach((l) => l()); };

/** ids já resolvidos neste aparelho cujo DELETE ainda não chegou ao servidor (sem conexão) */
const pendingDelete = new Set<string>();

export async function refreshInbox() {
  try {
    const [{ items }, tg] = await Promise.all([api.inbox(), api.telegram()]);
    for (const id of pendingDelete) api.deleteInbox(id).then(() => pendingDelete.delete(id), () => {});
    emit({ items: items.filter((i) => !pendingDelete.has(i.id)), loaded: true, botEnabled: tg.enabled });
  } catch { /* sem conexão: mantém o que tinha */ }
}

/** Tira o item da lista na hora e apaga no servidor (tenta de novo depois, se falhar). */
export function resolveInboxItem(id: string) {
  emit({ items: snap.items.filter((i) => i.id !== id) });
  pendingDelete.add(id);
  api.deleteInbox(id).then(() => pendingDelete.delete(id), () => {});
}

export function resetInbox() {
  pendingDelete.clear();
  emit({ items: [], loaded: false, botEnabled: false });
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function useInbox() {
  return useSyncExternalStore(subscribe, () => snap);
}

/** Liga a atualização automática enquanto a pessoa está logada. */
export function useInboxPolling(userId: string | null) {
  useEffect(() => {
    resetInbox(); // trocou de conta: nada da anterior fica na tela
    if (!userId) return;
    refreshInbox();
    const onVis = () => { if (document.visibilityState === "visible") refreshInbox(); };
    const timer = setInterval(() => { if (document.visibilityState === "visible") refreshInbox(); }, 60_000);
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVis); };
  }, [userId]);
}
