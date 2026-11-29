import React, { useMemo, useState } from "react";
import { LuInfo, LuRepeat } from "react-icons/lu";
import { addDays, diffDays, formatDate, formatDayShort, formatMonth, monthKey, relativeDay } from "../../domain/dates";
import { projectCashflow, type FlowEvent } from "../../domain/cashflow";
import { currentInvoice, invoiceKeysForCard, summarizeInvoice } from "../../domain/invoices";
import { useApp } from "../../store/store";
import { BalanceLine } from "../components/charts";
import { Badge, Empty, Money, Panel, Segmented } from "../components/kit";

type Group = "dia" | "semana" | "mes";

export function Cashflow() {
  const { state, today } = useApp();
  const [days, setDays] = useState("60");
  const [group, setGroup] = useState<Group>("dia");
  const until = addDays(today, Number(days));
  const flow = useMemo(() => projectCashflow(state, today, until), [state, today, until]);

  // próxima fatura de cada cartão ainda não paga
  const nextInvoices = state.cards.filter((c) => !c.archived).map((c) => {
    const cur = currentInvoice(c, today);
    const keys = invoiceKeysForCard(c, state.transactions, today);
    const due = keys.map((k) => summarizeInvoice(c, k, state.transactions, today)).filter((i) => i.remaining > 0 && i.invoice <= cur);
    return { card: c, invs: due };
  }).filter((x) => x.invs.length);
  const reserveForInvoices = nextInvoices.reduce((a, x) => a + x.invs.reduce((b, i) => b + i.remaining, 0), 0);

  const grouped = useMemo(() => {
    if (group === "dia") return null;
    const map = new Map<string, { label: string; inc: number; out: number; end: number; n: number }>();
    for (const e of flow.events) {
      const k = group === "mes" ? monthKey(e.date) : String(Math.floor(diffDays(today, e.date) / 7));
      const label = group === "mes" ? formatMonth(k) : `${formatDayShort(addDays(today, Number(k) * 7))} – ${formatDayShort(addDays(today, Number(k) * 7 + 6))}`;
      const g = map.get(k) ?? { label, inc: 0, out: 0, end: 0, n: 0 };
      if (e.amount > 0) g.inc += e.amount; else g.out -= e.amount;
      g.end = e.balanceAfter;
      g.n++;
      map.set(k, g);
    }
    return [...map.values()];
  }, [flow, group, today]);

  return (
    <div className="page">
      <header className="page-h">
        <div><p className="eyebrow">Planejamento</p><h1>Fluxo de caixa</h1></div>
        <Segmented label="Período" value={days} onChange={setDays} options={[{ value: "30", label: "30 dias" }, { value: "60", label: "60 dias" }, { value: "90", label: "90 dias" }, { value: "180", label: "6 meses" }]} />
      </header>

      <div className="kpis k5">
        <div><small>Disponível hoje</small><Money cents={flow.start} className="n2" /></div>
        <div><small>Previsto para entrar</small><Money cents={flow.incoming} tone="in" className="n2" /></div>
        <div><small>Comprometido</small><Money cents={flow.committed} tone="out" className="n2" /></div>
        <div><small>Menor saldo · {formatDate(flow.lowest.date).slice(0, 5)}</small><Money cents={flow.lowest.balance} tone={flow.lowest.balance < 0 ? "out" : undefined} className="n2" /></div>
        <div><small>Saldo em {formatDate(until).slice(0, 5)}</small><Money cents={flow.end} className="n2" /></div>
      </div>

      <Panel title="Saldo projetado dia a dia">
        <BalanceLine data={flow.daily} height={260} />
        <p className="hint"><LuInfo /> Parte do que você tem hoje nas contas que somam no total e aplica o que está pendente: receitas e despesas a vencer e o restante das faturas no dia do vencimento. Atrasados entram hoje. Receita futura nunca conta como dinheiro disponível.</p>
      </Panel>

      <div className="qa">
        <Panel title="Quanto posso gastar sem comprometer as contas?">
          <Money cents={Math.max(0, flow.lowest.balance)} tone={flow.lowest.balance > 0 ? "in" : "out"} className="n2" />
          <p className="hint">{flow.lowest.balance < 0
            ? <>Nada: em {formatDate(flow.lowest.date)} o saldo fica <b>negativo</b>. Vale adiar algum pagamento ou antecipar uma receita.</>
            : <>É o menor saldo do período, em {relativeDay(flow.lowest.date, today).toLowerCase()}. Gastando mais que isso hoje, algum dia fica no vermelho.</>}</p>
        </Panel>
        <Panel title="Quanto reservar para as faturas?">
          <Money cents={reserveForInvoices} className="n2" />
          <ul className="mini">
            {nextInvoices.flatMap((x) => x.invs.map((i) => (
              <li key={x.card.id + i.invoice}><span>{x.card.nickname || x.card.name} · vence {formatDate(i.dueDate).slice(0, 5)}</span><Money cents={i.remaining} /></li>
            )))}
            {nextInvoices.length === 0 && <li>Nenhuma fatura em aberto.</li>}
          </ul>
        </Panel>
      </div>

      <Panel title="Acontecimentos previstos" action={<Segmented label="Agrupar" value={group} onChange={setGroup} options={[{ value: "dia", label: "Dia" }, { value: "semana", label: "Semana" }, { value: "mes", label: "Mês" }]} />}>
        {flow.events.length === 0 ? <Empty title="Nada previsto no período" text="Registre contas a pagar, receitas a receber e compras no cartão para ver a projeção." /> : grouped ? (
          <div className="scroll">
            <table className="ftable">
              <thead><tr><th>Período</th><th className="num">Entradas</th><th className="num">Saídas</th><th className="num">Saldo no fim</th></tr></thead>
              <tbody>{grouped.map((g) => (
                <tr key={g.label}><td>{g.label}<small> · {g.n} itens</small></td><td className="num"><Money cents={g.inc} tone="in" /></td><td className="num"><Money cents={-g.out} tone="out" /></td><td className="num"><Money cents={g.end} tone={g.end < 0 ? "out" : undefined} /></td></tr>
              ))}</tbody>
            </table>
          </div>
        ) : <EventList events={flow.events} today={today} />}
      </Panel>
      <p className="foot-note">Inclui as recorrências ativas: as dos próximos meses entram aqui mesmo antes de virarem lançamento.</p>
    </div>
  );
}

function EventList({ events, today }: { events: FlowEvent[]; today: string }) {
  return (
    <div className="scroll">
      <table className="ftable">
        <thead><tr><th>Data</th><th>Descrição</th><th className="num">Valor</th><th className="num">Saldo</th></tr></thead>
        <tbody>
          {events.map((e) => (
            <tr key={e.refId + e.date} className={e.balanceAfter < 0 ? "neg" : ""}>
              <td className="nowrap">{e.overdue ? <Badge tone="bad">Atrasado</Badge> : relativeDay(e.date, today)}</td>
              <td>{e.label}{e.recurring && <LuRepeat className="rec-ic" aria-label="recorrente" />}<small> · {e.type === "invoice" ? "fatura" : e.type === "transfer" ? "transferência" : e.amount > 0 ? "a receber" : "a pagar"}</small></td>
              <td className="num"><Money cents={e.amount} tone="auto" sign /></td>
              <td className="num"><Money cents={e.balanceAfter} tone={e.balanceAfter < 0 ? "out" : undefined} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
