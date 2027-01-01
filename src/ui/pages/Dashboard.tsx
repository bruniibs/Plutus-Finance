import React, { useMemo, useState } from "react";
import { LuArrowRight, LuChevronDown, LuChevronUp, LuCircleAlert, LuEye, LuEyeOff, LuLightbulb, LuRepeat, LuSlidersHorizontal, LuTrendingDown, LuTrendingUp } from "react-icons/lu";
import type { AppState, WidgetId } from "../../domain/types";
import { monthlyEquivalent, nextOccurrence } from "../../domain/recurrence";
import { BUDGET_STATUS_LABEL, budgetRows } from "../../domain/budget";
import { GOAL_PACE_LABEL, goalProgress } from "../../domain/goals";
import { debtStatus, nextInstallment } from "../../domain/debts";
import { portfolio } from "../../domain/investments";
import { addDays, addMonthsToKey, formatDate, formatMonth, monthKey, relativeDay } from "../../domain/dates";
import { projectCashflow } from "../../domain/cashflow";
import { availableTotal, balancesById, expensesByCategory, monthTotals, monthlyEvolution } from "../../domain/ledger";
import { cardUsage, currentInvoice, summarizeInvoice, INVOICE_STATUS_LABEL } from "../../domain/invoices";
import { buildInsights } from "../../domain/insights";
import * as A from "../../store/actions";
import { WIDGET_LABELS } from "../../store/defaults";
import { BankLogo } from "../components/BankLogo";
import { useApp } from "../../store/store";
import { useUI } from "../ui";
import { IconDot } from "../icons";
import { BalanceLine, Donut, MonthBars } from "../components/charts";
import { Badge, Button, Empty, IconButton, Money, Panel, Progress } from "../components/kit";
import { go } from "../router";

export function Dashboard() {
  const { state, today, run } = useApp();
  const [edit, setEdit] = useState(false);
  const horizon = addDays(today, 30);

  const data = useMemo(() => {
    const available = availableTotal(state);
    const monthFlow = projectCashflow(state, today, horizon);
    const flow45 = projectCashflow(state, today, addDays(today, 45));
    return { available, monthFlow, flow45, insights: buildInsights(state, today) };
  }, [state, today, horizon]);

  const { available, monthFlow } = data;
  const free = Math.max(0, monthFlow.lowest.balance);
  const name = state.settings.userName;

  const widgets: Record<WidgetId, React.ReactNode> = {
    summary: <Summary />,
    forecast: <Forecast flow={data.flow45} />,
    upcoming: <Upcoming events={data.flow45.events} />,
    cards: <CardsWidget />,
    categories: <CategoriesWidget />,
    accounts: <AccountsWidget />,
    evolution: <EvolutionWidget />,
    subscriptions: <SubscriptionsWidget />,
    budgets: <BudgetsWidget />,
    goals: <GoalsWidget />,
    debts: <DebtsWidget />,
    investments: <InvestmentsWidget />,
  };

  const move = (i: number, dir: -1 | 1) => run((s) => {
    const w = [...s.settings.widgets];
    const j = i + dir;
    if (j < 0 || j >= w.length) return s;
    [w[i], w[j]] = [w[j], w[i]];
    return { ...s, settings: { ...s.settings, widgets: w } };
  });
  const toggle = (i: number) => run((s) => ({ ...s, settings: { ...s.settings, widgets: s.settings.widgets.map((x, k) => (k === i ? { ...x, visible: !x.visible } : x)) } }));

  // Faixa do dinheiro: tudo que você tem + o que vai entrar até o fim do mês.
  // Parte pintada à esquerda = comprometido com contas/faturas; o resto = sobra.
  // A parte hachurada (depois da marca "hoje") ainda não chegou.
  const committed = monthFlow.committed, incoming = monthFlow.incoming;
  const pos = Math.max(0, available);
  const total = Math.max(1, pos + incoming, committed);
  const pct = (v: number) => `${(Math.max(0, v) / total) * 100}%`;

  return (
    <div className="page">
      <header className="page-h">
        <div>
          <p className="eyebrow">{relativeDay(today, today)}, {formatDate(today)}</p>
          <h1>{name ? `Oi, ${name}` : "Visão geral"}</h1>
        </div>
        <Button variant={edit ? "primary" : "soft"} icon={<LuSlidersHorizontal />} onClick={() => setEdit(!edit)}>{edit ? "Concluir" : "Personalizar"}</Button>
      </header>

      <section className="hero">
        <div className="hero-main">
          <small>Disponível agora</small>
          <Money cents={available} className="hero-n" />
          <p className="hero-sub">
            Livre nos próximos 30 dias: <Money cents={free} tone={free > 0 ? "in" : "out"} />
            <span className="hero-note"> — o que sobra no dia mais apertado, depois de tudo que já está previsto.</span>
          </p>
        </div>
        <div className="ribbon" aria-label="Situação do dinheiro nos próximos 30 dias">
          <div className="rib-bar">
            <i className="rib-comm" style={{ width: pct(committed) }} />
            <i className="rib-in" style={{ left: pct(pos), width: pct(incoming) }} />
            <b className="rib-mark" style={{ left: pct(pos) }}><span>hoje</span></b>
          </div>
          <dl className="rib-legend">
            <div><dt><i className="sw-free" />Disponível hoje</dt><dd><Money cents={available} /></dd></div>
            <div><dt><i className="sw-comm" />Comprometido em 30 dias</dt><dd><Money cents={committed} /></dd></div>
            <div><dt><i className="sw-in" />Previsto para entrar em 30 dias</dt><dd><Money cents={incoming} /></dd></div>
          </dl>
        </div>
        {data.insights.length > 0 && (
          <ul className="insights">
            {data.insights.map((i, k) => (
              <li key={k} className={`ins-${i.tone}`}>{i.tone === "warn" ? <LuCircleAlert /> : <LuLightbulb />}{i.text}</li>
            ))}
          </ul>
        )}
      </section>

      <div className={`widgets ${edit ? "editing" : ""}`}>
        {state.settings.widgets.map((w, i) => (edit || w.visible) && (
          <div key={w.id} className={`wslot w-${w.id} ${!w.visible ? "is-hidden" : ""}`}>
            {edit && (
              <div className="wedit">
                <span>{WIDGET_LABELS[w.id]}</span>
                <IconButton label="Mover para cima" onClick={() => move(i, -1)} disabled={i === 0}><LuChevronUp /></IconButton>
                <IconButton label="Mover para baixo" onClick={() => move(i, 1)} disabled={i === state.settings.widgets.length - 1}><LuChevronDown /></IconButton>
                <IconButton label={w.visible ? "Ocultar" : "Mostrar"} onClick={() => toggle(i)}>{w.visible ? <LuEye /> : <LuEyeOff />}</IconButton>
              </div>
            )}
            {widgets[w.id]}
          </div>
        ))}
      </div>
    </div>
  );
}

function Summary() {
  const { state, today } = useApp();
  const cur = monthKey(today);
  const t = monthTotals(state.transactions, cur);
  const p = monthTotals(state.transactions, addMonthsToKey(cur, -1));
  const income = t.incomeDone + t.incomeExpected, expense = t.expenseDone + t.expenseExpected;
  const prevExp = p.expenseDone + p.expenseExpected;
  const delta = prevExp > 0 ? (expense - prevExp) / prevExp : null;
  return (
    <Panel title={`Resumo de ${formatMonth(cur, false)}`}>
      <div className="sum3">
        <div>
          <small>Receitas</small>
          <Money cents={income} tone="in" className="n2" />
          <span className="sub">Recebido <Money cents={t.incomeDone} /> · a receber <Money cents={t.incomeExpected} /></span>
        </div>
        <div>
          <small>Despesas</small>
          <Money cents={expense} tone="out" className="n2" />
          <span className="sub">Pago <Money cents={t.expenseDone} /> · a pagar <Money cents={t.expenseExpected} /></span>
        </div>
        <div>
          <small>Resultado do mês</small>
          <Money cents={income - expense} tone="auto" sign className="n2" />
          {delta != null && (
            <span className={`sub delta ${delta > 0 ? "t-out" : "t-in"}`}>
              {delta > 0 ? <LuTrendingUp /> : <LuTrendingDown />} gastos {delta > 0 ? "+" : ""}{Math.round(delta * 100)}% vs mês anterior
            </span>
          )}
        </div>
      </div>
      <div className="vs">
        <i className="vs-in" style={{ flex: Math.max(1, income) }} />
        <i className="vs-out" style={{ flex: Math.max(1, expense) }} />
      </div>
    </Panel>
  );
}

function Forecast({ flow }: { flow: ReturnType<typeof projectCashflow> }) {
  return (
    <Panel title="Saldo projetado · 45 dias" action={<Button onClick={() => go("fluxo")} icon={<LuArrowRight />}>Fluxo de caixa</Button>}>
      <BalanceLine data={flow.daily} />
      <div className="fc-foot">
        <span>Hoje <Money cents={flow.start} /></span>
        <span>Menor saldo <Money cents={flow.lowest.balance} tone={flow.lowest.balance < 0 ? "out" : undefined} /> em {formatDate(flow.lowest.date).slice(0, 5)}</span>
        <span>Em 45 dias <Money cents={flow.end} /></span>
      </div>
    </Panel>
  );
}

function Upcoming({ events }: { events: ReturnType<typeof projectCashflow>["events"] }) {
  const { today, run } = useApp();
  const list = events.slice(0, 7);
  return (
    <Panel title="Próximos acontecimentos" action={<Button onClick={() => go("fluxo")} icon={<LuArrowRight />}>Ver todos</Button>}>
      {list.length === 0 ? <Empty title="Nada previsto" text="Contas a pagar, receitas a receber e faturas aparecem aqui." /> : (
        <ul className="rows">
          {list.map((e) => (
            <li key={e.refId + e.date} className="row">
              <div className={`when ${e.overdue ? "late" : ""}`}>{e.overdue ? "Atrasado" : relativeDay(e.date, today)}</div>
              <div className="row-main"><strong>{e.label}{e.recurring && <LuRepeat className="rec-ic" aria-label="recorrente" />}</strong><small>{e.type === "invoice" ? "Fatura do cartão" : e.amount > 0 ? "A receber" : "A pagar"}</small></div>
              <div className="row-end">
              <Money cents={e.amount} tone="auto" sign />
              {e.type === "invoice"
                ? <PayInvoiceButton refId={e.refId} />
                : <button className="chip" onClick={() => run((s) => markDone(s, e.refId, today), e.amount > 0 ? "Marcado como recebido." : "Marcado como pago.", { undoable: true })}>{e.amount > 0 ? "Recebi" : "Paguei"}</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** "Paguei/Recebi": lançamento existente ou ocorrência de recorrência ainda não lançada ("rec:id:data"). */
function markDone(s: AppState, refId: string, today: string): AppState {
  if (refId.startsWith("rec:")) {
    const [, id, date] = refId.split(":");
    return A.payOccurrence(s, id, date, today);
  }
  return A.setPaid(s, refId, true, today);
}

function PayInvoiceButton({ refId }: { refId: string }) {
  const ui = useUI();
  const [cardId, inv] = refId.split(":");
  return <button className="chip" onClick={() => ui.openPay(cardId, inv)}>Pagar</button>;
}

function CardsWidget() {
  const { state, today } = useApp();
  const ui = useUI();
  const cards = state.cards.filter((c) => !c.archived);
  return (
    <Panel title="Cartões" action={<Button onClick={() => go("cartoes")} icon={<LuArrowRight />}>Abrir</Button>}>
      {cards.length === 0 ? <Empty title="Nenhum cartão" action={<Button variant="soft" onClick={() => go("cartoes")}>Adicionar cartão</Button>} /> : (
        <ul className="rows">
          {cards.map((c) => {
            const u = cardUsage(c, state.transactions);
            const inv = summarizeInvoice(c, currentInvoice(c, today), state.transactions, today);
            return (
              <li key={c.id} className="row card-row" onClick={() => go("cartoes", c.id)}>
                <span className="mini-card" style={{ background: c.color }} />
                <div className="row-main">
                  <strong>{c.nickname || c.name}</strong>
                  <small>Fatura {INVOICE_STATUS_LABEL[inv.status].toLowerCase()} · vence {formatDate(inv.dueDate).slice(0, 5)}</small>
                  <Progress value={u.usedPct} />
                  <small>Disponível <Money cents={u.available} tone={u.available < 0 ? "out" : undefined} /> de <Money cents={u.limit} /></small>
                </div>
                <div className="row-end">
                  <Money cents={inv.total} />
                  {inv.remaining > 0 && inv.status !== "open" && <button className="chip" onClick={(e) => { e.stopPropagation(); ui.openPay(c.id, inv.invoice); }}>Pagar</button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function CategoriesWidget() {
  const { state, today } = useApp();
  const cur = monthKey(today);
  const slices = expensesByCategory(state.transactions, state.categories, cur);
  const prev = new Map(expensesByCategory(state.transactions, state.categories, addMonthsToKey(cur, -1)).map((s) => [s.categoryId, s.value]));
  const total = slices.reduce((a, s) => a + s.value, 0);
  return (
    <Panel title="Para onde foi o dinheiro">
      {slices.length === 0 ? <Empty title="Sem gastos neste mês" /> : (
        <div className="cat-w">
          <Donut slices={slices.map((s) => ({ key: s.categoryId ?? "none", label: s.name, value: s.value, color: s.color }))} centerLabel="Gastos do mês" />
          <ul className="cat-list">
            {slices.slice(0, 6).map((s) => {
              const p = prev.get(s.categoryId) ?? 0;
              const d = p > 0 ? (s.value - p) / p : null;
              return (
                <li key={s.categoryId ?? "none"}>
                  <IconDot name={s.icon} color={s.color} size={28} />
                  <span className="cl-name">{s.name}<small>{Math.round((s.value / total) * 100)}%{d != null && Math.abs(d) >= 0.05 && <em className={d > 0 ? "t-out" : "t-in"}> {d > 0 ? "▲" : "▼"} {Math.abs(Math.round(d * 100))}%</em>}</small></span>
                  <Money cents={s.value} />
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Panel>
  );
}

function AccountsWidget() {
  const { state } = useApp();
  const bal = balancesById(state);
  const accs = state.accounts.filter((a) => !a.archived);
  return (
    <Panel title="Contas" action={<Button onClick={() => go("contas")} icon={<LuArrowRight />}>Abrir</Button>}>
      <ul className="rows">
        {accs.map((a) => (
          <li key={a.id} className="row" onClick={() => go("contas", a.id)}>
            <BankLogo logo={a.logo} icon={a.icon} color={a.color} label={a.institution || a.name} />
            <div className="row-main"><strong>{a.name}</strong><small>{a.institution || "—"}{!a.includeInTotal && " · fora do total"}</small></div>
            <Money cents={bal[a.id] ?? 0} tone={(bal[a.id] ?? 0) < 0 ? "out" : undefined} />
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function EvolutionWidget() {
  const { state, today } = useApp();
  const data = monthlyEvolution(state.transactions, monthKey(today), 6);
  return (
    <Panel title="Receitas e despesas · 6 meses" action={<span className="legend"><i className="lg-in" />Receitas <i className="lg-out" />Despesas</span>}>
      <MonthBars data={data} />
    </Panel>
  );
}


function SubscriptionsWidget() {
  const { state, today } = useApp();
  const subs = state.recurrences.filter((r) => r.active && r.kind === "expense" && r.isSubscription);
  const total = subs.reduce((a, r) => a + monthlyEquivalent(r), 0);
  const list = subs.map((r) => ({ r, next: nextOccurrence(r, today) })).sort((a, b) => (a.next ?? "9").localeCompare(b.next ?? "9"));
  return (
    <Panel title="Assinaturas" action={<Button onClick={() => go("recorrencias")} icon={<LuArrowRight />}>Gerenciar</Button>}>
      {subs.length === 0 ? <Empty title="Nenhuma assinatura cadastrada" action={<Button variant="soft" onClick={() => go("recorrencias")}>Cadastrar</Button>} /> : (
        <>
          <div className="subs-total"><Money cents={total} className="n2" /><small>por mês · <Money cents={total * 12} /> por ano</small></div>
          <ul className="rows">
            {list.slice(0, 5).map(({ r, next }) => {
              const cat = state.categories.find((c) => c.id === r.categoryId);
              return (
                <li key={r.id} className="row">
                  <IconDot name={cat?.icon ?? "repeat"} color={cat?.color ?? "#8b74f0"} size={32} />
                  <div className="row-main"><strong>{r.name}</strong><small>{next ? `próxima ${relativeDay(next, today).toLowerCase()}` : "—"}</small></div>
                  <Money cents={r.amount} />
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Panel>
  );
}

function BudgetsWidget() {
  const { state, today } = useApp();
  const rows = budgetRows(state, monthKey(today), today);
  return (
    <Panel title="Orçamentos do mês" action={<Button onClick={() => go("orcamentos")} icon={<LuArrowRight />}>Abrir</Button>}>
      {rows.length === 0 ? <Empty title="Nenhum orçamento neste mês" action={<Button variant="soft" onClick={() => go("orcamentos")}>Criar orçamento</Button>} /> : (
        <div>
          {rows.slice(0, 5).map((r) => (
            <div key={r.budgetId} className="wb-row">
              <div className="wb-top"><span>{r.category.name} <small>· {BUDGET_STATUS_LABEL[r.status].toLowerCase()}</small></span><span><Money cents={r.done} /> <small>/ <Money cents={r.limit} /></small></span></div>
              <Progress value={r.pct} tone={r.status === "ok" ? "ok" : r.status === "over" ? "bad" : "warn"} />
            </div>
          ))}
          {rows.length > 5 && <p className="hint">+ {rows.length - 5} categorias</p>}
        </div>
      )}
    </Panel>
  );
}

function InvestmentsWidget() {
  const { state, today } = useApp();
  const pf = portfolio(state.investments ?? [], today);
  return (
    <Panel title="Investimentos" action={<Button onClick={() => go("investimentos")} icon={<LuArrowRight />}>Abrir</Button>}>
      {pf.rows.length === 0 ? <Empty title="Nenhum investimento cadastrado" action={<Button variant="soft" onClick={() => go("investimentos")}>Cadastrar investimento</Button>} /> : (
        <div>
          <div className="mini-kpis">
            <div><small>Valor total</small><Money cents={pf.value} /></div>
            <div><small>Rendimento</small><span><Money cents={pf.gain} sign tone="auto" />{pf.gainPct != null && <small> · {(pf.gainPct * 100).toFixed(1).replace(".", ",")}%</small>}</span></div>
          </div>
          <div className="inv-bar" role="img" aria-label={pf.slices.map((s) => `${s.label} ${Math.round(s.share * 100)}%`).join(", ")}>
            {pf.slices.map((s) => <i key={s.kind} style={{ width: `${s.share * 100}%`, background: s.color }} />)}
          </div>
          <ul className="inv-legend">
            {pf.slices.map((s) => <li key={s.kind}><i style={{ background: s.color }} />{s.label} <small>{Math.round(s.share * 100)}%</small></li>)}
          </ul>
          {pf.stale > 0 && <p className="hint">{pf.stale === 1 ? "1 investimento está" : `${pf.stale} investimentos estão`} sem o valor atualizado há mais de 45 dias.</p>}
        </div>
      )}
    </Panel>
  );
}

function DebtsWidget() {
  const { state, today } = useApp();
  const debts = (state.debts ?? []).filter((d) => !d.archived).map((d) => ({ d, st: debtStatus(state, d, today) })).filter((x) => !x.st.done);
  const upcoming = debts
    .map(({ d }) => ({ d, n: nextInstallment(state, d, today) }))
    .filter((x) => x.n)
    .sort((a, b) => a.n!.date.localeCompare(b.n!.date))[0];
  const next = upcoming?.n;
  const nextDebt = upcoming?.d;
  return (
    <Panel title="Dívidas" action={<Button onClick={() => go("dividas")} icon={<LuArrowRight />}>Abrir</Button>}>
      {debts.length === 0 ? <Empty title={(state.debts ?? []).length ? "Nenhuma dívida em aberto 🎉" : "Nenhuma dívida cadastrada"} action={<Button variant="soft" onClick={() => go("dividas")}>{(state.debts ?? []).length ? "Ver dívidas" : "Cadastrar dívida"}</Button>} /> : (
        <div>
          <div className="mini-kpis">
            <div><small>Total devido</small><Money cents={debts.reduce((a, x) => a + x.st.balance, 0)} tone="out" /></div>
            {next && nextDebt && <div><small>Próxima parcela</small><span><Money cents={next.amount} /> <small className={next.overdue ? "t-out" : ""}>· {nextDebt.name}, {next.overdue ? "atrasada" : relativeDay(next.date, today)}</small></span></div>}
          </div>
          {debts.slice(0, 4).map(({ d, st }) => (
            <div key={d.id} className="wb-row">
              <div className="wb-top"><span>{d.name}{d.monthlyRate ? <small> · {String(d.monthlyRate).replace(".", ",")}% a.m.</small> : null}</span><span><Money cents={st.balance} />{d.originalAmount ? <small> / <Money cents={d.originalAmount} /></small> : null}</span></div>
              <Progress value={st.progress} tone="ok" />
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

function GoalsWidget() {
  const { state, today } = useApp();
  const goals = state.goals.filter((g) => !g.archived).map((g) => ({ g, p: goalProgress(g, today) })).filter((x) => !x.p.done);
  return (
    <Panel title="Metas em andamento" action={<Button onClick={() => go("metas")} icon={<LuArrowRight />}>Abrir</Button>}>
      {goals.length === 0 ? <Empty title="Nenhuma meta em andamento" action={<Button variant="soft" onClick={() => go("metas")}>Criar meta</Button>} /> : (
        <div>
          {goals.slice(0, 4).map(({ g, p }) => (
            <div key={g.id} className="wb-row">
              <div className="wb-top"><span>{g.name} <small>· {GOAL_PACE_LABEL[p.pace].toLowerCase()}</small></span><span><Money cents={p.saved} /> <small>/ <Money cents={g.target} /></small></span></div>
              <Progress value={p.pct} tone={p.pace === "behind" || p.pace === "overdue" ? "warn" : "ok"} />
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
