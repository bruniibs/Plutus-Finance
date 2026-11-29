import React, { useMemo, useState } from "react";
import { LuChevronLeft, LuChevronRight, LuCircleAlert, LuCreditCard, LuPlus, LuRepeat } from "react-icons/lu";
import type { AppState, ISODate } from "../../domain/types";
import { addDays, addMonthsToKey, formatDate, formatDayShort, formatMonth, monthKey, parseISO, parseMonth, toISO, weekdayName } from "../../domain/dates";
import { calendarEvents, monthGrid, totalsByDay, weekStart, type CalEvent, type CalKind, type DayTotals } from "../../domain/calendar";
import { projectCashflow } from "../../domain/cashflow";
import { effectiveStatus } from "../../domain/ledger";
import { formatBRL, formatBRLCompact, sum } from "../../domain/money";
import * as A from "../../store/actions";
import { useApp } from "../../store/store";
import { useUI } from "../ui";
import { IconDot } from "../icons";
import { Badge, Button, Empty, IconButton, Money, Panel, Segmented } from "../components/kit";
import { go } from "../router";

type View = "mes" | "semana" | "dia";
type Filter = "in" | "out" | "invoice" | "card" | "transfer";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "in", label: "Entradas" }, { id: "out", label: "Saídas" }, { id: "invoice", label: "Faturas" },
  { id: "card", label: "Compras no cartão" }, { id: "transfer", label: "Transferências" },
];
const WD = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

const filterOf = (e: CalEvent): Filter =>
  e.kind === "income" ? "in" : e.kind === "invoice" ? "invoice" : e.kind === "card" ? "card" : e.kind === "transfer" || e.kind === "card_payment" ? "transfer" : "out";

function done(s: AppState, e: CalEvent, today: ISODate): AppState {
  if (e.id.startsWith("rec:")) {
    const [, id, date] = e.id.split(":");
    return A.payOccurrence(s, id, date, today);
  }
  return A.setPaid(s, e.txId!, true, today);
}

function EventRow({ e }: { e: CalEvent }) {
  const { state, today, run } = useApp();
  const ui = useUI();
  const cat = e.categoryId ? state.categories.find((c) => c.id === e.categoryId) : undefined;
  const card = e.cardId ? state.cards.find((c) => c.id === e.cardId) : undefined;
  const icon = e.kind === "invoice" || e.kind === "card_payment" ? "card" : e.kind === "transfer" ? "repeat" : cat?.icon ?? (e.kind === "income" ? "plus" : "tag");
  const color = e.kind === "invoice" ? card?.color ?? "#8b74f0" : e.kind === "transfer" || e.kind === "card_payment" ? "#8a90a8" : cat?.color ?? "#9aa0b4";
  const sub = e.kind === "invoice"
    ? `${e.remaining && e.remaining > 0 ? `falta ${formatBRL(e.remaining)}` : "paga"}${e.installmentsCount ? ` · ${e.installmentsCount} parcelas` : ""}${e.status === "virtual" ? " · inclui recorrências" : ""}`
    : e.kind === "card" ? `${e.detail} · sai na fatura`
    : e.kind === "card_payment" ? "Pagamento de fatura" : e.kind === "transfer" ? "Transferência"
    : `${cat?.name ?? "Sem categoria"}${e.detail ? ` · ${e.detail}` : ""}`;
  const open = () => {
    if (e.kind === "invoice" && e.cardId) go("cartoes", e.cardId);
    else if (e.txId) ui.openTx({ txId: e.txId });
  };
  const clickable = !!e.txId || e.kind === "invoice";
  const pending = e.status === "pending" || e.status === "overdue" || (e.status === "virtual" && e.kind !== "invoice" && e.kind !== "card");
  return (
    <li className={`row cal-ev st-${e.status}`}>
      <IconDot name={icon} color={color} size={32} />
      {clickable ? (
        <button className="row-main as-btn" onClick={open}>
          <strong>{e.label}{e.status === "virtual" && e.kind !== "invoice" && <LuRepeat className="rec-ic" aria-label="recorrente" />}</strong>
          <small>{sub}</small>
        </button>
      ) : (
        <div className="row-main">
          <strong>{e.label}{e.status === "virtual" && <LuRepeat className="rec-ic" aria-label="recorrente" />}</strong>
          <small>{sub}</small>
        </div>
      )}
      <div className="row-end">
        <Money cents={e.kind === "income" ? e.amount : -e.amount} tone={e.kind === "card" || e.kind === "transfer" || e.kind === "card_payment" ? "muted" : "auto"} sign={e.kind === "income"} />
        {e.status === "overdue" && <Badge tone="bad">Atrasado</Badge>}
        {e.kind === "invoice" && e.remaining! > 0 && e.invoiceStatus !== "future" && e.invoiceStatus !== "open" && e.status !== "virtual"
          ? <button className="chip" onClick={() => ui.openPay(e.cardId!, e.invoice!)}>Pagar</button>
          : e.kind !== "invoice" && e.kind !== "card" && pending
            ? <button className="chip" onClick={() => run((s) => done(s, e, today), e.kind === "income" ? "Marcado como recebido." : "Marcado como pago.", { undoable: true })}>{e.kind === "income" ? "Recebi" : "Paguei"}</button>
            : e.status === "done" && e.kind !== "card" && e.kind !== "invoice" ? <Badge tone="ok">{e.kind === "income" ? "Recebido" : "Pago"}</Badge> : null}
      </div>
    </li>
  );
}

function DayPanel({ day, events, totals, balance }: { day: ISODate; events: CalEvent[]; totals?: DayTotals; balance?: number }) {
  const { today } = useApp();
  const ui = useUI();
  return (
    <Panel className="day-panel" title={<span className="dp-title">{day === today ? "Hoje" : weekdayName(day)}<small>{formatDate(day)}</small></span>}
      action={<IconButton label="Novo lançamento neste dia" onClick={() => ui.openTx({ date: day })}><LuPlus /></IconButton>}>
      <div className="dp-sum">
        <span>Entra <Money cents={totals?.in ?? 0} tone="in" /></span>
        <span>Sai <Money cents={totals?.out ?? 0} tone="out" /></span>
        {!!totals?.card && <span>No cartão <Money cents={totals.card} /></span>}
        {balance != null && <span>Saldo previsto no fim do dia <Money cents={balance} tone={balance < 0 ? "out" : undefined} /></span>}
      </div>
      {events.length === 0 ? <Empty title="Nada neste dia" action={<Button variant="soft" onClick={() => ui.openTx({ date: day })}>Lançar algo</Button>} />
        : <ul className="rows">{events.map((e) => <EventRow key={e.id} e={e} />)}</ul>}
    </Panel>
  );
}

export function Calendar() {
  const { state, today } = useApp();
  const [view, setView] = useState<View>("mes");
  const [cursor, setCursor] = useState<ISODate>(today); // dia selecionado / referência da navegação
  const [off, setOff] = useState<Set<Filter>>(new Set());
  const { y, m } = parseISO(cursor);
  const grid = useMemo(() => monthGrid(y, m), [y, m]);

  const range = view === "mes" ? [grid[0][0], grid[grid.length - 1][6]] : view === "semana" ? [weekStart(cursor), addDays(weekStart(cursor), 6)] : [cursor, cursor];
  const all = useMemo(() => calendarEvents(state, range[0], range[1], today), [state, range[0], range[1], today]);
  const events = all.filter((e) => !off.has(filterOf(e)));
  const totals = useMemo(() => totalsByDay(events), [events]);
  const byDay = useMemo(() => {
    const map = new Map<ISODate, CalEvent[]>();
    for (const e of events) map.set(e.date, [...(map.get(e.date) ?? []), e]);
    return map;
  }, [events]);
  const flow = useMemo(() => (range[1] >= today ? projectCashflow(state, today, range[1]) : null), [state, today, range[1]]);
  const balanceOn = (d: ISODate) => (flow && d >= today ? flow.daily.find((x) => x.date === d)?.balance : undefined);

  const monthOut = grid.flat().filter((d) => parseISO(d).m === m).map((d) => totals.get(d)?.out ?? 0);
  const maxOut = Math.max(1, ...monthOut);
  const weekOuts = grid.map((w) => sum(w.filter((d) => parseISO(d).m === m).map((d) => totals.get(d)?.out ?? 0)));
  const avgWeek = sum(weekOuts) / Math.max(1, weekOuts.filter((x) => x > 0).length);

  const overdue = state.transactions.filter((t) => !t.cardId && t.kind !== "card_payment" && effectiveStatus(t, today) === "overdue");
  const overdueTotal = sum(overdue.map((t) => t.amount));

  const move = (dir: -1 | 1) => {
    if (view === "mes") {
      const k = addMonthsToKey(monthKey(cursor), dir);
      const p = parseMonth(k);
      setCursor(k === monthKey(today) ? today : toISO(p.y, p.m, 1));
    } else setCursor(addDays(cursor, view === "semana" ? 7 * dir : dir));
  };
  const label = view === "mes" ? formatMonth(monthKey(cursor)) : view === "semana" ? `${formatDayShort(range[0])} – ${formatDayShort(range[1])}` : `${weekdayName(cursor)}, ${formatDayShort(cursor)}`;

  const toggle = (f: Filter) => setOff((s) => { const n = new Set(s); n.has(f) ? n.delete(f) : n.add(f); return n; });

  return (
    <div className="page">
      <header className="page-h">
        <div><p className="eyebrow">Planejamento</p><h1>Calendário financeiro</h1></div>
        <Segmented label="Visualização" value={view} onChange={setView} options={[{ value: "mes", label: "Mês" }, { value: "semana", label: "Semana" }, { value: "dia", label: "Dia" }]} />
      </header>

      <div className="toolbar">
        <div className="monthnav">
          <IconButton label="Anterior" onClick={() => move(-1)}><LuChevronLeft /></IconButton>
          <button className="mn-label cap" onClick={() => setCursor(today)} title="Voltar para hoje">{label}</button>
          <IconButton label="Próximo" onClick={() => move(1)}><LuChevronRight /></IconButton>
        </div>
        {cursor !== today && <button className="chip" onClick={() => setCursor(today)}>Hoje</button>}
        <div className="cal-filters" role="group" aria-label="Mostrar">
          {FILTERS.map((f) => (
            <button key={f.id} className={`chip f-${f.id} ${off.has(f.id) ? "" : "on"}`} aria-pressed={!off.has(f.id)} onClick={() => toggle(f.id)}><i />{f.label}</button>
          ))}
        </div>
      </div>

      {overdue.length > 0 && (
        <div className="overdue-bar" role="status">
          <LuCircleAlert />
          <span><b>{overdue.length} {overdue.length === 1 ? "conta atrasada" : "contas atrasadas"}</b> · <Money cents={overdueTotal} tone="out" /></span>
          <button className="chip" onClick={() => { const d = overdue.map((t) => t.dueDate ?? t.date).sort()[0]; setCursor(d); setView("dia"); }}>Ver a mais antiga</button>
        </div>
      )}

      {view === "mes" && (
        <div className="cal-layout">
          <Panel className="cal-panel">
            <div className="cal-grid" role="grid" aria-label={label}>
              {WD.map((w) => <div key={w} className="cal-wd" role="columnheader">{w}</div>)}
              <div className="cal-wd wk" role="columnheader">semana</div>
              {grid.map((week, wi) => (
                <React.Fragment key={wi}>
                  {week.map((d) => {
                    const t = totals.get(d);
                    const inMonth = parseISO(d).m === m;
                    const kinds = [...new Set((byDay.get(d) ?? []).map(filterOf))];
                    const heat = inMonth && t?.out ? Math.min(1, t.out / maxOut) : 0;
                    return (
                      <button key={d} role="gridcell" aria-selected={d === cursor}
                        className={`cal-day ${inMonth ? "" : "out"} ${d === today ? "today" : ""} ${d === cursor ? "sel" : ""} ${d < today ? "past" : ""}`}
                        style={{ ["--heat" as string]: heat.toFixed(2) }}
                        onClick={() => setCursor(d)}
                        aria-label={`${formatDate(d)}${t ? `, ${t.count} itens` : ""}`}>
                        <span className="cd-n">{parseISO(d).d}{t?.overdue ? <i className="cd-late" title="Atrasado" /> : null}</span>
                        {t && (
                          <span className="cd-vals">
                            {t.in > 0 && <span className="t-in">+{formatBRLCompact(t.in).replace("R$ ", "")}</span>}
                            {t.out > 0 && <span className="t-out">−{formatBRLCompact(t.out).replace("R$ ", "")}</span>}
                          </span>
                        )}
                        <span className="cd-dots">{kinds.map((k) => <i key={k} className={`dot-${k}`} />)}</span>
                      </button>
                    );
                  })}
                  <div className={`cal-week ${weekOuts[wi] > avgWeek * 1.4 && weekOuts[wi] > 0 ? "heavy" : ""}`} role="gridcell">
                    {weekOuts[wi] > 0 ? <><small>saídas</small><Money cents={weekOuts[wi]} /></> : <small>—</small>}
                    {weekOuts[wi] > avgWeek * 1.4 && weekOuts[wi] > 0 && <em>semana pesada</em>}
                  </div>
                </React.Fragment>
              ))}
            </div>
            <div className="cal-legend">
              <span><i className="heat-sw" />quanto mais forte, mais dinheiro sai no dia</span>
              {FILTERS.map((f) => <span key={f.id}><i className={`dot-${f.id}`} />{f.label}</span>)}
            </div>
          </Panel>
          <DayPanel day={cursor} events={byDay.get(cursor) ?? []} totals={totals.get(cursor)} balance={balanceOn(cursor)} />
        </div>
      )}

      {view === "semana" && (
        <div className="week-view">
          {Array.from({ length: 7 }, (_, i) => addDays(range[0], i)).map((d) => {
            const t = totals.get(d);
            const list = byDay.get(d) ?? [];
            const bal = balanceOn(d);
            return (
              <section key={d} className={`wk-day ${d === today ? "today" : ""}`}>
                <button className="wk-h" onClick={() => { setCursor(d); setView("dia"); }}>
                  <span className="cap">{WD[new Date(d + "T12:00:00Z").getUTCDay()]}</span><b>{parseISO(d).d}</b>
                </button>
                <div className="wk-tot">
                  {t?.in ? <Money cents={t.in} tone="in" sign /> : null}
                  {t?.out ? <Money cents={-t.out} tone="out" /> : null}
                  {bal != null && <small>saldo <Money cents={bal} tone={bal < 0 ? "out" : "muted"} /></small>}
                </div>
                {list.length === 0 ? <p className="wk-empty">—</p> : (
                  <ul className="wk-list">
                    {list.map((e) => (
                      <li key={e.id} className={`wk-ev k-${filterOf(e)} st-${e.status}`} onClick={() => { setCursor(d); setView("dia"); }}>
                        <span>{e.kind === "card" && <LuCreditCard />}{e.label}</span>
                        <b className={e.kind === "income" ? "t-in" : ""}>{e.kind === "income" ? "+" : ""}{formatBRL(e.amount)}</b>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}

      {view === "dia" && <DayPanel day={cursor} events={byDay.get(cursor) ?? []} totals={totals.get(cursor)} balance={balanceOn(cursor)} />}
    </div>
  );
}
