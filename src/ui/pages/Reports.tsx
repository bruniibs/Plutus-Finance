import React, { useMemo, useState } from "react";
import { LuChevronDown, LuChevronRight, LuCircleAlert, LuCopy, LuDownload, LuLightbulb, LuPrinter, LuTrendingDown, LuTrendingUp } from "react-icons/lu";
import type { MonthKey } from "../../domain/types";
import { addMonthsToKey, formatMonth, formatMonthShort, monthKey, parseMonth, toISO } from "../../domain/dates";
import { activeInstallments, byCategory, bySource, futureCommitment, monthlySeries, monthsOf, netWorthSeries, previousPeriod, recurringReport, savingOpportunities, totalsFor, type Period } from "../../domain/reports";
import { centsToInput, formatBRL, sum } from "../../domain/money";
import { useApp } from "../../store/store";
import { IconDot } from "../icons";
import { BalanceLine, Donut, MonthBars, StackBars } from "../components/charts";
import { Badge, Button, Empty, Money, Panel, Segmented } from "../components/kit";
import { downloadText } from "../export";

type Preset = "this" | "last" | "3m" | "6m" | "12m" | "year" | "custom";
const PRESETS: { value: Preset; label: string }[] = [
  { value: "this", label: "Este mês" }, { value: "last", label: "Mês passado" }, { value: "3m", label: "3 meses" },
  { value: "6m", label: "6 meses" }, { value: "12m", label: "12 meses" }, { value: "year", label: "Este ano" }, { value: "custom", label: "Personalizado" },
];

function periodFor(p: Preset, cur: MonthKey, custom: Period): Period {
  switch (p) {
    case "this": return { from: cur, to: cur };
    case "last": { const m = addMonthsToKey(cur, -1); return { from: m, to: m }; }
    case "3m": return { from: addMonthsToKey(cur, -2), to: cur };
    case "6m": return { from: addMonthsToKey(cur, -5), to: cur };
    case "12m": return { from: addMonthsToKey(cur, -11), to: cur };
    case "year": return { from: `${cur.slice(0, 4)}-01`, to: cur };
    default: return custom.from <= custom.to ? custom : { from: custom.to, to: custom.from };
  }
}

const periodLabel = (p: Period) => (p.from === p.to ? formatMonth(p.from) : `${formatMonthShort(p.from)} a ${formatMonthShort(p.to)}`);
const pct = (x: number | null) => (x == null ? "—" : `${x > 0 ? "+" : ""}${Math.round(x * 100)}%`);

const SECTIONS = [
  ["resumo", "Resumo"], ["categorias", "Categorias"], ["evolucao", "Evolução"], ["comparar", "Comparar meses"],
  ["origem", "Contas e cartões"], ["fixos", "Recorrentes e parcelas"], ["futuro", "Comprometimento futuro"], ["patrimonio", "Patrimônio"],
] as const;

export function Reports() {
  const { state, today, notify } = useApp();
  const cur = monthKey(today);
  const [preset, setPreset] = useState<Preset>("6m");
  const [custom, setCustom] = useState<Period>({ from: addMonthsToKey(cur, -2), to: cur });
  const [kind, setKind] = useState<"expense" | "income">("expense");
  const [open, setOpen] = useState<string | null>(null);
  const period = periodFor(preset, cur, custom);
  const months = useMemo(() => monthsOf(period), [period.from, period.to]);
  const prev = previousPeriod(period);
  const [cmpA, setCmpA] = useState<MonthKey | null>(null);
  const [cmpB, setCmpB] = useState<MonthKey | null>(null);
  const A = cmpA ?? addMonthsToKey(period.to, -1), B = cmpB ?? period.to;

  const d = useMemo(() => {
    const totals = totalsFor(state, months);
    const prevTotals = totalsFor(state, monthsOf(prev));
    const series = monthlySeries(state, months);
    const cats = byCategory(state, period, kind);
    const expCats = kind === "expense" ? cats : byCategory(state, period, "expense");
    const sources = bySource(state, months);
    const rec = recurringReport(state, months);
    const inst = activeInstallments(state, today);
    const future = futureCommitment(state, today, 12);
    const worth = netWorthSeries(state, monthsOf({ from: period.from, to: period.to > cur ? cur : period.to }));
    const tips = savingOpportunities(state, period, today);
    const cmp = (() => {
      const a = byCategory(state, { from: A, to: A }), b = byCategory(state, { from: B, to: B });
      const ids = new Set([...a, ...b].map((c) => c.id));
      return [...ids].map((id) => {
        const ca = a.find((c) => c.id === id), cb = b.find((c) => c.id === id);
        const va = ca?.value ?? 0, vb = cb?.value ?? 0;
        return { id, name: (ca ?? cb)!.name, color: (ca ?? cb)!.color, icon: (ca ?? cb)!.icon, a: va, b: vb, diff: vb - va };
      }).sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff));
    })();
    return { totals, prevTotals, series, cats, expCats, sources, rec, inst, future, worth, tips, cmp };
  }, [state, months, period.from, period.to, kind, today, A, B]);

  const { totals, prevTotals, series } = d;
  const inc = totals.income + totals.incomePending, exp = totals.expense + totals.expensePending;
  const pInc = prevTotals.income + prevTotals.incomePending, pExp = prevTotals.expense + prevTotals.expensePending;
  const n = months.length;
  const avgSaved = Math.round(totals.net / n);
  const catTotal = sum(d.cats.map((c) => c.value));
  const increased = d.expCats.filter((c) => c.delta != null && c.delta > 0.1).sort((a, b) => b.value - b.prev - (a.value - a.prev)).slice(0, 3);
  const worthFirst = d.worth[0]?.net ?? 0, worthLast = d.worth[d.worth.length - 1]?.net ?? 0;

  const csv = () => {
    const L: string[] = [];
    const r = (...cols: (string | number)[]) => L.push(cols.map((c) => (/[;"\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(";"));
    r(`Relatório Plutus — ${periodLabel(period)}`);
    r("");
    r("Mês", "Receitas", "Despesas", "Resultado");
    for (const p of series) r(formatMonth(p.month), centsToInput(p.income), centsToInput(p.expense), centsToInput(p.net));
    r("Total", centsToInput(inc), centsToInput(exp), centsToInput(totals.net));
    r("");
    r(kind === "expense" ? "Despesas por categoria" : "Receitas por categoria", "Valor", "% do total", "Período anterior", "Variação");
    for (const c of d.cats) {
      r(c.name, centsToInput(c.value), Math.round(c.share * 100) + "%", centsToInput(c.prev), pct(c.delta));
      for (const s of c.subs) r(`  ${s.name}`, centsToInput(s.value));
    }
    r("");
    r("Origem", "Tipo", "Saídas", "Entradas");
    for (const s of d.sources) r(s.name, s.kind === "card" ? "Cartão" : "Conta", centsToInput(s.out), centsToInput(s.in));
    r("");
    r("Patrimônio (fim do mês)", "Contas", "Investimentos", "Dívida de cartão", "Patrimônio");
    for (const w of d.worth) r(formatMonth(w.month), centsToInput(w.assets), centsToInput(w.investments), centsToInput(w.cardDebt), centsToInput(w.net));
    return "﻿" + L.join("\n");
  };
  const copy = async () => { try { await navigator.clipboard.writeText(csv()); notify("Relatório copiado (CSV)."); } catch { notify("Não foi possível copiar aqui.", "error"); } };
  const go = (id: string) => document.getElementById(`rel-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const toMonthISO = (m: MonthKey) => { const { y, m: mm } = parseMonth(m); return toISO(y, mm, 1); };

  return (
    <div className="page reports">
      <header className="page-h">
        <div><p className="eyebrow">Análises · {periodLabel(period)}</p><h1>Relatórios</h1></div>
        <div className="h-actions no-print">
          <Button variant="soft" icon={<LuDownload />} onClick={() => downloadText(`plutus-relatorio-${period.from}_${period.to}.csv`, csv())}>CSV</Button>
          <Button variant="soft" icon={<LuCopy />} onClick={copy}>Copiar</Button>
          <Button variant="soft" icon={<LuPrinter />} onClick={() => { try { window.print(); } catch { notify("A impressão não está disponível aqui.", "error"); } }}>PDF / imprimir</Button>
        </div>
      </header>

      <div className="toolbar no-print">
        <div className="seg-scroll"><Segmented label="Período" value={preset} onChange={setPreset} options={PRESETS} /></div>
        {preset === "custom" && (
          <div className="month-range">
            <label>De <input type="month" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom({ ...custom, from: e.target.value })} /></label>
            <label>até <input type="month" value={custom.to} onChange={(e) => e.target.value && setCustom({ ...custom, to: e.target.value })} /></label>
          </div>
        )}
      </div>
      <nav className="rel-nav scroll no-print" aria-label="Seções">
        {SECTIONS.map(([id, label]) => <button key={id} className="chip" onClick={() => go(id)}>{label}</button>)}
      </nav>

      {/* RESUMO */}
      <section id="rel-resumo" className="rel-sec">
        <div className="kpis k4">
          <div><small>Receitas</small><Money cents={inc} tone="in" className="n2" /><Delta now={inc} before={pInc} good="up" /></div>
          <div><small>Despesas</small><Money cents={exp} tone="out" className="n2" /><Delta now={exp} before={pExp} good="down" /></div>
          <div><small>Resultado</small><Money cents={totals.net} tone="auto" sign className="n2" /><span className="kpi-sub">{totals.savingsRate != null ? `${Math.round(totals.savingsRate * 100)}% das receitas` : "sem receitas"}</span></div>
          <div><small>{n > 1 ? "Guardou por mês (média)" : "Guardou no mês"}</small><Money cents={avgSaved} tone="auto" className="n2" /><span className="kpi-sub">{totals.expensePending || totals.incomePending ? "inclui o que ainda está previsto" : "tudo já realizado"}</span></div>
        </div>
        <div className="rel-answers">
          <Panel title="Onde estou gastando mais">
            {d.expCats.length === 0 ? <p className="hint">Sem despesas no período.</p> : (
              <ol className="answers">{d.expCats.slice(0, 3).map((c) => <li key={c.id}><IconDot name={c.icon} color={c.color} size={26} /><span>{c.name}</span><Money cents={c.value} /><small>{Math.round(c.share * 100)}%</small></li>)}</ol>
            )}
          </Panel>
          <Panel title="O que aumentou">
            {increased.length === 0 ? <p className="hint">Nenhuma categoria subiu mais de 10% em relação a {periodLabel(prev)}.</p> : (
              <ol className="answers">{increased.map((c) => <li key={c.id}><IconDot name={c.icon} color={c.color} size={26} /><span>{c.name}</span><b className="t-out">+{formatBRL(c.value - c.prev)}</b><small>{pct(c.delta)}</small></li>)}</ol>
            )}
          </Panel>
          <Panel title="Onde dá para economizar">
            {d.tips.length === 0 ? <p className="hint">Nada fora do padrão neste período.</p> : (
              <ul className="tips">{d.tips.map((t, i) => <li key={i} className={`ins-${t.tone}`}>{t.tone === "warn" ? <LuCircleAlert /> : <LuLightbulb />}<span>{t.text}</span></li>)}</ul>
            )}
          </Panel>
        </div>
      </section>

      {/* CATEGORIAS */}
      <section id="rel-categorias" className="rel-sec">
        <Panel title="Por categoria" action={<Segmented label="Tipo" value={kind} onChange={setKind} options={[{ value: "expense", label: "Despesas" }, { value: "income", label: "Receitas" }]} />}>
          {d.cats.length === 0 ? <Empty title="Nada no período" /> : (
            <div className="cat-rep">
              <Donut slices={d.cats.map((c) => ({ key: c.id, label: c.name, value: c.value, color: c.color }))} centerLabel={kind === "expense" ? "Despesas" : "Receitas"} size={200} />
              <div className="scroll grow">
                <table className="ftable">
                  <thead><tr><th>Categoria</th><th className="num">Valor</th><th className="num">%</th><th className="num">Anterior</th><th className="num">Variação</th></tr></thead>
                  <tbody>
                    {d.cats.map((c) => (
                      <React.Fragment key={c.id}>
                        <tr className={c.subs.length ? "clickable" : ""} onClick={() => c.subs.length && setOpen(open === c.id ? null : c.id)}>
                          <td><span className="cat-cell">{c.subs.length ? (open === c.id ? <LuChevronDown /> : <LuChevronRight />) : <i className="sp" />}<IconDot name={c.icon} color={c.color} size={24} />{c.name}</span></td>
                          <td className="num"><Money cents={c.value} /></td>
                          <td className="num"><span className="share"><i style={{ width: `${c.share * 100}%`, background: c.color }} />{Math.round(c.share * 100)}%</span></td>
                          <td className="num"><Money cents={c.prev} tone="muted" /></td>
                          <td className={`num ${c.delta == null ? "" : (c.delta > 0) === (kind === "expense") ? "t-out" : "t-in"}`}>{pct(c.delta)}</td>
                        </tr>
                        {open === c.id && c.subs.map((s) => (
                          <tr key={s.id} className="sub-row"><td><span className="cat-cell sub">{s.name}</span></td><td className="num"><Money cents={s.value} /></td><td className="num">{Math.round((s.value / catTotal) * 100)}%</td><td /><td /></tr>
                        ))}
                      </React.Fragment>
                    ))}
                  </tbody>
                  <tfoot><tr><td>Total</td><td className="num"><Money cents={catTotal} /></td><td /><td className="num"><Money cents={sum(d.cats.map((c) => c.prev))} tone="muted" /></td><td /></tr></tfoot>
                </table>
              </div>
            </div>
          )}
          <p className="hint">“Anterior” é {periodLabel(prev)} — o mesmo número de meses imediatamente antes.</p>
        </Panel>
      </section>

      {/* EVOLUÇÃO */}
      <section id="rel-evolucao" className="rel-sec">
        <Panel title="Receitas x despesas por mês" action={<span className="legend"><i className="lg-in" />Receitas <i className="lg-out" />Despesas</span>}>
          {n < 2 ? <p className="hint">Escolha um período com mais de um mês para ver a evolução.</p> : <MonthBars data={series} height={240} />}
          <div className="scroll">
            <table className="ftable compact">
              <thead><tr><th>Mês</th><th className="num">Receitas</th><th className="num">Despesas</th><th className="num">Resultado</th><th className="num">Guardou</th></tr></thead>
              <tbody>{series.map((p) => (
                <tr key={p.month}><td className="cap">{formatMonth(p.month)}</td><td className="num"><Money cents={p.income} tone="in" /></td><td className="num"><Money cents={p.expense} tone="out" /></td><td className="num"><Money cents={p.net} tone="auto" sign /></td><td className="num">{p.income > 0 ? `${Math.round((p.net / p.income) * 100)}%` : "—"}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </Panel>
      </section>

      {/* COMPARAR */}
      <section id="rel-comparar" className="rel-sec">
        <Panel title="Comparar dois meses" action={<div className="month-range">
          <input type="month" aria-label="Primeiro mês" value={A} onChange={(e) => e.target.value && setCmpA(e.target.value)} />
          <span>×</span>
          <input type="month" aria-label="Segundo mês" value={B} onChange={(e) => e.target.value && setCmpB(e.target.value)} />
        </div>}>
          {(() => {
            const ta = totalsFor(state, [A]), tb = totalsFor(state, [B]);
            const ea = ta.expense + ta.expensePending, eb = tb.expense + tb.expensePending;
            const ia = ta.income + ta.incomePending, ib = tb.income + tb.incomePending;
            return (
              <div className="scroll">
                <table className="ftable compact">
                  <thead><tr><th /><th className="num cap">{formatMonthShort(A)}</th><th className="num cap">{formatMonthShort(B)}</th><th className="num">Diferença</th></tr></thead>
                  <tbody>
                    <tr className="strong"><td>Receitas</td><td className="num"><Money cents={ia} /></td><td className="num"><Money cents={ib} /></td><td className={`num ${ib >= ia ? "t-in" : "t-out"}`}>{ib - ia >= 0 ? "+" : ""}{formatBRL(ib - ia)}</td></tr>
                    <tr className="strong"><td>Despesas</td><td className="num"><Money cents={ea} /></td><td className="num"><Money cents={eb} /></td><td className={`num ${eb <= ea ? "t-in" : "t-out"}`}>{eb - ea >= 0 ? "+" : ""}{formatBRL(eb - ea)}</td></tr>
                    {d.cmp.map((c) => (
                      <tr key={c.id}><td><span className="cat-cell"><IconDot name={c.icon} color={c.color} size={22} />{c.name}</span></td><td className="num"><Money cents={c.a} tone="muted" /></td><td className="num"><Money cents={c.b} tone="muted" /></td><td className={`num ${c.diff > 0 ? "t-out" : c.diff < 0 ? "t-in" : ""}`}>{c.diff > 0 ? "+" : ""}{formatBRL(c.diff)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </Panel>
      </section>

      {/* ORIGEM */}
      <section id="rel-origem" className="rel-sec">
        <Panel title="Gastos por conta e por cartão">
          {d.sources.length === 0 ? <Empty title="Nada no período" /> : (
            <ul className="hbars">
              {d.sources.map((s) => {
                const max = Math.max(1, ...d.sources.map((x) => x.out));
                return (
                  <li key={s.kind + s.id}>
                    <span className="hb-name"><IconDot name={s.kind === "card" ? "card" : "landmark"} color={s.color} size={26} />{s.name}<Badge tone={s.kind === "card" ? "accent" : "muted"}>{s.kind === "card" ? "cartão" : "conta"}</Badge></span>
                    <span className="hb-bar"><i style={{ width: `${(s.out / max) * 100}%`, background: s.color }} /></span>
                    <span className="hb-val"><Money cents={s.out} />{s.in > 0 && <small>entrou <Money cents={s.in} tone="in" /></small>}</span>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="hint">Conta: despesas pagas por ela. Cartão: compras nas faturas do período (menos estornos). Transferências e pagamentos de fatura não entram.</p>
        </Panel>
      </section>

      {/* RECORRENTES E PARCELAS */}
      <section id="rel-fixos" className="rel-sec two">
        <Panel title="Despesas recorrentes">
          <div className="mini-kpis">
            <div><small>No período</small><Money cents={d.rec.recurringExpense} className="n2" /><span className="kpi-sub">{Math.round(d.rec.share * 100)}% das despesas</span></div>
            <div><small>Assinaturas hoje</small><Money cents={d.rec.subscriptionsMonthly} className="n2" /><span className="kpi-sub">por mês</span></div>
          </div>
          {d.rec.items.length === 0 ? <p className="hint">Nenhuma despesa recorrente lançada no período.</p> : (
            <ul className="rows">{d.rec.items.slice(0, 8).map((i) => (
              <li key={i.id} className="row"><div className="row-main"><strong>{i.name}</strong>{i.subscription && <small>assinatura</small>}</div><Money cents={i.value} /></li>
            ))}</ul>
          )}
        </Panel>
        <Panel title="Compras parceladas em andamento">
          {d.inst.length === 0 ? <p className="hint">Nenhuma parcela futura.</p> : (
            <>
              <div className="mini-kpis"><div><small>Ainda a pagar</small><Money cents={sum(d.inst.map((i) => i.remaining))} className="n2" /><span className="kpi-sub">{d.inst.length} compras</span></div></div>
              <ul className="rows">{d.inst.map((i) => {
                const card = state.cards.find((c) => c.id === i.cardId);
                return (
                  <li key={i.groupId} className="row">
                    <div className="row-main"><strong>{i.description}</strong><small>{card?.nickname || card?.name} · {i.paidCount}/{i.count} pagas · termina em {formatMonthShort(i.lastInvoice)}</small></div>
                    <div className="row-end"><Money cents={i.remaining} /><small className="eq">de {formatBRL(i.total)}</small></div>
                  </li>
                );
              })}</ul>
            </>
          )}
        </Panel>
      </section>

      {/* FUTURO */}
      <section id="rel-futuro" className="rel-sec">
        <Panel title="Comprometimento dos próximos 12 meses" action={<span className="legend"><i style={{ background: "var(--lav)" }} />Parcelas <i style={{ background: "var(--accent)" }} />Recorrências <i style={{ background: "var(--warn)" }} />Outras pendentes</span>}>
          <StackBars data={d.future.map((f) => ({ label: formatMonthShort(f.month), values: [f.installments, f.recurring, f.pending] }))}
            series={[{ name: "Parcelas", color: "var(--lav)" }, { name: "Recorrências", color: "var(--accent)" }, { name: "Outras pendentes", color: "var(--warn)" }]} height={240} />
          <p className="hint">O que cada mês já tem de despesa assumida: parcelas no cartão, contas fixas e assinaturas, e o que está lançado como a pagar. Gastos do dia a dia ainda não lançados não aparecem aqui.</p>
        </Panel>
      </section>

      {/* PATRIMÔNIO */}
      <section id="rel-patrimonio" className="rel-sec">
        <Panel title="Evolução do patrimônio financeiro">
          {d.worth.length === 0 ? <p className="hint">Período no futuro.</p> : (
            <>
              <div className="mini-kpis">
                <div><small>No início ({formatMonthShort(d.worth[0].month)})</small><Money cents={worthFirst} className="n2" /></div>
                <div><small>No fim ({formatMonthShort(d.worth[d.worth.length - 1].month)})</small><Money cents={worthLast} className="n2" /></div>
                <div><small>Variação</small><Money cents={worthLast - worthFirst} tone="auto" sign className="n2" /></div>
              </div>
              {d.worth.length > 1 && <BalanceLine data={d.worth.map((w) => ({ date: toMonthISO(w.month), balance: w.net }))} height={220} markToday={false} step={false} fmtX={(iso) => formatMonthShort(iso.slice(0, 7))} />}
              <p className="hint">Patrimônio = saldo de todas as contas (inclusive reservas) − o que está devido no cartão, no último dia de cada mês. Considera os saldos iniciais desde o começo.</p>
            </>
          )}
        </Panel>
      </section>
    </div>
  );
}

function Delta({ now, before, good }: { now: number; before: number; good: "up" | "down" }) {
  if (!before) return <span className="kpi-sub">sem período anterior para comparar</span>;
  const d = (now - before) / before;
  const ok = good === "up" ? d >= 0 : d <= 0;
  return <span className={`kpi-sub delta ${ok ? "t-in" : "t-out"}`}>{d >= 0 ? <LuTrendingUp /> : <LuTrendingDown />} {pct(d)} vs período anterior</span>;
}
