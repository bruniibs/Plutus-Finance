import React, { useMemo, useState } from "react";
import { LuArrowLeft, LuArrowRight, LuCheck, LuPlus } from "react-icons/lu";
import type { MonthKey } from "../../domain/types";
import { formatDate, formatMonth } from "../../domain/dates";
import { formatBRL } from "../../domain/money";
import { planMonth, type PlanItem } from "../../domain/planning";
import * as A from "../../store/actions";
import { useApp } from "../../store/store";
import { IconDot } from "../icons";
import { Button, Modal, Money, MoneyInput } from "./kit";

const STEPS = ["Renda e guardar", "Já comprometido", "Orçamentos"];
const round10 = (c: number) => Math.round(c / 1000) * 1000;

function Group({ title, items, hint }: { title: string; items: PlanItem[]; hint: string }) {
  const total = items.reduce((a, i) => a + i.amount, 0);
  return (
    <details className="plan-group">
      <summary><span><b>{title}</b><small>{items.length ? `${items.length} ${items.length === 1 ? "item" : "itens"}` : hint}</small></span><Money cents={total} /></summary>
      {items.length > 0 && (
        <ul>{items.map((i, k) => <li key={k}><span>{i.label}<small>{formatDate(i.date).slice(0, 5)}{i.done ? " · pago" : ""}</small></span><Money cents={i.amount} tone="muted" /></li>)}</ul>
      )}
    </details>
  );
}

/** Assistente de planejamento do mês: renda e guardar → comprometido → orçamentos por categoria. */
export function PlanWizard({ month, onClose }: { month: MonthKey; onClose: () => void }) {
  const { state, run, today } = useApp();
  const data = useMemo(() => planMonth(state, month, today), [state, month, today]);
  const existing = (state.plans ?? []).find((p) => p.month === month);
  const [step, setStep] = useState(0);
  const [income, setIncome] = useState<number | null>(existing?.income ?? (data.income.total || null));
  const [save, setSave] = useState<number | null>(existing?.save ?? (data.savingsHint ? round10(data.savingsHint) : round10((data.income.total || 0) * 0.1)) ?? null);
  const [rows, setRows] = useState(() => data.suggestions.map((x) => ({ ...x, on: true, amount: (x.current ?? x.suggested) as number | null })));
  const [extra, setExtra] = useState("");

  const inc = income ?? 0, sv = save ?? 0;
  const canSpend = inc - sv;
  const free = canSpend - data.committed.total;
  const budgetTotal = rows.filter((r) => r.on).reduce((a, r) => a + (r.amount ?? 0), 0);
  const others = state.categories.filter((c) => c.kind === "expense" && !c.parentId && !rows.some((r) => r.categoryId === c.id));
  const monthName = formatMonth(month, false);

  const finish = () => {
    const ok = run((s) => A.savePlan(s, {
      month, income: inc, save: sv,
      budgets: rows.map((r) => ({ categoryId: r.categoryId, amount: r.on ? r.amount : null })),
    }), `Plano de ${monthName} salvo.`, { undoable: true });
    if (ok) onClose();
  };

  return (
    <Modal wide title={`Planejar ${monthName}`} onClose={onClose} footer={<>
      {step > 0 ? <Button icon={<LuArrowLeft />} onClick={() => setStep(step - 1)}>Voltar</Button> : <Button onClick={onClose}>Cancelar</Button>}
      <span className="spacer" />
      {step < STEPS.length - 1
        ? <Button variant="primary" onClick={() => setStep(step + 1)} disabled={step === 0 && !inc}>Próximo <LuArrowRight /></Button>
        : <Button variant="primary" icon={<LuCheck />} onClick={finish}>Salvar plano</Button>}
    </>}>
      <ol className="plan-steps" aria-label="Passos">
        {STEPS.map((t, i) => <li key={t} className={i === step ? "on" : i < step ? "done" : ""}><button type="button" onClick={() => (i <= step || inc) && setStep(i)}><b>{i + 1}</b>{t}</button></li>)}
      </ol>

      {step === 0 && (
        <div className="stackf">
          <div className="plan-field">
            <label htmlFor="plan-income">Quanto deve entrar em {monthName}?</label>
            <MoneyInput id="plan-income" big value={income} onChange={setIncome} />
            <small className="hint">{data.income.items.length
              ? <>Pelas suas receitas fixas e valores a receber: <b>{formatBRL(data.income.total)}</b>{data.income.received ? <> (já entrou {formatBRL(data.income.received)})</> : null}. Ajuste se esperar mais ou menos.</>
              : "Não achei receitas previstas para este mês. Informe quanto espera receber."}</small>
            {data.income.items.length > 0 && <Group title="Entradas previstas" items={data.income.items} hint="" />}
          </div>
          <div className="plan-field">
            <label htmlFor="plan-save">Quanto quer guardar?</label>
            <MoneyInput id="plan-save" big value={save} onChange={setSave} />
            <div className="chips">
              {[0.1, 0.2].map((p) => inc > 0 && <button key={p} type="button" className="chip" onClick={() => setSave(round10(inc * p))}>{p * 100}% da renda ({formatBRL(round10(inc * p))})</button>)}
              {data.savingsHint > 0 && <button type="button" className="chip" onClick={() => setSave(data.savingsHint)}>O que as metas pedem ({formatBRL(data.savingsHint)})</button>}
            </div>
            {data.saved > 0 && <small className="hint">Você já guardou <b>{formatBRL(data.saved)}</b> este mês (transferências para reservas e investimentos).</small>}
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="stackf">
          <p className="hint">O que já tem data para sair em {monthName} — entra no mês de qualquer jeito.</p>
          <Group title="Contas fixas e assinaturas" items={data.committed.fixed} hint="nenhuma recorrência" />
          <Group title="Parcelas no cartão" items={data.committed.installments} hint="nenhuma parcela nesta fatura" />
          <Group title="Outras contas a pagar" items={data.committed.pending} hint="nada pendente" />
          <div className="plan-calc">
            <div><span>Renda</span><Money cents={inc} /></div>
            <div><span>− Guardar</span><Money cents={sv} /></div>
            <div><span>− Já comprometido</span><Money cents={data.committed.total} /></div>
            <div className="total"><span>Livre para o dia a dia</span><Money cents={free} tone={free < 0 ? "out" : "in"} /></div>
          </div>
          {free < 0
            ? <p className="auth-err">As contas do mês mais o que você quer guardar passam da renda em <b>{formatBRL(-free)}</b>. Reveja quanto guardar ou o que dá para cortar.</p>
            : <p className="hint">Isso dá uns <b>{formatBRL(Math.floor(free / 30 / 100) * 100)}</b> por dia para mercado, transporte, lazer e o resto.</p>}
        </div>
      )}

      {step === 2 && (
        <div className="stackf">
          <p className="hint">Limite por categoria para {monthName}. A sugestão é a média dos últimos 3 meses (arredondada). Desmarque o que não quiser acompanhar.</p>
          <ul className="plan-buds">
            {rows.map((r, i) => (
              <li key={r.categoryId} className={r.on ? "" : "off"}>
                <input type="checkbox" checked={r.on} aria-label={`Orçamento de ${r.name}`} onChange={(e) => setRows(rows.map((x, k) => (k === i ? { ...x, on: e.target.checked } : x)))} />
                <IconDot name={r.icon} color={r.color} size={30} />
                <span className="pb-name"><b>{r.name}</b><small>{r.average ? <>média {formatBRL(r.average)} · mês passado {formatBRL(r.last)}</> : "sem gastos nos últimos meses"}</small></span>
                <MoneyInput ariaLabel={`Limite de ${r.name}`} value={r.amount} onChange={(v) => setRows(rows.map((x, k) => (k === i ? { ...x, amount: v, on: true } : x)))} />
              </li>
            ))}
          </ul>
          {others.length > 0 && (
            <div className="plan-add">
              <select aria-label="Outra categoria" value={extra} onChange={(e) => setExtra(e.target.value)}>
                <option value="">Adicionar outra categoria…</option>
                {others.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <Button variant="soft" icon={<LuPlus />} disabled={!extra} onClick={() => {
                const c = state.categories.find((x) => x.id === extra)!;
                setRows([...rows, { categoryId: c.id, name: c.name, icon: c.icon, color: c.color, average: 0, last: 0, current: null, suggested: 0, on: true, amount: null }]);
                setExtra("");
              }}>Adicionar</Button>
            </div>
          )}
          <div className="plan-total">
            <div className="pt-top"><span>Total dos orçamentos</span><b><Money cents={budgetTotal} /> de <Money cents={canSpend} /></b></div>
            <div className="bud-bar"><i className={budgetTotal > canSpend ? "s-over" : "s-ok"} style={{ width: `${canSpend > 0 ? Math.min(100, (budgetTotal / canSpend) * 100) : 100}%` }} /></div>
            <small className="hint">{budgetTotal > canSpend
              ? <>Passa <b>{formatBRL(budgetTotal - canSpend)}</b> do que dá para gastar (renda − guardar). Reduza algum limite para o plano fechar.</>
              : <>Sobram <b>{formatBRL(canSpend - budgetTotal)}</b> sem orçamento — folga para imprevistos. Os limites incluem as contas fixas de cada categoria.</>}</small>
          </div>
        </div>
      )}
    </Modal>
  );
}
