import React, { useEffect, useRef, useState } from "react";
import { formatBRL, formatBRLCompact } from "../../domain/money";
import { formatDayShort, formatMonthShort, formatMonth } from "../../domain/dates";
import { useStore } from "../../store/store";

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

const useHidden = () => !!useStore().state?.settings.hideValues;
const money = (c: number, hidden: boolean) => (hidden ? "R$ •••" : formatBRL(c));

/** Saldo projetado dia a dia. Área abaixo de zero fica marcada. */
export function BalanceLine({ data, height = 220, markToday = true, fmtX = formatDayShort, step: stepMode = true }: { data: { date: string; balance: number }[]; height?: number; markToday?: boolean; fmtX?: (d: string) => string; step?: boolean }) {
  const [ref, { w }] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const hidden = useHidden();
  const h = height;
  const pad = { l: w < 520 ? 8 : 64, r: 12, t: 16, b: 26 };
  const vals = data.map((d) => d.balance);
  let min = Math.min(0, ...vals), max = Math.max(0, ...vals);
  if (max === min) max = min + 10000;
  const span = max - min;
  min -= span * 0.08; max += span * 0.08;
  const X = (i: number) => pad.l + (i / Math.max(1, data.length - 1)) * (w - pad.l - pad.r);
  const Y = (v: number) => pad.t + (1 - (v - min) / (max - min)) * (h - pad.t - pad.b);
  // degraus: o saldo muda num dia e fica até o próximo evento
  const path = stepMode ? data.map((d, i) => `${i ? `H${X(i)}V` : `M${X(i)},`}${Y(d.balance)}`).join("") : data.map((d, i) => `${i ? "L" : "M"}${X(i)},${Y(d.balance)}`).join("");
  const area = `${path}V${Y(min)}H${X(0)}Z`;
  const ticks = [max, (max + min) / 2, min].map((v) => Math.round(v / 1000) * 1000);
  const step = Math.max(1, Math.ceil(data.length / (w < 520 ? 4 : 7)));
  const onMove = (e: React.PointerEvent) => {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left - pad.l) / (w - pad.l - pad.r)) * (data.length - 1));
    setHover(Math.max(0, Math.min(data.length - 1, i)));
  };
  const hv = hover != null ? data[hover] : null;
  return (
    <div className="chart" ref={ref} style={{ height: h }}>
      {w > 0 && data.length > 0 && (
        <svg width={w} height={h} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label="Saldo projetado">
          <defs>
            <linearGradient id="bl-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="var(--accent)" stopOpacity=".22" />
              <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
            </linearGradient>
            <clipPath id="bl-neg"><rect x="0" y={Y(0)} width={w} height={Math.max(0, h - Y(0))} /></clipPath>
          </defs>
          {w >= 520 && ticks.map((t, i) => (
            <g key={i}>
              <line x1={pad.l} x2={w - pad.r} y1={Y(t)} y2={Y(t)} className="grid" />
              <text x={pad.l - 8} y={Y(t) + 4} textAnchor="end" className="axis">{hidden ? "•••" : formatBRLCompact(t)}</text>
            </g>
          ))}
          <line x1={pad.l} x2={w - pad.r} y1={Y(0)} y2={Y(0)} className="zero" />
          <path d={area} fill="url(#bl-fill)" />
          <path d={path} className="line" />
          <path d={path} className="line neg" clipPath="url(#bl-neg)" />
          {data.map((d, i) => i % step === 0 && (
            <text key={d.date} x={X(i)} y={h - 6} textAnchor={i === 0 ? "start" : "middle"} className="axis">{fmtX(d.date)}</text>
          ))}
          {markToday && <circle cx={X(0)} cy={Y(data[0].balance)} r={4} className="dot" />}
          {hv && (
            <g>
              <line x1={X(hover!)} x2={X(hover!)} y1={pad.t} y2={h - pad.b} className="cursor" />
              <circle cx={X(hover!)} cy={Y(hv.balance)} r={5} className={`dot ${hv.balance < 0 ? "neg" : ""}`} />
            </g>
          )}
        </svg>
      )}
      {hv && (
        <div className="tip" style={{ left: Math.min(Math.max(X(hover!), 70), w - 70) }}>
          <small>{fmtX(hv.date)}</small>
          <strong className={hv.balance < 0 ? "t-out" : ""}>{money(hv.balance, hidden)}</strong>
        </div>
      )}
    </div>
  );
}

export interface Slice { key: string; label: string; value: number; color: string }

/** Rosca com valor exato ao passar o mouse / tocar. */
export function Donut({ slices, size = 180, centerLabel }: { slices: Slice[]; size?: number; centerLabel: string }) {
  const [active, setActive] = useState<string | null>(null);
  const hidden = useHidden();
  const total = slices.reduce((a, s) => a + s.value, 0);
  const r = size / 2 - 14, c = 2 * Math.PI * r;
  let acc = 0;
  const act = slices.find((s) => s.key === active);
  return (
    <div className="donut" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Gastos por categoria">
        <circle cx={size / 2} cy={size / 2} r={r} className="donut-bg" />
        {total > 0 && slices.map((s) => {
          const len = (s.value / total) * c;
          const gap = slices.length > 1 ? Math.min(3, len / 3) : 0;
          const el = (
            <circle key={s.key} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={s.color}
              strokeWidth={active === s.key ? 20 : 15} strokeDasharray={`${Math.max(0, len - gap)} ${c}`} strokeDashoffset={-acc}
              transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: "stroke-width .15s", cursor: "pointer" }}
              onPointerEnter={() => setActive(s.key)} onPointerLeave={() => setActive(null)} onClick={() => setActive(active === s.key ? null : s.key)} />
          );
          acc += len;
          return el;
        })}
      </svg>
      <div className="donut-c">
        <small>{act ? act.label : centerLabel}</small>
        <strong>{money(act ? act.value : total, hidden)}</strong>
        {act && <small>{Math.round((act.value / total) * 100)}%</small>}
      </div>
    </div>
  );
}

/** Receitas x despesas por mês. */
export function MonthBars({ data, height = 200 }: { data: { month: string; income: number; expense: number }[]; height?: number }) {
  const [ref, { w }] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const hidden = useHidden();
  const h = height, pb = 24, pt = 8;
  const max = Math.max(1, ...data.flatMap((d) => [d.income, d.expense]));
  const gw = w / Math.max(1, data.length);
  const bw = Math.min(22, gw / 3.2);
  const Y = (v: number) => (v / max) * (h - pb - pt);
  const hv = hover != null ? data[hover] : null;
  return (
    <div className="chart" ref={ref} style={{ height: h }}>
      {w > 0 && (
        <svg width={w} height={h} role="img" aria-label="Receitas e despesas por mês" onPointerLeave={() => setHover(null)}>
          <line x1={0} x2={w} y1={h - pb} y2={h - pb} className="grid" />
          {data.map((d, i) => {
            const cx = gw * i + gw / 2;
            return (
              <g key={d.month} onPointerEnter={() => setHover(i)} onClick={() => setHover(i)} style={{ cursor: "pointer" }}>
                <rect x={gw * i} y={0} width={gw} height={h} fill="transparent" />
                {hover === i && <rect x={gw * i + 4} y={pt} width={gw - 8} height={h - pb - pt} rx={8} className="bar-hl" />}
                <rect x={cx - bw - 2} y={h - pb - Y(d.income)} width={bw} height={Y(d.income)} rx={4} className="bar-in" />
                <rect x={cx + 2} y={h - pb - Y(d.expense)} width={bw} height={Y(d.expense)} rx={4} className="bar-out" />
                <text x={cx} y={h - 6} textAnchor="middle" className="axis">{formatMonthShort(d.month)}</text>
              </g>
            );
          })}
        </svg>
      )}
      {hv && (
        <div className="tip" style={{ left: Math.min(Math.max(gw * hover! + gw / 2, 80), w - 80), top: 4 }}>
          <small>{formatMonth(hv.month)}</small>
          <span className="t-in">Receitas {money(hv.income, hidden)}</span>
          <span className="t-out">Despesas {money(hv.expense, hidden)}</span>
          <span>Saldo {money(hv.income - hv.expense, hidden)}</span>
        </div>
      )}
    </div>
  );
}

/**
 * Ritmo do orçamento: gasto acumulado no mês x ritmo ideal (linear até o limite) x limite.
 * `upTo` corta a linha de gasto no dia de hoje (mês atual).
 */
export function PaceChart({ data, limit, upTo, height = 220 }: { data: { day: number; total: number }[]; limit: number; upTo: number | null; height?: number }) {
  const [ref, { w }] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const hidden = useHidden();
  const h = height;
  const pad = { l: w < 520 ? 8 : 64, r: 14, t: 14, b: 26 };
  const n = data.length;
  const shown = upTo ? data.slice(0, upTo) : data;
  const max = Math.max(limit, ...shown.map((d) => d.total), 1) * 1.08;
  const X = (day: number) => pad.l + ((day - 1) / Math.max(1, n - 1)) * (w - pad.l - pad.r);
  const Y = (v: number) => pad.t + (1 - v / max) * (h - pad.t - pad.b);
  const path = shown.map((d, i) => `${i ? "L" : "M"}${X(d.day)},${Y(d.total)}`).join("");
  const over = shown.length && shown[shown.length - 1].total > limit;
  const onMove = (e: React.PointerEvent) => {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const day = Math.round(((e.clientX - r.left - pad.l) / (w - pad.l - pad.r)) * (n - 1)) + 1;
    setHover(Math.max(1, Math.min(shown.length || 1, day)));
  };
  const hv = hover != null ? shown[hover - 1] : null;
  return (
    <div className="chart" ref={ref} style={{ height: h }}>
      {w > 0 && (
        <svg width={w} height={h} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label="Ritmo de gastos do orçamento">
          {w >= 520 && [0, limit / 2, limit].map((t, i) => (
            <text key={i} x={pad.l - 8} y={Y(t) + 4} textAnchor="end" className="axis">{hidden ? "•••" : formatBRLCompact(t)}</text>
          ))}
          <line x1={pad.l} x2={w - pad.r} y1={Y(0)} y2={Y(0)} className="grid" />
          <line x1={pad.l} x2={w - pad.r} y1={Y(limit)} y2={Y(limit)} className="limit-line" />
          <text x={w - pad.r} y={Y(limit) - 6} textAnchor="end" className="axis strong">limite</text>
          <line x1={X(1)} y1={Y(0)} x2={X(n)} y2={Y(limit)} className="pace-line" />
          <path d={`${path}V${Y(0)}H${X(1)}Z`} className={`pace-area ${over ? "neg" : ""}`} />
          <path d={path} className={`line ${over ? "neg" : ""}`} />
          {[1, Math.ceil(n / 3), Math.ceil((2 * n) / 3), n].map((d) => (
            <text key={d} x={X(d)} y={h - 6} textAnchor={d === 1 ? "start" : d === n ? "end" : "middle"} className="axis">dia {d}</text>
          ))}
          {hv && (
            <g>
              <line x1={X(hv.day)} x2={X(hv.day)} y1={pad.t} y2={h - pad.b} className="cursor" />
              <circle cx={X(hv.day)} cy={Y(hv.total)} r={5} className={`dot ${hv.total > (limit * hv.day) / n ? "neg" : ""}`} />
            </g>
          )}
        </svg>
      )}
      {hv && (
        <div className="tip" style={{ left: Math.min(Math.max(X(hv.day), 80), w - 80) }}>
          <small>Dia {hv.day}</small>
          <strong>{money(hv.total, hidden)}</strong>
          <span>Ritmo ideal {money(Math.round((limit * hv.day) / n), hidden)}</span>
        </div>
      )}
    </div>
  );
}

/** Barras empilhadas por mês (ex.: comprometimento futuro). */
export function StackBars({ data, series, height = 220 }: { data: { label: string; values: number[] }[]; series: { name: string; color: string }[]; height?: number }) {
  const [ref, { w }] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const hidden = useHidden();
  const h = height, pb = 24, pt = 8;
  const max = Math.max(1, ...data.map((d) => d.values.reduce((a, b) => a + b, 0)));
  const gw = w / Math.max(1, data.length);
  const bw = Math.min(34, gw * 0.6);
  const H = (v: number) => (v / max) * (h - pb - pt);
  const hv = hover != null ? data[hover] : null;
  return (
    <div className="chart" ref={ref} style={{ height: h }}>
      {w > 0 && (
        <svg width={w} height={h} role="img" aria-label="Barras empilhadas" onPointerLeave={() => setHover(null)}>
          <line x1={0} x2={w} y1={h - pb} y2={h - pb} className="grid" />
          {data.map((d, i) => {
            const cx = gw * i + gw / 2;
            let y = h - pb;
            return (
              <g key={d.label} onPointerEnter={() => setHover(i)} onClick={() => setHover(i)} style={{ cursor: "pointer" }}>
                <rect x={gw * i} y={0} width={gw} height={h} fill="transparent" />
                {hover === i && <rect x={gw * i + 3} y={pt} width={gw - 6} height={h - pb - pt} rx={8} className="bar-hl" />}
                {d.values.map((v, k) => {
                  const hh = H(v);
                  y -= hh;
                  return hh > 0 ? <rect key={k} x={cx - bw / 2} y={y} width={bw} height={Math.max(0, hh - 1)} rx={3} fill={series[k].color} /> : null;
                })}
                {(w >= 520 || i % 2 === 0) && <text x={cx} y={h - 6} textAnchor="middle" className="axis">{d.label}</text>}
              </g>
            );
          })}
        </svg>
      )}
      {hv && (
        <div className="tip" style={{ left: Math.min(Math.max(gw * hover! + gw / 2, 90), w - 90), top: 4 }}>
          <small>{hv.label}</small>
          {series.map((s, k) => <span key={s.name}>{s.name} {money(hv.values[k], hidden)}</span>)}
          <strong>Total {money(hv.values.reduce((a, b) => a + b, 0), hidden)}</strong>
        </div>
      )}
    </div>
  );
}
