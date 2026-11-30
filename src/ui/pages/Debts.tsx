import React, { useId, useMemo, useState } from "react";
import {
  LuArchive, LuArchiveRestore, LuCalendarClock, LuCircleCheck, LuHandCoins, LuPencil, LuPlus, LuScale, LuTrash2, LuTriangleAlert,
} from "react-icons/lu";
import type { Debt, DebtKind } from "../../domain/types";
import { formatDate, formatMonth, formatMonthShort, monthKey, addMonths } from "../../domain/dates";
import {
  DEBT_KIND_LABEL, debtPayments, debtStatus, monthlyInterest, nextDueDate, nextInstallment, projectPayoff, simulatePlan,
  STRATEGY_LABEL, type PayoffStrategy, type PlanDebt,
} from "../../domain/debts";
import { balancesById } from "../../domain/ledger";
import { formatBRL, sum } from "../../domain/money";
import * as A from "../../store/actions";
import { useApp } from "../../store/store";
import { useUI } from "../ui";
import { IconDot } from "../icons";
import { BalanceLine } from "../components/charts";
import { Badge, Button, ColorPicker, Empty, Field, IconButton, IconPicker, Modal, Money, MoneyInput, Panel, Progress, Segmented } from "../components/kit";
import { SourceSelect } from "../components/pickers";

type Draft = A.DebtInput;

const KIND_ICON: Record<DebtKind, string> = {
  emprestimo: "landmark", financiamento: "car", cartao: "card", cheque_especial: "receipt", pessoa: "hand-coins", acordo: "flag", outra: "coins",
};

const blank = (today: string, accountId: string | null): Draft => ({
  name: "", creditor: "", kind: "emprestimo", color: "#b4532f", icon: "landmark", originalAmount: null, balance: 0, balanceDate: today,
  monthlyRate: null, installment: null, dueDay: null, installmentsLeft: null, accountId, categoryId: null, notes: "",
});

const pctText = (v: number | null) => (v == null ? "" : String(v).replace(".", ","));
const parsePct = (t: string): number | null => {
  const s = t.replace(/%/g, "").replace(",", ".").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};
const intOrNull = (t: string) => (t.trim() === "" ? null : Math.round(Number(t)));

/** Tudo que a tela precisa saber de uma dívida hoje. */
function useDebtInfo(d: Debt) {
  const { state, today } = useApp();
  return useMemo(() => {
    const st = debtStatus(state, d, today);
    const rec = d.recurrenceId ? state.recurrences.find((r) => r.id === d.recurrenceId) : undefined;
    const recActive = !!rec?.active;
    const firstDue = d.dueDay ? nextDueDate(d.dueDay, today) : addMonths(today, 1);
    const proj = projectPayoff(st.balance, d.monthlyRate, d.installment, firstDue);
    const interest = monthlyInterest(st.balance, d.monthlyRate);
    return { st, rec, recActive, firstDue, proj, interest, nextPending: nextInstallment(state, d, today) };
  }, [state, d, today]);
}

// ---------------------------------------------------------------- formulário da dívida

function DebtForm({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { state, run, today } = useApp();
  const [f, setF] = useState(draft);
  const [rate, setRate] = useState(pctText(draft.monthlyRate));
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setF((p) => ({ ...p, [k]: v }));
  const accounts = state.accounts.filter((a) => !a.archived);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const monthlyRate = parsePct(rate);
    if (run((s) => A.saveDebt(s, { ...f, monthlyRate: Number.isNaN(monthlyRate) ? -1 : monthlyRate }, today), f.id ? "Dívida atualizada." : "Dívida cadastrada.")) onClose();
  };
  const hasInstallment = f.installment != null && f.dueDay != null;
  return (
    <Modal wide title={f.id ? "Editar dívida" : "Nova dívida"} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="debtform">Salvar</Button></>}>
      <form id="debtform" onSubmit={submit} className="stackf">
        <div className="grid2">
          <Field label="Nome">{(id) => <input id={id} value={f.name} onChange={(e) => set("name", e.target.value)} required maxLength={50} placeholder="Ex.: Empréstimo do carro" />}</Field>
          <Field label="Com quem (credor)">{(id) => <input id={id} value={f.creditor} onChange={(e) => set("creditor", e.target.value)} maxLength={50} placeholder="Banco, loja, pessoa…" />}</Field>
          <Field label="Tipo">{(id) => (
            <select id={id} value={f.kind} onChange={(e) => { const k = e.target.value as DebtKind; setF((p) => ({ ...p, kind: k, icon: p.icon === KIND_ICON[p.kind] ? KIND_ICON[k] : p.icon })); }}>
              {(Object.keys(DEBT_KIND_LABEL) as DebtKind[]).map((k) => <option key={k} value={k}>{DEBT_KIND_LABEL[k]}</option>)}
            </select>
          )}</Field>
          <Field label="Valor contratado (opcional)" hint="Quanto era a dívida no começo — serve para mostrar o progresso.">{(id) => <MoneyInput id={id} value={f.originalAmount} onChange={(v) => set("originalAmount", v)} />}</Field>
          <Field label="Quanto você deve hoje" hint="O saldo devedor que o credor informa (no app do banco, extrato ou contrato).">{(id) => <MoneyInput id={id} value={f.balance || null} onChange={(v) => set("balance", v ?? 0)} />}</Field>
          <Field label="Data desse saldo">{(id) => <input id={id} type="date" value={f.balanceDate} max={today} onChange={(e) => set("balanceDate", e.target.value)} required />}</Field>
          <Field label="Juros ao mês (opcional)" hint="Em %, como no contrato (ex.: 2,5). Deixe vazio se não tem juros.">{(id) => <input id={id} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^\d.,%]/g, ""))} placeholder="Sem juros" />}</Field>
          <Field label="Conta de onde sai o pagamento">{(id) => (
            <SourceSelect id={id} rawAccounts value={f.accountId} accounts={accounts} balances={balancesById(state)} emptyLabel="Escolher depois" onChange={(v) => set("accountId", v)} />
          )}</Field>
        </div>

        <fieldset className="debt-inst">
          <legend>Parcela mensal (opcional)</legend>
          <div className="grid3">
            <Field label="Valor da parcela">{(id) => <MoneyInput id={id} value={f.installment} onChange={(v) => set("installment", v)} />}</Field>
            <Field label="Dia do vencimento">{(id) => <input id={id} type="number" min={1} max={31} value={f.dueDay ?? ""} onChange={(e) => set("dueDay", intOrNull(e.target.value))} placeholder="Ex.: 10" />}</Field>
            <Field label="Parcelas restantes">{(id) => <input id={id} type="number" min={1} max={600} value={f.installmentsLeft ?? ""} onChange={(e) => set("installmentsLeft", intOrNull(e.target.value))} placeholder="Até quitar" />}</Field>
          </div>
          <p className="hint">{hasInstallment
            ? <>A parcela entra sozinha no calendário, no fluxo de caixa e nos lançamentos a pagar. Quando você marcar como paga, o saldo da dívida cai.</>
            : <>Com valor e dia, as parcelas entram na projeção do seu dinheiro automaticamente. Sem parcela fixa (ex.: dívida com alguém), registre os pagamentos quando fizer.</>}</p>
        </fieldset>

        <Field label="Observações">{(id) => <input id={id} value={f.notes} onChange={(e) => set("notes", e.target.value)} maxLength={120} placeholder="Número do contrato, combinado…" />}</Field>
        <Field label="Ícone">{() => <IconPicker value={f.icon} onChange={(i) => set("icon", i)} color={f.color} />}</Field>
        <Field label="Cor">{() => <ColorPicker value={f.color} onChange={(c) => set("color", c)} />}</Field>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- pagamento e ajuste

function PaymentForm({ debt, onClose }: { debt: Debt; onClose: () => void }) {
  const { state, run, today } = useApp();
  const info = useDebtInfo(debt);
  const [amount, setAmount] = useState<number | null>(debt.installment ? Math.min(debt.installment, info.st.balance) : null);
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const accounts = state.accounts.filter((a) => !a.archived);
  const [acc, setAcc] = useState<string | null>(debt.accountId ?? accounts.find((a) => a.includeInTotal)?.id ?? null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const quits = (amount ?? 0) >= info.st.balance;
    if (run((s) => A.registerDebtPayment(s, debt.id, { amount: amount ?? 0, date, accountId: acc ?? "", note }, today), quits ? `“${debt.name}” quitada! 🎉` : "Pagamento registrado.", { undoable: true })) onClose();
  };
  return (
    <Modal title={`Pagar: ${debt.name}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="debtpay">Registrar pagamento</Button></>}>
      <form id="debtpay" onSubmit={submit} className="txform k-expense">
        <Field label="Valor" hint={<>Saldo devedor estimado: <b>{formatBRL(info.st.balance)}</b></>}>{(id) => <MoneyInput id={id} big value={amount} onChange={setAmount} />}</Field>
        <div className="btn-row">
          {debt.installment && <button type="button" className="chip" onClick={() => setAmount(Math.min(debt.installment!, info.st.balance))}>Valor da parcela</button>}
          <button type="button" className="chip" onClick={() => setAmount(info.st.balance)}>Quitar tudo ({formatBRL(info.st.balance)})</button>
        </div>
        <div className="grid2">
          <Field label="Data">{(id) => <input id={id} type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} required />}</Field>
          <Field label="Saiu de qual conta?">{(id) => <SourceSelect id={id} rawAccounts value={acc} accounts={accounts} balances={balancesById(state)} onChange={setAcc} />}</Field>
        </div>
        <Field label="Observação">{(id) => <input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} placeholder="Ex.: amortização extra" />}</Field>
        <p className="hint">Vira uma despesa paga na conta (categoria “Dívidas”) e abate o saldo. {info.recActive && <>Para a parcela do mês, você também pode só marcar “Paguei” nela, nos lançamentos ou no calendário.</>}</p>
      </form>
    </Modal>
  );
}

function AdjustForm({ debt, onClose }: { debt: Debt; onClose: () => void }) {
  const { run, today } = useApp();
  const info = useDebtInfo(debt);
  const [balance, setBalance] = useState<number | null>(info.st.balance);
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (run((s) => A.adjustDebtBalance(s, debt.id, { date, balance: balance ?? 0, note }), "Saldo ajustado.", { undoable: true })) onClose();
  };
  return (
    <Modal title="Ajustar saldo devedor" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="debtadj">Ajustar</Button></>}>
      <form id="debtadj" onSubmit={submit} className="stackf">
        <p className="hint">O Plutus estima o saldo com os juros informados, mas bancos calculam por dia e somam IOF, seguros e tarifas. Quando o credor mostrar o saldo de verdade, coloque aqui — ele passa a valer a partir dessa data.</p>
        <div className="grid2">
          <Field label="Saldo devedor informado pelo credor">{(id) => <MoneyInput id={id} value={balance} onChange={setBalance} />}</Field>
          <Field label="Em qual data" hint="Antes dos pagamentos desse dia.">{(id) => <input id={id} type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} required />}</Field>
        </div>
        <Field label="Observação">{(id) => <input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} placeholder="Ex.: extrato do app" />}</Field>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- cartão e detalhe

function payoffLine(info: ReturnType<typeof useDebtInfo>, d: Debt) {
  if (info.st.done) return <>Quitada.</>;
  if (!d.installment) return <>Sem parcela fixa — registre os pagamentos quando fizer.</>;
  if (info.proj.neverEnds) return <><LuTriangleAlert className="warn-ic" /> A parcela não cobre os juros do mês (<Money cents={info.interest} />): a dívida não diminui.</>;
  if (!info.proj.payoffDate) return null;
  return <>Quitação prevista em <b>{formatMonth(monthKey(info.proj.payoffDate))}</b> ({info.proj.months} {info.proj.months === 1 ? "parcela" : "parcelas"}){info.proj.totalInterest > 0 && <> · <Money cents={info.proj.totalInterest} /> de juros até lá</>}</>;
}

/** Ordem das mordidas: do canto de cima à direita, contornando a casca. */
const BITES: [number, number][] = [[54, 12], [43, 7], [57, 25], [31, 6], [56, 38], [19, 8], [53, 50], [9, 16]];

/**
 * Tema Toasts: a dívida é uma torrada que vai sendo comida conforme você paga
 * (uma mordida a cada ~12% quitado). Quanto mais altos os juros, mais queimada ela está.
 */
function DebtToast({ progress, rate, done }: { progress: number; rate: number | null; done: boolean }) {
  const uid = "dt" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const r = rate ?? 0;
  const [fill, crust] = r >= 5 ? ["#7a3f14", "#4e2a10"] : r >= 2 ? ["#d99a55", "#8f4f1f"] : r > 0 ? ["#efc78a", "#a8642c"] : ["#f8e2b8", "#b9773a"];
  const bites = done ? BITES.length : Math.min(BITES.length - 1, Math.floor(progress * BITES.length));
  const label = done ? "Torrada comida: dívida quitada" : `Torrada ${Math.round(progress * 100)}% comida`;
  return (
    <svg className="debt-toast" width="78" height="70" viewBox="0 0 66 60" role="img" aria-label={label}>
      <defs>
        <mask id={`${uid}-m`}>
          <rect width="66" height="60" fill="#fff" />
          {BITES.slice(0, bites).map(([x, y], i) => <circle key={i} cx={x} cy={y} r={i % 2 ? 9 : 10.5} fill="#000" />)}
        </mask>
      </defs>
      {/* prato */}
      <ellipse cx="33" cy="53" rx="31" ry="6.5" fill="#fff" stroke="#3b5fb8" strokeWidth="1.5" />
      {done ? (
        <g fill={crust}>
          <circle cx="22" cy="51" r="1.6" /><circle cx="30" cy="54" r="1.2" /><circle cx="38" cy="51.5" r="1.8" /><circle cx="45" cy="54" r="1.1" /><circle cx="27" cy="49.5" r="1" />
          <path d="M33 30l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9Z" fill="#f4c84a" stroke="#b8860b" strokeWidth=".8" />
        </g>
      ) : (
        <g mask={`url(#${uid}-m)`}>
          <path d="M11 50V22C7.5 20.6 6.4 16.6 8.2 13.2 11 8 18 5 33 5s22 3 24.8 8.2c1.8 3.4.7 7.4-2.8 8.8V50c0 1.7-1.3 3-3 3H14c-1.7 0-3-1.3-3-3Z" fill={fill} stroke={crust} strokeWidth="3" strokeLinejoin="round" />
          <circle cx="24" cy="24" r=".9" fill={crust} opacity=".6" /><circle cx="38" cy="30" r=".9" fill={crust} opacity=".6" /><circle cx="30" cy="40" r=".9" fill={crust} opacity=".6" /><circle cx="44" cy="20" r=".9" fill={crust} opacity=".6" />
        </g>
      )}
    </svg>
  );
}

function DebtCard({ d, onOpen, onPay }: { d: Debt; onOpen: () => void; onPay: () => void }) {
  const info = useDebtInfo(d);
  return (
    <article className={`debt ${info.st.done ? "done" : ""} ${d.archived ? "archived" : ""}`} style={{ ["--c" as string]: d.color }}>
      <button className="debt-head" onClick={onOpen} aria-label={`Abrir ${d.name}`}>
        <IconDot name={d.icon} color={d.color} size={42} />
        <span className="debt-title"><strong>{d.name}</strong><small>{[d.creditor, DEBT_KIND_LABEL[d.kind].split(" (")[0]].filter(Boolean).join(" · ")}</small></span>
        {info.st.done ? <Badge tone="ok"><LuCircleCheck /> Quitada</Badge> : info.proj.neverEnds ? <Badge tone="bad">Não diminui</Badge> : d.monthlyRate ? <Badge tone={d.monthlyRate >= 5 ? "bad" : d.monthlyRate >= 2 ? "warn" : "muted"}>{pctText(d.monthlyRate)}% a.m.</Badge> : <Badge tone="muted">Sem juros</Badge>}
      </button>
      <div className="debt-body">
        <DebtToast progress={info.st.progress} rate={d.monthlyRate} done={info.st.done} />
        <div className="debt-nums">
          <span><small>Saldo devedor</small><Money cents={info.st.balance} className="n2" /></span>
          {d.originalAmount ? <span className="debt-of">de <Money cents={d.originalAmount} /></span> : null}
        </div>
        <Progress value={info.st.progress} tone="ok" />
        <p className="debt-line">
          {d.installment && !info.st.done ? <><Money cents={d.installment} />/mês{d.dueDay ? <> · vence dia {d.dueDay}</> : null}{info.nextPending ? <> · {info.nextPending.overdue ? <b className="t-out">parcela atrasada ({formatDate(info.nextPending.date).slice(0, 5)})</b> : <>próxima {formatDate(info.nextPending.date).slice(0, 5)}</>}</> : null}<br /></> : null}
          {payoffLine(info, d)}
        </p>
        {!info.st.done && (
          <div className="goal-actions">
            <Button variant="primary" icon={<LuHandCoins />} onClick={onPay}>Pagar</Button>
            <Button variant="soft" onClick={onOpen}>Detalhes</Button>
          </div>
        )}
      </div>
    </article>
  );
}

function DebtDetail({ d, onClose, onEdit, onPay, onAdjust }: { d: Debt; onClose: () => void; onEdit: () => void; onPay: () => void; onAdjust: () => void }) {
  const { state, today, run } = useApp();
  const ui = useUI();
  const info = useDebtInfo(d);
  const acc = state.accounts.find((a) => a.id === d.accountId);
  const chart = useMemo(() => [{ date: today, balance: info.st.balance }, ...info.proj.schedule.slice(0, 240)], [info, today]);
  type Item = { key: string; date: string; title: string; sub: string; amount: number; tone: "out" | "muted"; del?: () => void };
  const items: Item[] = [
    ...debtPayments(state, d).map((t) => ({
      key: t.id, date: t.paidAt ?? t.date, title: t.recurrence ? "Parcela paga" : "Pagamento",
      sub: [state.accounts.find((a) => a.id === t.accountId)?.name, t.notes].filter(Boolean).join(" · "), amount: -t.amount, tone: "out" as const,
      del: t.recurrence ? undefined : async () => {
        if (await ui.confirm({ title: "Excluir pagamento?", danger: true, confirmLabel: "Excluir", text: "O lançamento sai da conta e o valor volta para o saldo da dívida." }))
          run((s) => A.deleteTransaction(s, t.id), "Pagamento excluído.", { undoable: true });
      },
    })),
    ...d.adjustments.map((a) => ({
      key: a.id, date: a.date, title: "Saldo ajustado", sub: a.note || "informado pelo credor", amount: a.balance, tone: "muted" as const,
      del: async () => {
        if (await ui.confirm({ title: "Excluir ajuste?", danger: true, confirmLabel: "Excluir", text: "O saldo volta a ser estimado a partir do ajuste anterior (ou do cadastro)." }))
          run((s) => A.deleteDebtAdjustment(s, d.id, a.id), "Ajuste excluído.", { undoable: true });
      },
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <Modal wide title={d.name} onClose={onClose} footer={<>
      <IconButton label="Excluir dívida" onClick={async () => {
        if (await ui.confirm({ title: `Excluir “${d.name}”?`, danger: true, confirmLabel: "Excluir dívida", text: "A dívida e as parcelas futuras não pagas saem. Pagamentos já feitos continuam como despesas nos lançamentos (o dinheiro saiu)." })) {
          run((s) => A.deleteDebt(s, d.id, today), "Dívida excluída.", { undoable: true }); onClose();
        }
      }}><LuTrash2 /></IconButton>
      <IconButton label={d.archived ? "Reativar" : "Arquivar"} onClick={() => { run((s) => A.setDebtArchived(s, d.id, !d.archived, today), d.archived ? "Dívida reativada." : "Dívida arquivada (parcelas futuras encerradas).", { undoable: true }); onClose(); }}>{d.archived ? <LuArchiveRestore /> : <LuArchive />}</IconButton>
      <span className="spacer" />
      <Button icon={<LuPencil />} onClick={onEdit}>Editar</Button>
      <Button icon={<LuScale />} onClick={onAdjust}>Ajustar saldo</Button>
      {!info.st.done && <Button variant="primary" icon={<LuHandCoins />} onClick={onPay}>Pagar</Button>}
    </>}>
      <div className="stackf">
        <div className="gd-top">
          <div><small>Saldo devedor</small><Money cents={info.st.balance} className="n2" /></div>
          <div><small>Já pago</small><Money cents={info.st.paidTotal} className="n2" /></div>
          <div><small>Juros por mês (hoje)</small><Money cents={info.interest} className="n2" /></div>
          <div><small>Quitação</small><span className="n2">{info.st.done ? "Quitada" : info.proj.payoffDate ? formatMonthShort(monthKey(info.proj.payoffDate)) : "—"}</span></div>
        </div>
        {info.st.done && info.recActive && (
          <div className="debt-alert ok">
            <span><LuCircleCheck /> O saldo chegou a zero, mas a parcela ainda está programada.</span>
            <Button variant="soft" onClick={() => run((s) => A.endDebtInstallments(s, d.id, today), "Parcelas futuras encerradas.", { undoable: true })}>Encerrar parcelas</Button>
          </div>
        )}
        {!info.st.done && info.proj.neverEnds && (
          <div className="debt-alert bad"><span><LuTriangleAlert /> Com <Money cents={d.installment ?? 0} /> por mês e juros de {pctText(d.monthlyRate)}% a.m., a parcela só cobre (ou nem cobre) os juros de <Money cents={info.interest} />. Vale renegociar ou pagar mais por mês.</span></div>
        )}
        {chart.length > 1 && (
          <>
            <h3 className="sub-h">Como o saldo cai pagando a parcela</h3>
            <BalanceLine data={chart} height={170} markToday={false} step={false} fmtX={(x) => formatMonthShort(monthKey(x))} />
          </>
        )}
        <dl className="facts">
          <div><dt>Tipo</dt><dd>{DEBT_KIND_LABEL[d.kind]}</dd></div>
          <div><dt>Credor</dt><dd>{d.creditor || "—"}</dd></div>
          <div><dt>Juros</dt><dd>{d.monthlyRate ? `${pctText(d.monthlyRate)}% ao mês` : "Sem juros"}</dd></div>
          <div><dt>Parcela</dt><dd>{d.installment ? <><Money cents={d.installment} />{d.dueDay ? ` · dia ${d.dueDay}` : ""}{d.installmentsLeft ? ` · ${d.installmentsLeft}x` : ""}</> : "—"}</dd></div>
          <div><dt>Paga com</dt><dd>{acc?.name ?? "—"}</dd></div>
          <div><dt>Saldo conhecido em</dt><dd>{formatDate(info.st.anchorDate)}{info.st.interestSinceAnchor > 0 && <> · +<Money cents={info.st.interestSinceAnchor} /> de juros estimados</>}</dd></div>
          {d.recurrenceId && <div><dt>Parcelas automáticas</dt><dd>{info.recActive ? "Ativas" : "Encerradas"}</dd></div>}
          {d.notes && <div><dt>Observações</dt><dd>{d.notes}</dd></div>}
        </dl>
        <h3 className="sub-h">Histórico</h3>
        <ul className="rows">
          {items.map((it) => (
            <li key={it.key} className="row">
              <IconDot name={it.tone === "out" ? "coins" : "flag"} color={it.tone === "out" ? "#3fbf9f" : "#6b7a99"} size={30} />
              <div className="row-main"><strong>{it.title}</strong><small>{formatDate(it.date)}{it.sub ? ` · ${it.sub}` : ""}</small></div>
              <Money cents={it.amount} tone={it.tone === "out" ? "auto" : "muted"} sign={it.tone === "out"} />
              <div className="row-actions show">{it.del && <IconButton label="Excluir" onClick={it.del}><LuTrash2 /></IconButton>}</div>
            </li>
          ))}
          <li className="row"><IconDot name="flag" color="#6b7a99" size={30} /><div className="row-main"><strong>Saldo no cadastro</strong><small>{formatDate(d.balanceDate)}</small></div><Money cents={d.balance} tone="muted" /></li>
        </ul>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- plano para quitar

function PayoffPlan({ debts }: { debts: Debt[] }) {
  const { state, today } = useApp();
  const [extra, setExtra] = useState<number | null>(20000);
  const [strategy, setStrategy] = useState<PayoffStrategy>("avalanche");
  const plan: PlanDebt[] = debts.map((d) => ({ id: d.id, balance: debtStatus(state, d, today).balance, ratePct: d.monthlyRate, minPayment: d.installment ?? 0 })).filter((p) => p.balance > 0);
  const byId = Object.fromEntries(debts.map((d) => [d.id, d]));
  const result = simulatePlan(plan, extra ?? 0, strategy);
  const other = simulatePlan(plan, extra ?? 0, strategy === "avalanche" ? "snowball" : "avalanche");
  const base = simulatePlan(plan, 0, strategy);
  const when = (months: number) => formatMonth(monthKey(addMonths(today, months)));
  const totalMin = sum(plan.map((p) => p.minPayment));
  if (plan.length === 0) return null;
  return (
    <Panel title="Plano para ficar livre das dívidas" className="span2">
      <div className="plan-grid">
        <div className="stackf">
          <Field label="Quanto dá para pagar a mais por mês?" hint={<>Além das parcelas (<b>{formatBRL(totalMin)}</b>/mês). O valor de cada dívida quitada passa a reforçar a próxima.</>}>{(id) => <MoneyInput id={id} value={extra} onChange={setExtra} />}</Field>
          <Field label="Estratégia">{() => (
            <Segmented label="Estratégia" value={strategy} onChange={setStrategy} options={[{ value: "avalanche", label: "Avalanche" }, { value: "snowball", label: "Bola de neve" }]} />
          )}</Field>
          <p className="hint">{strategy === "avalanche"
            ? "Avalanche: o dinheiro extra vai primeiro para os juros mais altos. É a que paga menos juros no total."
            : "Bola de neve: o dinheiro extra vai primeiro para a menor dívida. Você quita uma mais rápido — bom para manter o ânimo."}</p>
        </div>
        <div className="stackf">
          {!result.feasible ? (
            <div className="debt-alert bad"><span><LuTriangleAlert /> Com esse valor, os pagamentos não vencem os juros — as dívidas não acabam. Aumente o valor extra ou renegocie as taxas mais altas.</span></div>
          ) : (
            <>
              <div className="gd-top">
                <div><small>Livre das dívidas em</small><span className="n2">{when(result.months)}</span></div>
                <div><small>Juros no total</small><Money cents={result.totalInterest} className="n2" /></div>
                {base.feasible && base.months > result.months && <div><small>Mais cedo que só as parcelas</small><span className="n2">{base.months - result.months} {base.months - result.months === 1 ? "mês" : "meses"}</span></div>}
                {base.feasible && base.totalInterest > result.totalInterest && <div><small>Economia de juros</small><Money cents={base.totalInterest - result.totalInterest} tone="in" className="n2" /></div>}
              </div>
              {other.feasible && other.totalInterest !== result.totalInterest && (
                <p className="hint">{STRATEGY_LABEL[strategy === "avalanche" ? "snowball" : "avalanche"].split(" — ")[0]} pagaria <b>{formatBRL(Math.abs(other.totalInterest - result.totalInterest))}</b> {other.totalInterest > result.totalInterest ? "a mais" : "a menos"} de juros{other.months !== result.months ? <> e terminaria em {when(other.months)}</> : null}.</p>
              )}
              <ol className="plan-order">
                {result.order.filter((id) => result.payoffMonth[id] !== undefined).map((id) => (
                  <li key={id}>
                    <IconDot name={byId[id].icon} color={byId[id].color} size={30} />
                    <span className="po-txt"><strong>{byId[id].name}</strong><small>{byId[id].monthlyRate ? `${pctText(byId[id].monthlyRate)}% a.m.` : "sem juros"} · <Money cents={plan.find((p) => p.id === id)!.balance} /></small></span>
                    <b>{when(result.payoffMonth[id])}</b>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- página

export function Debts() {
  const { state, today } = useApp();
  const [form, setForm] = useState<Draft | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [pay, setPay] = useState<string | null>(null);
  const [adjust, setAdjust] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const debts = state.debts ?? [];
  const active = debts.filter((d) => !d.archived);
  const archived = debts.filter((d) => d.archived);
  const status = active.map((d) => ({ d, st: debtStatus(state, d, today) }));
  const open = status.filter((x) => !x.st.done);
  const totalOwed = sum(open.map((x) => x.st.balance));
  const monthlyInst = sum(open.map((x) => (x.d.installment ?? 0)));
  const monthlyInt = sum(open.map((x) => monthlyInterest(x.st.balance, x.d.monthlyRate)));
  const list = (showArchived ? archived : active).slice().sort((a, b) => Number(debtStatus(state, a, today).done) - Number(debtStatus(state, b, today).done) || (b.monthlyRate ?? 0) - (a.monthlyRate ?? 0));
  const mainAcc = state.accounts.find((a) => !a.archived && a.includeInTotal)?.id ?? null;
  const detailDebt = debts.find((d) => d.id === detail);
  const payDebt = debts.find((d) => d.id === pay);
  const adjDebt = debts.find((d) => d.id === adjust);

  return (
    <div className="page">
      <header className="page-h">
        <div><p className="eyebrow">Compromissos</p><h1>Dívidas</h1></div>
        <Button variant="primary" icon={<LuPlus />} onClick={() => setForm(blank(today, mainAcc))}>Nova dívida</Button>
      </header>

      {debts.length === 0 ? (
        <Panel><Empty icon={<LuHandCoins size={28} />} title="Nenhuma dívida cadastrada" text="Empréstimo, financiamento, parcelamento de fatura, dinheiro emprestado de alguém… Cadastre quanto deve, os juros e a parcela: o Plutus mostra quando você fica livre, quanto vai de juros e qual pagar primeiro." action={<Button variant="primary" onClick={() => setForm(blank(today, mainAcc))}>Cadastrar a primeira dívida</Button>} /></Panel>
      ) : (
        <>
          <div className="kpis k4">
            <div><small>Total devido</small><Money cents={totalOwed} tone={totalOwed > 0 ? "out" : undefined} className="n2" /><span className="kpi-sub">{open.length} {open.length === 1 ? "dívida em aberto" : "dívidas em aberto"}</span></div>
            <div><small>Parcelas por mês</small><Money cents={monthlyInst} className="n2" /></div>
            <div><small>Juros por mês (estimado)</small><Money cents={monthlyInt} className="n2" /><span className="kpi-sub">o que a dívida cresce se nada for pago</span></div>
            <div><small>Quitadas</small><span className="n2">{status.length - open.length} <small className="kpi-sub" style={{ display: "inline" }}>de {status.length}</small></span></div>
          </div>
          {archived.length > 0 && (
            <div className="btn-row">
              <button className={`chip ${!showArchived ? "on" : ""}`} onClick={() => setShowArchived(false)}>Ativas ({active.length})</button>
              <button className={`chip ${showArchived ? "on" : ""}`} onClick={() => setShowArchived(true)}>Arquivadas ({archived.length})</button>
            </div>
          )}
          <div className="goal-grid">
            {list.map((d) => <DebtCard key={d.id} d={d} onOpen={() => setDetail(d.id)} onPay={() => setPay(d.id)} />)}
          </div>
          {!showArchived && open.length > 0 && <PayoffPlan debts={open.map((x) => x.d)} />}
          <p className="foot-note"><LuCalendarClock style={{ verticalAlign: "-2px" }} /> Saldos com juros são estimativas (juros compostos mensais). Bancos calculam por dia e somam IOF e tarifas — use “Ajustar saldo” quando tiver o valor oficial.</p>
        </>
      )}

      {detailDebt && !form && !pay && !adjust && (
        <DebtDetail d={detailDebt} onClose={() => setDetail(null)} onEdit={() => setForm(toDraft(detailDebt))} onPay={() => setPay(detailDebt.id)} onAdjust={() => setAdjust(detailDebt.id)} />
      )}
      {form && <DebtForm draft={form} onClose={() => setForm(null)} />}
      {payDebt && <PaymentForm debt={payDebt} onClose={() => setPay(null)} />}
      {adjDebt && <AdjustForm debt={adjDebt} onClose={() => setAdjust(null)} />}
    </div>
  );
}

function toDraft(d: Debt): Draft {
  const { adjustments, recurrenceId, createdAt, ...rest } = d;
  void adjustments; void recurrenceId; void createdAt;
  return rest;
}
