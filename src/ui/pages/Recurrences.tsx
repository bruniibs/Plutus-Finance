import React, { useMemo, useState } from "react";
import { LuCheck, LuPause, LuPencil, LuPlay, LuPlus, LuRepeat, LuScanSearch, LuSplit, LuTrash2, LuTrendingUp, LuX } from "react-icons/lu";
import type { Frequency, Recurrence } from "../../domain/types";
import { addDays, formatDate, formatMonthShort, relativeDay } from "../../domain/dates";
import { detectSubscriptions, priceAlerts, type DetectedSubscription } from "../../domain/subscriptions";
import { FREQUENCY_LABEL, frequencyText, monthlyEquivalent, nextOccurrence, occurrencesBetween } from "../../domain/recurrence";
import { formatBRL, sum } from "../../domain/money";
import { isSplit } from "../../domain/splits";
import { splitNames, splitTitle } from "./Transactions";
import { SplitEditor, rowsFromSplits, splitRemainder, splitsFromRows, type SplitRow } from "../components/SplitEditor";
import * as A from "../../store/actions";
import { useApp } from "../../store/store";
import { useUI } from "../ui";
import { IconDot } from "../icons";
import { Badge, Button, Empty, Field, IconButton, Modal, Money, MoneyInput, Panel, Segmented, Toggle } from "../components/kit";
import { CategorySelect, SourceSelect } from "../components/pickers";
import { PAYMENT_METHODS } from "../../store/defaults";

type Draft = A.RecurrenceInput;

export const blankRecurrence = (accountId: string | null, today: string, over: Partial<Draft> = {}): Draft => ({
  name: "", kind: "expense", amount: 0, frequency: "monthly", custom: null, startDate: today, endDate: null, categoryId: null,
  accountId, cardId: null, isSubscription: false, active: true, paymentMethod: "Pix", notes: "", tags: [], backfillPaid: false, ...over,
});

export function RecurrenceForm({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { state, run, today } = useApp();
  const [f, setF] = useState<Draft>(draft);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setF((p) => ({ ...p, [k]: v }));
  const editing = !!f.id;
  const accounts = state.accounts.filter((a) => !a.archived);
  const cards = state.cards.filter((c) => !c.archived);
  const source = f.cardId ? "card:" + f.cardId : "acc:" + (f.accountId ?? "");
  const preview = useMemo(() => {
    if (!f.startDate) return [];
    const r = { ...f, id: "x", since: f.startDate, skipped: [], createdAt: "" } as Recurrence;
    return occurrencesBetween(r, f.startDate, addDays(f.startDate, 800)).slice(0, 4);
  }, [f]);
  const pastCount = !editing && f.startDate < today ? preview.filter((d) => d < today).length : 0;
  const [rows, setRows] = useState<SplitRow[]>(() => rowsFromSplits(draft.splits, draft.categoryId));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const rest = splitRemainder(rows, f.amount);
    if (rows.length && rest < 0) {
      run(() => { throw new A.ValidationError(`As categorias somam ${formatBRL(-rest)} a mais que o valor de cada cobrança.`); });
      return;
    }
    const input = { ...f, splits: splitsFromRows(rows, f.categoryId, f.amount) };
    if (run((s) => A.saveRecurrence(s, input, today), editing ? "Recorrência atualizada. Cobranças futuras ajustadas." : "Recorrência criada.", { undoable: true })) onClose();
  };

  return (
    <Modal title={editing ? "Editar recorrência" : "Nova recorrência"} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="recform">Salvar</Button></>}>
      <form id="recform" onSubmit={submit} className={`txform k-${f.kind}`}>
        {!editing && <Segmented label="Tipo" value={f.kind} onChange={(k) => { setRows([]); setF((p) => ({ ...p, kind: k, categoryId: null, cardId: k === "income" ? null : p.cardId, accountId: k === "income" && !p.accountId ? accounts[0]?.id ?? null : p.accountId })); }} options={[{ value: "expense", label: "Despesa fixa" }, { value: "income", label: "Receita fixa" }]} />}
        <Field label="Valor de cada cobrança">{(id) => <MoneyInput id={id} big value={f.amount || null} onChange={(v) => set("amount", v ?? 0)} />}</Field>
        <div className="grid2">
          <Field label="Nome">{(id) => <input id={id} value={f.name} onChange={(e) => set("name", e.target.value)} required maxLength={60} placeholder={f.kind === "income" ? "Ex.: Salário" : "Ex.: Internet"} />}</Field>
          <Field label={rows.length ? "Categoria principal" : "Categoria"}>{(id) => <CategorySelect id={id} kind={f.kind} value={f.categoryId} onChange={(v) => set("categoryId", v)} categories={state.categories} />}</Field>
          <Field label="Frequência">{(id) => (
            <select id={id} value={f.frequency} onChange={(e) => setF((p) => ({ ...p, frequency: e.target.value as Frequency, custom: e.target.value === "custom" ? p.custom ?? { every: 1, unit: "months" } : null }))}>
              {Object.entries(FREQUENCY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          )}</Field>
          {f.frequency === "custom" && (
            <Field label="Repetir a cada">{(id) => (
              <div className="inline2">
                <input id={id} type="number" min={1} max={365} value={f.custom?.every ?? 1} onChange={(e) => set("custom", { every: Number(e.target.value), unit: f.custom?.unit ?? "months" })} />
                <select aria-label="Unidade" value={f.custom?.unit ?? "months"} onChange={(e) => set("custom", { every: f.custom?.every ?? 1, unit: e.target.value as "days" | "months" })}>
                  <option value="days">dias</option><option value="months">meses</option>
                </select>
              </div>
            )}</Field>
          )}
          <Field label={f.kind === "income" ? "Entra em" : "Cobrado em"}>{(id) => (
            <SourceSelect id={id} value={source} accounts={accounts} cards={f.kind === "expense" ? cards : []}
              onChange={(v) => { if (!v) return; const [t, x] = v.split(":"); setF((p) => ({ ...p, cardId: t === "card" ? x : null, accountId: t === "acc" ? x : null })); }} />
          )}</Field>
          <Field label="Primeira cobrança" hint="Define o dia das próximas.">{(id) => <input id={id} type="date" value={f.startDate} onChange={(e) => set("startDate", e.target.value)} required />}</Field>
          <Field label="Termina em (opcional)">{(id) => <input id={id} type="date" value={f.endDate ?? ""} min={f.startDate} onChange={(e) => set("endDate", e.target.value || null)} />}</Field>
        </div>
        <SplitEditor kind={f.kind} total={f.amount || null} main={f.categoryId} rows={rows} onChange={setRows} compact
          title={f.kind === "income" ? "De onde vem cada parte?" : "Que outras categorias entram em cada cobrança?"} />
        {preview.length > 0 && <p className="card-hint"><LuRepeat /> Próximas: {preview.map((d) => formatDate(d)).join(" · ")}{f.frequency !== "monthly" && f.amount > 0 && <> — equivale a <b><Money cents={monthlyEquivalent({ ...f } as Recurrence)} /></b> por mês</>}</p>}
        {pastCount > 0 && (
          <Toggle checked={!!f.backfillPaid} onChange={(v) => set("backfillPaid", v)} label={`Registrar as ${pastCount > 3 ? "" : pastCount + " "}cobranças anteriores a hoje como já pagas`} />
        )}
        {f.kind === "expense" && <Toggle checked={f.isSubscription} onChange={(v) => set("isSubscription", v)} label="É uma assinatura (streaming, app, serviço)" />}
        {!f.cardId && <Field label="Forma de pagamento">{(id) => (
          <select id={id} value={f.paymentMethod} onChange={(e) => set("paymentMethod", e.target.value)}>
            {PAYMENT_METHODS.filter((m) => m !== "Crédito").map((m) => <option key={m}>{m}</option>)}
          </select>
        )}</Field>}
        {editing && <p className="hint">Mudanças valem para as cobranças de hoje em diante que ainda não foram pagas. O histórico não muda.</p>}
      </form>
    </Modal>
  );
}

export function Recurrences() {
  const { state, today, run } = useApp();
  const ui = useUI();
  const [form, setForm] = useState<Draft | null>(null);
  const firstAcc = state.accounts.find((a) => !a.archived)?.id ?? null;

  const active = state.recurrences.filter((r) => r.active);
  const subs = active.filter((r) => r.kind === "expense" && r.isSubscription);
  const bills = active.filter((r) => r.kind === "expense" && !r.isSubscription);
  const incomes = active.filter((r) => r.kind === "income");
  const paused = state.recurrences.filter((r) => !r.active);
  const monthly = (list: Recurrence[]) => sum(list.map(monthlyEquivalent));
  const in30 = sum(active.filter((r) => r.kind === "expense").map((r) => occurrencesBetween(r, today, addDays(today, 30)).filter((d) => !r.skipped.includes(d)).length * r.amount));

  const del = async (r: Recurrence) => {
    if (await ui.confirm({ title: `Excluir “${r.name}”?`, danger: true, confirmLabel: "Excluir", text: "A regra deixa de existir e as cobranças de hoje em diante que ainda não foram pagas saem. O que já foi pago continua no histórico." }))
      run((s) => A.deleteRecurrence(s, r.id, today), "Recorrência excluída.", { undoable: true });
  };

  const Row = ({ r }: { r: Recurrence }) => {
    const cat = state.categories.find((c) => c.id === r.categoryId);
    const card = state.cards.find((c) => c.id === r.cardId);
    const acc = state.accounts.find((a) => a.id === r.accountId);
    const next = nextOccurrence(r, today);
    const eq = monthlyEquivalent(r);
    return (
      <li className={`row rec-row ${r.active ? "" : "paused"}`}>
        <IconDot name={cat?.icon ?? "repeat"} color={cat?.color ?? "#8b74f0"} />
        <button className="row-main as-btn" onClick={() => setForm({ ...r })}>
          <strong>{r.name}</strong>
          <small>{frequencyText(r)}{isSplit(r) && <> · <span className="split-label" title={splitTitle(state, r)}><LuSplit aria-label="dividido" /> {splitNames(state, r)}</span></>} · {card ? `${card.nickname || card.name} (crédito)` : acc?.name ?? "—"}{r.endDate && ` · até ${formatDate(r.endDate)}`}</small>
        </button>
        <div className="rec-next">
          <small>{r.active ? "Próxima" : "Pausada"}</small>
          <span>{next ? relativeDay(next, today) : "—"}</span>
        </div>
        <div className="row-end">
          <Money cents={r.kind === "income" ? r.amount : -r.amount} tone="auto" sign />
          {r.frequency !== "monthly" && <small className="eq"><Money cents={eq} tone="muted" />/mês</small>}
        </div>
        <div className="row-actions show">
          <IconButton label={r.active ? "Pausar" : "Reativar"} onClick={() => run((s) => A.setRecurrenceActive(s, r.id, !r.active, today), r.active ? "Recorrência pausada." : "Recorrência reativada.", { undoable: true })}>{r.active ? <LuPause /> : <LuPlay />}</IconButton>
          <IconButton label="Editar" onClick={() => setForm({ ...r })}><LuPencil /></IconButton>
          <IconButton label="Excluir" onClick={() => del(r)}><LuTrash2 /></IconButton>
        </div>
      </li>
    );
  };

  const Section = ({ title, list, total }: { title: string; list: Recurrence[]; total?: number }) => list.length ? (
    <Panel title={<>{title} <Badge>{list.length}</Badge></>} action={total != null ? <span className="sec-total">≈ <Money cents={total} /> por mês</span> : undefined}>
      <ul className="rows">{[...list].sort((a, b) => (nextOccurrence(a, today) ?? "9").localeCompare(nextOccurrence(b, today) ?? "9")).map((r) => <Row key={r.id} r={r} />)}</ul>
    </Panel>
  ) : null;

  return (
    <div className="page">
      <header className="page-h">
        <div><p className="eyebrow">O que se repete</p><h1>Recorrências e assinaturas</h1></div>
        <Button variant="primary" icon={<LuPlus />} onClick={() => setForm(blankRecurrence(firstAcc, today))} disabled={!firstAcc}>Nova recorrência</Button>
      </header>

      <div className="kpis k4">
        <div><small>Assinaturas por mês</small><Money cents={monthly(subs)} tone="out" className="n2" /><span className="kpi-sub">{subs.length} ativas · <Money cents={monthly(subs) * 12} /> por ano</span></div>
        <div><small>Contas fixas por mês</small><Money cents={monthly(bills)} tone="out" className="n2" /></div>
        <div><small>Receitas fixas por mês</small><Money cents={monthly(incomes)} tone="in" className="n2" /></div>
        <div><small>Saídas fixas nos próximos 30 dias</small><Money cents={in30} className="n2" /></div>
      </div>

      <PriceAlerts />
      <Detected />

      {state.recurrences.length === 0 ? (
        <Panel><Empty icon={<LuRepeat size={28} />} title="Nada se repetindo ainda" text="Cadastre salário, aluguel, faculdade, internet e assinaturas. Elas viram lançamentos sozinhas a cada mês e entram na projeção do fluxo de caixa." action={<Button variant="primary" onClick={() => setForm(blankRecurrence(firstAcc, today))} disabled={!firstAcc}>Criar a primeira</Button>} /></Panel>
      ) : (
        <>
          <Section title="Assinaturas" list={subs} total={monthly(subs)} />
          <Section title="Contas fixas" list={bills} total={monthly(bills)} />
          <Section title="Receitas fixas" list={incomes} total={monthly(incomes)} />
          <Section title="Pausadas" list={paused} />
        </>
      )}
      <p className="foot-note">As cobranças do mês atual já aparecem em Lançamentos como pendentes. As dos meses seguintes entram na projeção e viram lançamento quando o mês chega — assim, mudar um valor não exige editar dezenas de lançamentos.</p>
      {form && <RecurrenceForm draft={form} onClose={() => setForm(null)} />}
    </div>
  );
}

/** Recorrências que passaram a ser cobradas mais caro. */
function PriceAlerts() {
  const { state, today, run } = useApp();
  const alerts = useMemo(() => priceAlerts(state, today), [state, today]);
  if (!alerts.length) return null;
  return (
    <Panel className="detect-panel" title={<><LuTrendingUp /> Ficou mais caro <Badge tone="warn">{alerts.length}</Badge></>}>
      <ul className="rows">
        {alerts.map((a) => (
          <li key={a.key} className="row detect-row">
            <div className="row-main">
              <strong>{a.name}</strong>
              <small>Cobrou <b><Money cents={a.to} /></b> em {formatDate(a.date)}, mas a recorrência está com <Money cents={a.from} /> (+<Money cents={a.to - a.from} />, <Money cents={(a.to - a.from) * 12} /> a mais por ano)</small>
            </div>
            <div className="detect-actions">
              <Button variant="soft" icon={<LuCheck />} onClick={() => run((s) => A.applyPriceAlert(s, a, today), `${a.name} atualizada para ${formatBRL(a.to)}.`, { undoable: true })}>Atualizar valor</Button>
              <Button icon={<LuX />} onClick={() => run((s) => A.dismissDetection(s, a.key), "Aviso ignorado.", { undoable: true })}>Ignorar</Button>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Gastos que se repetem e ainda não são recorrência. */
function Detected() {
  const { state, today, run } = useApp();
  const found = useMemo(() => detectSubscriptions(state, today), [state, today]);
  const [adopt, setAdopt] = useState<DetectedSubscription | null>(null);
  if (!found.length) return null;
  const sourceName = (d: DetectedSubscription) => {
    const card = state.cards.find((c) => c.id === d.cardId);
    return card ? `${card.nickname || card.name} (crédito)` : state.accounts.find((a) => a.id === d.accountId)?.name ?? "—";
  };
  return (
    <Panel className="detect-panel" title={<><LuScanSearch /> Encontradas no seu histórico <Badge tone="accent">{found.length}</Badge></>}
      action={<span className="sec-total">≈ <Money cents={sum(found.map((d) => d.yearly))} /> por ano</span>}>
      <p className="detect-lead">Estes gastos se repetem com valor parecido. Transforme em recorrência para ver na projeção e ser avisado se o preço subir.</p>
      <ul className="rows">
        {found.map((d) => {
          const cat = state.categories.find((c) => c.id === d.categoryId);
          return (
            <li key={d.key} className="row detect-row">
              <IconDot name={cat?.icon ?? "repeat"} color={cat?.color ?? "#8b74f0"} />
              <div className="row-main">
                <strong>{d.name} {d.priceChange && <Badge tone="warn"><LuTrendingUp /> subiu de {formatBRL(d.priceChange.from)} para {formatBRL(d.priceChange.to)}</Badge>}</strong>
                <small>
                  {d.frequency === "monthly" ? `Todo mês, por volta do dia ${d.day}` : `Todo ano, em ${formatDate(d.last).slice(0, 5)}`}
                  {" · "}{d.count} cobranças desde {formatMonthShort(d.first.slice(0, 7))} · {sourceName(d)}
                </small>
              </div>
              <div className="row-end">
                <Money cents={-d.amount} tone="auto" sign />
                <small className="eq"><Money cents={d.yearly} tone="muted" /> por ano</small>
              </div>
              <div className="detect-actions">
                <Button variant="soft" icon={<LuPlus />} onClick={() => setAdopt(d)}>Adicionar</Button>
                <Button icon={<LuX />} onClick={() => run((s) => A.dismissDetection(s, `sub:${d.key}`), `${d.name} não vai ser sugerida de novo.`, { undoable: true })}>Não é</Button>
              </div>
            </li>
          );
        })}
      </ul>
      {adopt && <AdoptForm det={adopt} onClose={() => setAdopt(null)} />}
    </Panel>
  );
}

function AdoptForm({ det, onClose }: { det: DetectedSubscription; onClose: () => void }) {
  const { state, today, run } = useApp();
  const [name, setName] = useState(det.name);
  const [isSub, setIsSub] = useState(true);
  const [categoryId, setCategoryId] = useState<string | null>(det.categoryId);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (run((s) => A.adoptSubscription(s, det, { name, isSubscription: isSub, categoryId }, today), `${name.trim() || det.name} virou ${isSub ? "assinatura" : "conta fixa"}.`, { undoable: true })) onClose();
  };
  return (
    <Modal title="Adicionar como recorrência" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="adoptform">Adicionar</Button></>}>
      <form id="adoptform" onSubmit={submit} className="txform k-expense">
        <div className="adopt-sum">
          <Money cents={det.amount} className="n2" />
          <span>{det.frequency === "monthly" ? "por mês" : "por ano"} · próxima cobrança {relativeDay(det.next, today)}</span>
        </div>
        <div className="grid2">
          <Field label="Nome">{(id) => <input id={id} value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} />}</Field>
          <Field label="Categoria">{(id) => <CategorySelect id={id} kind="expense" value={categoryId} onChange={setCategoryId} categories={state.categories} />}</Field>
        </div>
        <Segmented label="Tipo" value={isSub ? "sub" : "bill"} onChange={(v) => setIsSub(v === "sub")} options={[{ value: "sub", label: "Assinatura" }, { value: "bill", label: "Conta fixa" }]} />
        <p className="hint">As {det.count} cobranças anteriores passam a contar como desta recorrência. Se o valor mudar, você pode editar depois.</p>
      </form>
    </Modal>
  );
}
