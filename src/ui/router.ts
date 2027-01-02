import { useEffect, useState } from "react";

/** Rotas simples por hash (#lancamentos). O parâmetro (ex.: id do cartão) fica em memória. */
export type Page = "inicio" | "lancamentos" | "contas" | "cartoes" | "fluxo" | "calendario" | "orcamentos" | "metas" | "dividas" | "investimentos" | "relatorios" | "recorrencias" | "categorias" | "regras" | "importar" | "entrada" | "config";
export const PAGES: Page[] = ["inicio", "lancamentos", "contas", "cartoes", "fluxo", "calendario", "orcamentos", "metas", "dividas", "investimentos", "relatorios", "recorrencias", "categorias", "regras", "importar", "entrada", "config"];

let param: string | null = null;
const listeners = new Set<() => void>();

const read = (): Page => {
  const h = (typeof location !== "undefined" ? location.hash.slice(1) : "") as Page;
  return PAGES.includes(h) ? h : "inicio";
};

export function go(page: Page, p: string | null = null) {
  param = p;
  if (read() !== page) {
    try { location.hash = page; } catch { /* ignore */ }
  }
  listeners.forEach((l) => l());
  try { window.scrollTo({ top: 0 }); } catch { /* ignore */ }
}

export function useRoute() {
  const [r, setR] = useState(() => ({ page: read(), param }));
  useEffect(() => {
    const on = () => setR({ page: read(), param });
    listeners.add(on);
    window.addEventListener("hashchange", on);
    return () => { listeners.delete(on); window.removeEventListener("hashchange", on); };
  }, []);
  return r;
}
