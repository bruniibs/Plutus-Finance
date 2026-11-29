import React, { useEffect, useState } from "react";
import { LuCheck } from "react-icons/lu";
import { THEMES, type Palette } from "../themes";
import { ACCENTS } from "../../store/defaults";

/** O modo realmente em uso (resolve "Automático" pelo sistema). */
function useEffectiveDark(mode: "system" | "light" | "dark") {
  const query = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const [sysDark, setSysDark] = useState(query);
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const on = () => setSysDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return mode === "dark" || (mode === "system" && sysDark);
}

/** Miniatura do app com as cores do tema (barra lateral, cartão, saldo, entrada e saída). */
function Preview({ p, accent }: { p: Palette; accent: string }) {
  return (
    <svg viewBox="0 0 120 72" className="tp-prev" aria-hidden="true">
      <rect width="120" height="72" fill={p.bg} />
      <rect width="30" height="72" fill={p.surface} />
      <rect x="30" width="0.8" height="72" fill={p.line} />
      <rect x="6" y="7" width="8" height="8" rx="2.5" fill={accent} />
      <rect x="6" y="22" width="18" height="3" rx="1.5" fill={p.ink} opacity=".85" />
      <rect x="6" y="30" width="14" height="3" rx="1.5" fill={p.ink2} />
      <rect x="6" y="38" width="16" height="3" rx="1.5" fill={p.ink2} />
      <rect x="6" y="46" width="12" height="3" rx="1.5" fill={p.ink3} />
      <rect x="37" y="8" width="76" height="30" rx="5" fill={p.surface} stroke={p.line} strokeWidth=".8" />
      <rect x="43" y="14" width="20" height="2.6" rx="1.3" fill={p.ink3} />
      <rect x="43" y="20" width="36" height="6" rx="2" fill={p.ink} />
      <rect x="43" y="30" width="62" height="3" rx="1.5" fill={p.surface2} />
      <rect x="43" y="30" width="38" height="3" rx="1.5" fill={accent} />
      <rect x="37" y="44" width="36" height="20" rx="5" fill={p.surface} stroke={p.line} strokeWidth=".8" />
      <rect x="42" y="50" width="20" height="4" rx="1.5" fill="#2fb487" />
      <rect x="42" y="57" width="14" height="2.4" rx="1.2" fill={p.ink3} />
      <rect x="77" y="44" width="36" height="20" rx="5" fill={p.surface} stroke={p.line} strokeWidth=".8" />
      <rect x="82" y="50" width="20" height="4" rx="1.5" fill="#e0607a" />
      <rect x="82" y="57" width="14" height="2.4" rx="1.2" fill={p.ink3} />
    </svg>
  );
}

/** Miniatura do tema "Toasts": toalha xadrez, renda, folha creme, fatia de pão com manteiga. */
function ToastsPreview({ p, dark }: { p: Palette; dark: boolean }) {
  const blue = dark ? "rgba(112,142,222,.22)" : "rgba(88,124,206,.38)";
  const base = dark ? "#11172b" : "#fdfbf6";
  return (
    <svg viewBox="0 0 120 72" className="tp-prev" aria-hidden="true">
      <defs>
        <pattern id="tp-gingham" width="8" height="8" patternUnits="userSpaceOnUse">
          <rect width="8" height="8" fill={base} />
          <rect width="4" height="8" fill={blue} />
          <rect width="8" height="4" fill={blue} />
        </pattern>
      </defs>
      <rect width="120" height="72" fill="url(#tp-gingham)" />
      {Array.from({ length: 9 }, (_, i) => <circle key={i} cx="30" cy={4 + i * 8} r="2.6" fill={dark ? "#2c3b6b" : "#a9bde8"} />)}
      <circle cx="13" cy="11" r="6" fill="#fff" stroke="#3b5fb8" strokeWidth="1.2" />
      <rect x="5" y="22" width="19" height="6" rx="2" fill="#f3cf5a" />
      <rect x="5" y="31" width="19" height="6" rx="2" fill={p.surface} />
      <rect x="5" y="40" width="19" height="6" rx="2" fill={p.surface} />
      <rect x="36" y="4" width="80" height="64" rx="7" fill={p.bg} />
      <path d="M44 34 V20 Q44 10 55 10 Q62 6 76 6 Q90 6 97 10 Q108 10 108 20 V34 Q108 37 105 37 H47 Q44 37 44 34 Z" fill={dark ? "#3b2a1a" : "#f3d29a"} stroke={dark ? "#7a4520" : "#a8642c"} strokeWidth="2.4" />
      <rect x="70" y="8" width="11" height="6" rx="1.8" fill="#f6dc72" transform="rotate(-4 75 11)" />
      <rect x="52" y="20" width="30" height="5" rx="2" fill={p.ink} />
      <rect x="52" y="28" width="44" height="2.6" rx="1.3" fill={dark ? "#cdb08a" : "#6e4a2e"} opacity=".7" />
      <rect x="44" y="43" width="30" height="20" rx="3" fill={p.surface} stroke={p.line} strokeWidth=".8" />
      <rect x="47" y="47" width="18" height="1.4" fill={dark ? "#ff94a3" : "#b8283c"} opacity=".7" />
      <rect x="47" y="52" width="16" height="4" rx="1.5" fill="#2fb487" />
      <rect x="78" y="43" width="30" height="20" rx="3" fill={p.surface} stroke={p.line} strokeWidth=".8" />
      <rect x="81" y="47" width="18" height="1.4" fill={dark ? "#ff94a3" : "#b8283c"} opacity=".7" />
      <rect x="81" y="52" width="16" height="4" rx="1.5" fill="#e0607a" />
      <rect x="86" y="58" width="18" height="4" rx="2" fill="#d99550" />
    </svg>
  );
}

export function ThemePicker({ mode, value, onChange }: { mode: "system" | "light" | "dark"; value: string; onChange: (key: string) => void }) {
  const dark = useEffectiveDark(mode);
  return (
    <div className="tp-grid" role="radiogroup" aria-label="Tema de cores">
      {Object.entries(THEMES).map(([k, t]) => {
        const p = dark ? t.dark : t.light;
        const a = ACCENTS[t.accent] ?? ACCENTS.azul;
        const on = value === k;
        return (
          <button key={k} type="button" role="radio" aria-checked={on} className={`tp ${on ? "on" : ""}`} onClick={() => onChange(k)}>
            {t.skin === "toasts" ? <ToastsPreview p={p} dark={dark} /> : <Preview p={p} accent={dark ? a.dark : a.light} />}
            <span className="tp-txt">
              <strong>{t.name}{on && <LuCheck aria-hidden="true" />}</strong>
              <small>{t.description}</small>
            </span>
          </button>
        );
      })}
    </div>
  );
}
