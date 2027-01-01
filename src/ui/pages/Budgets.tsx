import React, { useMemo, useState } from "react";
import { LuCalendarCheck, LuCheck, LuChevronLeft, LuChevronRight, LuCopy, LuPencil, LuPiggyBank, LuPlus, LuTrash2, LuX } from "react-icons/lu";
import type { MonthKey } from "../../domain/types";
import { addMonthsToKey, formatMonth, monthKey } from "../../domain/dates";
import { BUDGET_STATUS_LABEL, averageSpending, budgetRows, cumulativeBudgetedSpending, monthProgress, spendingByRoot, type BudgetRow, type BudgetStatus } from "../../domain/budget";
import { formatBRL, sum } from "../../domain/money";
import * as A from "../../store/actions";
import { useApp } from "../../store/store";
import { useUI } from "../ui";
import { IconDot } from "../icons";
import { PaceChart } from "../components/charts";
import { Badge, Button, Empty, Field, IconButton, Modal, Money, MoneyInput, Panel, Toggle } from "../components/kit";
import { CategorySelect } from "../components/pickers";
import { PlanWizard } from "../components/PlanWizard";
import { planMonth } from "../../domain/planning";

const TONE: Record<BudgetStatus, "ok" | "warn" | "bad"> = { ok: "ok", warn: "warn", reached: "warn", over: "bad" };

function BudgetForm({ month, onClose }: { month: MonthKey; onClose: () => void }) {
  const { state, run, today } = useApp();
  const taken = new Set(state.budgets.filter((b) => b.month === month).map((b) => b.categoryId));
  const roots = state.categories.filter((c) => c.kind === "expense" && !c.parentId && !taken.has(c.id));
  const [cat, setCat] = useState<string | null>(null);
  const [amount, setAmount] = useState<number | null>(null);
  const [repeat, setRepeat] = useState(true);
  const avg = cat ? averageSpending(state, cat, month, 3, today) : 0;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cat) return;
    if (run((s) => A.setBudget(s, month, cat, amount ?? 0, repeat ? 11 : 0), "Orçamento criado.", { undoable: true })) onClose();
  };
  return (
    <Modal title={`Orçamento · ${formatMonth(month)}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="budform" disabled={!cat}>Salvar</Button></>}>
      <form id="budform" onSubmit={submit} className="stackf">
        <Field label="Categoria" hint="Só categorias principais — os gastos das subcategorias entram junto.">{(id) => (
          <CategorySelect id={id} kind="expense" value={cat} onChange={setCat} categories={state.categories.filter((c) => roots.some((r) => r.id === c.id))} allowNone={false} allowCreate={false} />
        )}</Field>
        <Field label="Limite para o mês" hint={cat ? (avg > 0 ? <>Média dos últimos 3 meses: <b>{formatBRL(avg)}</b> · <button type="button" className="linkish" onClick={() => setAmount(Math.ceil(avg / 1000) * 1000)}>usar como limite</button></> : "Sem gastos nessa categoria nos últimos 3 meses.") : undefined}>{(id) => (
          <MoneyInput id={id} big value={amount} onChange={setAmount} />
        )}</Field>
        <Toggle checked={repeat} onChange={setRepeat} label="Repetir nos próximos 11 meses (onde ainda não houver limite)" />
      </form>
    </Modal>
  );
}

function Row({ r, month }: { r: BudgetRow; month: MonthKey }) {
  const { run } = useApp();
  const ui = useUI();
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState<number | null>(r.limit);
  const save = () => { if (run((s) => A.setBudget(s, month, r.category.id, val ?? 0), "Limite atualizado.", { undoable: true })) setEdit(false); };
  const pctTxt = `${Math.round(r.pct * 100)}%`;
  return (
    <li className="bud-row">
      <IconDot name={r.category.icon} color={r.category.color} />
      <div className="bud-main">
        <div className="bud-top">
          <strong>{r.category.name}</strong>
          <Badge tone={TONE[r.status]}>{BUDGET_STATUS_LABEL[r.status]}</Badge>
          {r.pace != null && r.status === "ok" && r.pct > r.pace + 0.1 && <Badge tone="info">acima do ritmo</Badge>}
        </div>
        <div className="bud-bar" role="progressbar" aria-valuenow={Math.round(r.pct * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`${r.category.name}: ${pctTxt} usado`}>
          <i className="pend" style={{ width: `${Math.min(100, r.projectedPct * 100)}%` }} />
          <i className={`s-${r.status}`} style={{ width: `${Math.min(100, r.pct * 100)}%` }} />
          {r.pace != null && <b style={{ left: `${r.pace * 100}%` }} title="Onde deveria estar hoje" />}
        </div>
        <div className="bud-nums">
          <span><Money cents={r.done} /> de <Money cents={r.limit} /> · {pctTxt}</span>
          {r.pending > 0 && <span>+ <Money cents={r.pending} /> previsto{r.done + r.pending > r.limit && <b className="t-out"> (vai passar)</b>}</span>}
        </div>
      </div>
      <div className="bud-side">
        {edit ? (
          <div className="bud-edit">
            <MoneyInput value={val} onChange={setVal} />
            <IconButton label="Salvar" onClick={save}><LuCheck /></IconButton>
            <IconButton label="Cancelar" onClick={() => { setEdit(false); setVal(r.limit); }}><LuX /></IconButton>
          </div>
        ) : (
          <>
            {r.remaining >= 0 ? <><small>Resta</small><Money cents={r.remaining} tone="in" /></> : <><small>Passou</small><Money cents={-r.remaining} tone="out" /></>}
            <div className="bud-actions">
              <IconButton label="Editar limite" onClick={() => setEdit(true)}><LuPencil /></IconButton>
              <IconButton label="Remover orçamento" onClick={async () => {
                if (await ui.confirm({ title: "Remover orçamento?", text: <>O limite de {r.category.name} em {formatMonth(month)} será removido. Os gastos continuam registrados.</>, confirmLabel: "Remover", danger: true }))
                  run((s) => A.setBudget(s, month, r.category.id, null), "Orçamento removido.", { undoable: true });
              }}><LuTrash2 /></IconButton>
            </div>
          </>
        )}
      </div>
    </li>
  );
}

export function Budgets() {
  const { state, today, run } = useApp();
  const [month, setMonth] = useState(monthKey(today));
  const [form, setForm] = useState(false);
  const [planning, setPlanning] = useState(false);
  const plan = (state.plans ?? []).find((p) => p.month === month);
  const planData = useMemo(() => (plan ? planMonth(state, month, today) : null), [plan, state, month, today]);
  const isCurrent = month === monthKey(today);
  const showInvite = !plan && (month > monthKey(today) || (isCurrent && Number(today.slice(8, 10)) <= 12));
  const rows = useMemo(() => budgetRows(state, month, today), [state, month, today]);
  const spend = useMemo(() => spendingByRoot(state, month, today), [state, month, today]);
  const cum = useMemo(() => cumulativeBudgetedSpending(state, month), [state, month]);
  const pace = monthProgress(month, today);
  const prev = addMonthsToKey(month, -1);
  const prevHas = state.budgets.some((b) => b.month === prev);
  const limit = sum(rows.map((r) => r.limit)), done = sum(rows.map((r) => r.done)), pending = sum(rows.map((r) => r.pending));
  const alerts = rows.filter((r) => r.status !== "ok").length;
  const budgeted = new Set(rows.map((r) => r.category.id));
  const outside = [...spend.entries()].filter(([k, v]) => !budgeted.has(k) && v.done > 0)
    .map(([k, v]) => ({ cat: state.categories.find((c) => c.id === k), v: v.done })).sort((a, b) => b.v - a.v);
  const upTo = pace != null ? Math.round(pace * cum.length) : month > monthKey(today) ? 0 : null;
  const canAdd = state.categories.some((c) => c.kind === "expense" && !c.parentId && !budgeted.has(c.id));

  return (
    <div className="page">
      <header className="page-h">
        <div><p className="eyebrow">Planejamento</p><h1>Orçamentos</h1></div>
        <div className="h-actions">
          {prevHas && <Button variant="soft" icon={<LuCopy />} onClick={() => run((s) => A.copyBudgets(s, prev, month), `Orçamentos de ${formatMonth(prev, false)} copiados.`, { undoable: true })}>Copiar de {formatMonth(prev, false)}</Button>}
          <Button variant="soft" icon={<LuPlus />} onClick={() => setForm(true)} disabled={!canAdd}>Novo orçamento</Button>
          <Button variant="primary" icon={<LuCalendarCheck />} onClick={() => setPlanning(true)}>{plan ? "Rever o plano" : "Planejar o mês"}</Button>
        </div>
      </header>

      <div className="toolbar">
        <div className="monthnav">
          <IconButton label="Mês anterior" onClick={() => setMonth(addMonthsToKey(month, -1))}><LuChevronLeft /></IconButton>
          <button className="mn-label" onClick={() => setMonth(monthKey(today))} title="Voltar ao mês atual">{formatMonth(month)}</button>
          <IconButton label="Próximo mês" onClick={() => setMonth(addMonthsToKey(month, 1))}><LuChevronRight /></IconButton>
        </div>
      </div>

      {showInvite && (
        <div className="plan-cta">
          <LuCalendarCheck size={26} />
          <div><strong>{isCurrent ? `${formatMonth(month, false)} começou.` : `Adiante o plano de ${formatMonth(month, false)}.`} Que tal planejar?</strong><p>Em 3 passos: quanto entra, quanto guardar, o que já está comprometido e um limite sugerido para cada categoria.</p></div>
          <Button variant="primary" onClick={() => setPlanning(true)}>Planejar o mês</Button>
        </div>
      )}

      {plan && planData && (
        <Panel title={`Plano de ${formatMonth(month, false)}`} action={<Button icon={<LuPencil />} onClick={() => setPlanning(true)}>Rever</Button>}>
          <div className="kpis k4 plan-kpis">
            <div><small>Renda planejada</small><Money cents={plan.income} className="n2" /><span className="kpi-sub">entrou <Money cents={planData.income.received} /></span></div>
            <div><small>Guardar</small><Money cents={plan.save} className="n2" /><span className="kpi-sub">guardado <Money cents={planData.saved} tone={planData.saved >= plan.save && plan.save > 0 ? "in" : undefined} /></span></div>
            <div><small>Comprometido</small><Money cents={planData.committed.total} className="n2" /><span className="kpi-sub">fixas, parcelas e contas a pagar</span></div>
            <div><small>Livre para o dia a dia</small><Money cents={plan.income - plan.save - planData.committed.total} tone={plan.income - plan.save - planData.committed.total < 0 ? "out" : "in"} className="n2" /></div>
          </div>
        </Panel>
      )}

      {rows.length === 0 ? (
        <Panel><Empty icon={<LuPiggyBank size={28} />} title={`Sem orçamentos em ${formatMonth(month, false)}`}
          text="Defina quanto quer gastar por categoria no mês. O Plutus avisa quando você estiver perto do limite e mostra se o ritmo de gastos está adiantado."
          action={<div className="btn-row" style={{ justifyContent: "center" }}>
            {prevHas && <Button variant="soft" icon={<LuCopy />} onClick={() => run((s) => A.copyBudgets(s, prev, month), "Orçamentos copiados.", { undoable: true })}>Copiar de {formatMonth(prev, false)}</Button>}
            <Button variant="primary" onClick={() => setForm(true)}>Criar orçamento</Button>
          </div>} /></Panel>
      ) : (
        <>
          <div className="kpis k4">
            <div><small>Orçado</small><Money cents={limit} className="n2" /></div>
            <div><small>Gasto</small><Money cents={done} tone={done > limit ? "out" : undefined} className="n2" /><span className="kpi-sub">{limit ? Math.round((done / limit) * 100) : 0}% do total{pace != null && ` · ${Math.round(pace * 100)}% do mês passou`}</span></div>
            <div><small>{limit - done >= 0 ? "Ainda pode gastar" : "Passou do total"}</small><Money cents={Math.abs(limit - done)} tone={limit - done >= 0 ? "in" : "out"} className="n2" /><span className="kpi-sub">+ <Money cents={pending} /> já previsto</span></div>
            <div><small>Em alerta</small><span className="n2">{alerts} <small className="kpi-sub" style={{ display: "inline" }}>de {rows.length} categorias</small></span></div>
          </div>

          <Panel title="Ritmo do mês">
            <PaceChart data={cum} limit={limit} upTo={upTo} />
            <p className="hint">Linha cheia: gasto acumulado nas categorias com orçamento. Pontilhada: ritmo que termina o mês exatamente no limite. Acima dela, você está gastando mais rápido que o planejado. Compras no cartão de meses anteriores que caem na fatura deste mês contam no dia 1.</p>
          </Panel>

          <Panel title="Por categoria">
            <ul className="rows">{rows.map((r) => <Row key={r.budgetId} r={r} month={month} />)}</ul>
            <div className="bud-legend">
              <span><i style={{ background: "var(--accent)" }} />gasto</span>
              <span><i className="lg-pend" />previsto (a pagar e recorrências)</span>
              {pace != null && <span><i className="lg-pace" />onde deveria estar hoje</span>}
            </div>
          </Panel>

          {outside.length > 0 && (
            <Panel title="Gastos sem orçamento neste mês">
              <ul className="unb">
                {outside.map(({ cat, v }) => (
                  <li key={cat?.id ?? "none"}>{cat ? <IconDot name={cat.icon} color={cat.color} size={24} /> : null}{cat?.name ?? "Sem categoria"} <Money cents={v} /></li>
                ))}
              </ul>
            </Panel>
          )}
        </>
      )}
      {form && <BudgetForm month={month} onClose={() => setForm(false)} />}
      {planning && <PlanWizard month={month} onClose={() => setPlanning(false)} />}
    </div>
  );
}
