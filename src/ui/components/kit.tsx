import React, { useEffect, useId, useRef, useState } from "react";
import { LuX } from "react-icons/lu";
import { formatBRL, parseBRL, centsToInput } from "../../domain/money";
import { useStore } from "../../store/store";
import { SWATCHES } from "../../store/defaults";
import { ICONS, Icon } from "../icons";

/** Valor em reais. Respeita "ocultar valores". tone colore receita/despesa. */
export function Money({ cents, tone, sign, className = "" }: { cents: number; tone?: "auto" | "in" | "out" | "muted"; sign?: boolean; className?: string }) {
  const { state } = useStore();
  const hidden = state?.settings.hideValues;
  const t = tone === "auto" ? (cents < 0 ? "out" : cents > 0 ? "in" : "muted") : tone;
  const text = hidden ? "R$ •••••" : (sign && cents > 0 ? "+" : "") + formatBRL(cents);
  return <span className={`money ${t ? "t-" + t : ""} ${className}`}>{text}</span>;
}

export function Button({ variant = "ghost", icon, children, className = "", ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "soft" | "danger"; icon?: React.ReactNode }) {
  return (
    <button type="button" className={`btn btn-${variant} ${className}`} {...p}>
      {icon}
      {children && <span>{children}</span>}
    </button>
  );
}

export function IconButton({ label, children, className = "", ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" aria-label={label} title={label} className={`ibtn ${className}`} {...p}>{children}</button>;
}

export function Panel({ title, action, children, className = "" }: { title?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      {(title || action) && (
        <header className="panel-h">
          {title && <h2>{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const first = ref.current?.querySelector<HTMLElement>("input,select,textarea,button:not(.modal-x)");
    first?.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header className="modal-h">
          <h2>{title}</h2>
          <IconButton label="Fechar" className="modal-x" onClick={onClose}><LuX size={20} /></IconButton>
        </header>
        <div className="modal-b">{children}</div>
        {footer && <footer className="modal-f">{footer}</footer>}
      </div>
    </div>
  );
}

export function Field({ label, hint, children, className = "" }: { label: string; hint?: React.ReactNode; children: (id: string) => React.ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={`field ${className}`}>
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {hint && <small className="hint">{hint}</small>}
    </div>
  );
}

/** Campo de valor: aceita "1.234,56", mostra prévia formatada. */
export function MoneyInput({ id, value, onChange, big, allowNegative }: { id?: string; value: number | null; onChange: (c: number | null) => void; big?: boolean; allowNegative?: boolean }) {
  const [text, setText] = useState(value != null ? centsToInput(value) : "");
  useEffect(() => {
    const parsed = parseBRL(text);
    if (parsed !== value) setText(value != null ? centsToInput(value) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <div className={`money-in ${big ? "big" : ""}`}>
      <span className="cur">R$</span>
      <input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        placeholder="0,00"
        value={text}
        onChange={(e) => {
          const v = e.target.value.replace(allowNegative ? /[^\d.,-]/g : /[^\d.,]/g, "");
          setText(v);
          onChange(parseBRL(v));
        }}
        onBlur={() => value != null && setText(centsToInput(value))}
      />
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; icon?: React.ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={value === o.value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Progress({ value, tone }: { value: number; tone?: "ok" | "warn" | "bad" }) {
  const t = tone ?? (value >= 1 ? "bad" : value >= 0.8 ? "warn" : "ok");
  return (
    <div className={`prog p-${t}`} role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }} />
    </div>
  );
}

export function Badge({ tone = "muted", children }: { tone?: "ok" | "warn" | "bad" | "info" | "muted" | "accent"; children: React.ReactNode }) {
  return <span className={`badge b-${tone}`}>{children}</span>;
}

export function Empty({ icon, title, text, action }: { icon?: React.ReactNode; title: string; text?: string; action?: React.ReactNode }) {
  return (
    <div className="empty">
      {icon && <div className="empty-i">{icon}</div>}
      <strong>{title}</strong>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

export function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="swatches" role="radiogroup" aria-label="Cor">
      {SWATCHES.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={c} className={value === c ? "on" : ""} style={{ background: c }} onClick={() => onChange(c)} />
      ))}
    </div>
  );
}

export function IconPicker({ value, onChange, color }: { value: string; onChange: (i: string) => void; color: string }) {
  return (
    <div className="iconpick" role="radiogroup" aria-label="Ícone">
      {Object.keys(ICONS).map((k) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} aria-label={k} className={value === k ? "on" : ""} style={{ ["--c" as string]: color }} onClick={() => onChange(k)}>
          <Icon name={k} size={18} />
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="track"><i /></span>
      <span>{label}</span>
    </label>
  );
}
