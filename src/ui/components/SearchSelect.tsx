import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LuCheck, LuChevronDown, LuPlus, LuSearch } from "react-icons/lu";
import { BankLogo } from "./BankLogo";

export interface SelectOption {
  value: string;
  label: string;
  group?: string; // cabeçalho do grupo (ex.: "Contas", "Alimentação")
  path?: string; // texto extra para busca e exibição nos resultados (ex.: "Alimentação › Mercado")
  hint?: string; // texto à direita (ex.: saldo)
  icon?: { name: string; color: string; logo?: string | null };
  indent?: boolean; // subcategoria
}

/** Remove acentos e caixa: "Saúde" encontra "saude". */
export const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

interface Props {
  id?: string;
  value: string | null;
  options: SelectOption[];
  onChange: (v: string | null) => void;
  placeholder?: string;
  emptyLabel?: string; // se definido, oferece a opção "vazio" (ex.: "Sem categoria")
  searchPlaceholder?: string;
  onCreate?: (name: string) => string | null; // cria um item novo a partir do texto buscado
  createLabel?: string;
  compact?: boolean;
  ariaLabel?: string;
}

/**
 * Seletor com busca. Teclado: ↑ ↓ navegam, Enter escolhe, Esc fecha.
 * A lista abre por cima de tudo (portal), então não é cortada dentro de modais.
 */
export function SearchSelect({ id, value, options, onChange, placeholder = "Escolher", emptyLabel, searchPlaceholder = "Buscar…", onCreate, createLabel = "Criar", compact, ariaLabel }: Props) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxH: number; up: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const selected = options.find((o) => o.value === value);

  const items = useMemo(() => {
    const term = norm(q);
    const base: (SelectOption & { empty?: boolean })[] = emptyLabel ? [{ value: "", label: emptyLabel, empty: true }] : [];
    if (!term) return [...base, ...options];
    // na busca, mostramos o caminho completo e escondemos a indentação
    return options
      .filter((o) => norm(`${o.label} ${o.path ?? ""} ${o.group ?? ""}`).includes(term))
      .map((o) => ({ ...o, indent: false }))
      .sort((a, b) => Number(!norm(a.label).startsWith(term)) - Number(!norm(b.label).startsWith(term)));
  }, [q, options, emptyLabel]);
  const canCreate = !!onCreate && q.trim().length > 0 && !options.some((o) => norm(o.label) === norm(q));
  const total = items.length + (canCreate ? 1 : 0);

  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const up = below < 260 && above > below;
    const width = Math.max(r.width, Math.min(320, window.innerWidth - 16));
    const left = Math.min(Math.max(8, r.left), window.innerWidth - width - 8);
    setPos({ left, width, up, top: up ? r.top - 6 : r.bottom + 6, maxH: Math.min(360, (up ? above : below) - 6) });
  };

  useLayoutEffect(() => {
    if (!open) return;
    place();
    setQ("");
    const i = items.findIndex((o) => o.value === (value ?? ""));
    setActive(i >= 0 ? i : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false);
    };
    const onScroll = (e: Event) => { if (!pop.current?.contains(e.target as Node)) place(); };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (i: number) => {
    if (i < items.length) {
      const o = items[i];
      onChange(o.value || null);
    } else if (canCreate) {
      const v = onCreate!(q.trim());
      if (v) onChange(v);
    }
    setOpen(false);
    btn.current?.focus();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(total - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); if (total) choose(active); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); btn.current?.focus(); }
    else if (e.key === "Tab") setOpen(false);
  };

  let lastGroup: string | undefined;
  return (
    <>
      <button
        id={id}
        ref={btn}
        type="button"
        className={`ss-trigger ${compact ? "compact" : ""} ${open ? "open" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); } }}
      >
        {selected?.icon && <BankLogo logo={selected.icon.logo} icon={selected.icon.name} color={selected.icon.color} size={compact ? 22 : 26} />}
        <span className={`ss-value ${selected ? "" : "ph"}`}>{selected ? (selected.path ?? selected.label) : value === null && emptyLabel ? emptyLabel : placeholder}</span>
        <LuChevronDown className="ss-chev" />
      </button>
      {open && pos && createPortal(
        <div ref={pop} className={`ss-pop ${pos.up ? "up" : ""}`} style={{ left: pos.left, width: pos.width, maxHeight: pos.maxH, ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }) }} onKeyDown={onKey}>
          <label className="ss-search">
            <LuSearch />
            <input ref={input} autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchPlaceholder} aria-label={searchPlaceholder} role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-activedescendant={`${id}-o${active}`} autoComplete="off" />
          </label>
          <ul ref={list} className="ss-list" role="listbox" id={`${id}-list`}>
            {items.map((o, i) => {
              const head = !q && o.group && o.group !== lastGroup ? o.group : null;
              lastGroup = o.group;
              return (
                <React.Fragment key={o.value || "__empty"}>
                  {head && <li className="ss-group" role="presentation">{head}</li>}
                  <li
                    id={`${id}-o${i}`}
                    data-i={i}
                    role="option"
                    aria-selected={(value ?? "") === o.value}
                    className={`ss-opt ${i === active ? "active" : ""} ${o.indent ? "indent" : ""}`}
                    onMouseEnter={() => setActive(i)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(i)}
                  >
                    {o.icon ? <BankLogo logo={o.icon.logo} icon={o.icon.name} color={o.icon.color} size={o.indent ? 22 : 26} /> : <span className="ss-noicon" />}
                    <span className="ss-lab">{o.label}{q && o.path && o.path !== o.label && <small>{o.path}</small>}</span>
                    {o.hint && <small className="ss-hint">{o.hint}</small>}
                    {(value ?? "") === o.value && <LuCheck className="ss-check" />}
                  </li>
                </React.Fragment>
              );
            })}
            {canCreate && (
              <li id={`${id}-o${items.length}`} data-i={items.length} role="option" aria-selected={false} className={`ss-opt create ${active === items.length ? "active" : ""}`}
                onMouseEnter={() => setActive(items.length)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(items.length)}>
                <span className="ss-plus"><LuPlus /></span>
                <span className="ss-lab">{createLabel} “{q.trim()}”</span>
              </li>
            )}
            {total === 0 && <li className="ss-none">Nada encontrado para “{q}”</li>}
          </ul>
        </div>,
        document.body,
      )}
    </>
  );
}
