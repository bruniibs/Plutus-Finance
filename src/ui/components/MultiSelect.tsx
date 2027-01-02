import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LuCheck, LuChevronDown, LuSearch } from "react-icons/lu";
import type { SelectOption } from "./SearchSelect";
import { BankLogo } from "./BankLogo";

const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Seletor de várias opções (categorias, tags, contas) com busca; fica aberto enquanto marca. */
export function MultiSelect({ options, value, onChange, emptyLabel, ariaLabel, noun, searchPlaceholder = "Buscar…" }: {
  options: SelectOption[]; value: string[]; onChange: (v: string[]) => void; emptyLabel: string; ariaLabel: string;
  noun: [string, string]; // ["categoria", "categorias"]
  searchPlaceholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxH: number; up: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const sel = new Set(value);
  const items = q ? options.filter((o) => norm(`${o.label} ${o.path ?? ""}`).includes(norm(q))) : options;
  const picked = options.filter((o) => sel.has(o.value));

  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const up = below < 260 && above > below;
    const width = Math.max(r.width, Math.min(300, window.innerWidth - 16));
    setPos({ left: Math.min(Math.max(8, r.left), window.innerWidth - width - 8), width, up, top: up ? r.top - 6 : r.bottom + 6, maxH: Math.min(380, (up ? above : below) - 6) });
  };
  useLayoutEffect(() => { if (open) { place(); setQ(""); } }, [open]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    const onScroll = (e: Event) => { if (!pop.current?.contains(e.target as Node)) place(); };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => { document.removeEventListener("mousedown", onDown); window.removeEventListener("resize", place); window.removeEventListener("scroll", onScroll, true); };
  }, [open]);

  const toggle = (v: string) => onChange(sel.has(v) ? value.filter((x) => x !== v) : [...value, v]);
  const label = picked.length === 0 ? emptyLabel : picked.length === 1 ? (picked[0].path ?? picked[0].label) : `${picked.length} ${noun[1]}`;
  let lastGroup: string | undefined;

  return (
    <>
      <button ref={btn} type="button" className={`ss-trigger compact ${open ? "open" : ""} ${picked.length ? "has" : ""}`} aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel}
        title={picked.length > 1 ? picked.map((p) => p.path ?? p.label).join(", ") : undefined} onClick={() => setOpen(!open)}>
        {picked.length === 1 && picked[0].icon && <BankLogo logo={picked[0].icon.logo} icon={picked[0].icon.name} color={picked[0].icon.color} size={22} />}
        <span className={`ss-value ${picked.length ? "" : "ph"}`}>{label}</span>
        <LuChevronDown className="ss-chev" />
      </button>
      {open && pos && createPortal(
        <div ref={pop} className={`ss-pop ms-pop ${pos.up ? "up" : ""}`} style={{ left: pos.left, width: pos.width, maxHeight: pos.maxH, ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }) }}
          onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); btn.current?.focus(); } }}>
          {options.length > 7 && (
            <label className="ss-search">
              <LuSearch />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchPlaceholder} aria-label={searchPlaceholder} autoComplete="off" />
            </label>
          )}
          <ul className="ss-list" role="listbox" aria-multiselectable="true" aria-label={ariaLabel}>
            {items.map((o) => {
              const head = !q && o.group && o.group !== lastGroup ? o.group : null;
              lastGroup = o.group;
              const on = sel.has(o.value);
              return (
                <React.Fragment key={o.value}>
                  {head && <li className="ss-group" role="presentation">{head}</li>}
                  <li role="option" aria-selected={on} tabIndex={0} className={`ss-opt ms-opt ${o.indent ? "indent" : ""}`}
                    onMouseDown={(e) => e.preventDefault()} onClick={() => toggle(o.value)}
                    onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggle(o.value); } }}>
                    <span className={`ms-box ${on ? "on" : ""}`}>{on && <LuCheck />}</span>
                    {o.icon ? <BankLogo logo={o.icon.logo} icon={o.icon.name} color={o.icon.color} size={o.indent ? 22 : 24} /> : null}
                    <span className="ss-lab">{o.label}{q && o.path && o.path !== o.label && <small>{o.path}</small>}</span>
                    {o.hint && <small className="ss-hint">{o.hint}</small>}
                  </li>
                </React.Fragment>
              );
            })}
            {items.length === 0 && <li className="ss-none">Nada encontrado.</li>}
          </ul>
          <div className="ms-foot">
            <span>{picked.length ? `${picked.length} ${picked.length === 1 ? noun[0] : noun[1]}` : "Nenhuma marcada"}</span>
            {picked.length > 0 && <button type="button" className="linkish" onClick={() => onChange([])}>Limpar</button>}
            <button type="button" className="btn btn-soft" onClick={() => setOpen(false)}><span>Pronto</span></button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
