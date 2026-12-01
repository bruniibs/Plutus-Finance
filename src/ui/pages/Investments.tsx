import React, { useMemo, useState } from "react";
import { LuArchive, LuArchiveRestore, LuArrowDownToLine, LuArrowUpFromLine, LuPencil, LuPlus, LuRefreshCw, LuTrash2, LuTrendingUp } from "react-icons/lu";
import type { Investment, InvestmentKind } from "../../domain/types";
import { formatDate } from "../../domain/dates";
import { INVESTMENT_KIND, investmentSeries, investmentStatus, portfolio } from "../../domain/investments";
import { balancesById } from "../../domain/ledger";
import { formatBRL } from "../../domain/money";
import * as A from "../../store/actions";
import { useApp } from "../../store/store";
import { useUI } from "../ui";
import { IconDot } from "../icons";
import { BalanceLine, Donut } from "../components/charts";
import { Badge, Button, Empty, Field, IconButton, Modal, Money, MoneyInput, Panel, Segmented } from "../components/kit";
import { SourceSelect } from "../components/pickers";

type Draft = A.InvestmentInput;
type EntryKind = "deposit" | "withdraw" | "value";
const blank = (today: string): Draft => ({ name: "", kind: "renda_fixa", institution: "", maturity: null, notes: "", startAmount: null, startDate: today, currentValue: null });

const pct = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(1).replace(".", ",")}%`;

/** Rendimento com sinal e cor: "+R$ 120,00 (+3,4%)". */
function Gain({ gain, gainPct, small }: { gain: number; gainPct: number | null; small?: boolean }) {
  return (
    <span className={`inv-gain ${gain > 0 ? "t-in" : gain < 0 ? "t-out" : ""} ${small ? "sm" : ""}`}>
      <Money cents={gain} sign tone="auto" />{gainPct != null && <small> ({pct(gainPct)})</small>}
    </span>
  );
}

function updatedText(days: number | null, date: string | null) {
  if (days == null || !date) return "valor nunca atualizado";
  if (days <= 0) return "atualizado hoje";
  if (days === 1) return "atualizado ontem";
  return `atualizado há ${days} dias`;
}

function InvestmentForm({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { run, today } = useApp();
  const [f, setF] = useState(draft);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setF((p) => ({ ...p, [k]: v }));
  const creating = !f.id;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (run((s) => A.saveInvestment(s, f, today), creating ? "Investimento cadastrado." : "Investimento atualizado.")) onClose();
  };
  return (
    <Modal title={creating ? "Novo investimento" : "Editar investimento"} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="invform">Salvar</Button></>}>
      <form id="invform" onSubmit={submit} className="stackf">
        <div className="grid2">
          <Field label="Nome">{(id) => <input id={id} value={f.name} onChange={(e) => set("name", e.target.value)} required maxLength={50} placeholder="Ex.: CDB 110% CDI, Tesouro Selic 2029" />}</Field>
          <Field label="Tipo">{(id) => (
            <select id={id} value={f.kind} onChange={(e) => set("kind", e.target.value as InvestmentKind)}>
              {Object.entries(INVESTMENT_KIND).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          )}</Field>
          <Field label="Onde está (banco ou corretora)">{(id) => <input id={id} value={f.institution} onChange={(e) => set("institution", e.target.value)} maxLength={40} placeholder="Ex.: Nubank, XP, Inter" />}</Field>
          <Field label="Vencimento (opcional)">{(id) => <input id={id} type="date" value={f.maturity ?? ""} onChange={(e) => set("maturity", e.target.value || null)} />}</Field>
        </div>
        {creating && (
          <div className="card-box">
            <div className="grid2">
              <Field label="Quanto você já aplicou" hint="Só registro: nenhum saldo de conta muda.">{(id) => <MoneyInput id={id} value={f.startAmount ?? null} onChange={(v) => set("startAmount", v)} />}</Field>
              <Field label="Desde quando">{(id) => <input id={id} type="date" max={today} value={f.startDate ?? today} onChange={(e) => set("startDate", e.target.value)} />}</Field>
            </div>
            <Field label="Quanto vale hoje (opcional)" hint="Veja no app do banco ou corretora. Se deixar em branco, vale o que foi aplicado.">{(id) => <MoneyInput id={id} value={f.currentValue ?? null} onChange={(v) => set("currentValue", v)} />}</Field>
          </div>
        )}
        <Field label="Observações">{(id) => <textarea id={id} rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} maxLength={300} placeholder="Ex.: liquidez diária, rende 110% do CDI" />}</Field>
      </form>
    </Modal>
  );
}

function EntryForm({ inv, kind: k0, onClose }: { inv: Investment; kind: EntryKind; onClose: () => void }) {
  const { state, run, today } = useApp();
  const [kind, setKind] = useState<EntryKind>(k0);
  const st = investmentStatus(inv, today);
  const [amount, setAmount] = useState<number | null>(k0 === "value" ? st.value || null : null);
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const accounts = state.accounts.filter((a) => !a.archived);
  const [acc, setAcc] = useState<string | null>(accounts.find((a) => a.includeInTotal)?.id ?? null);
  const accName = state.accounts.find((a) => a.id === acc)?.name;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const msg = kind === "deposit" ? "Aplicação registrada." : kind === "withdraw" ? "Resgate registrado." : "Valor atualizado.";
    if (run((s) => A.addInvestmentEntry(s, inv.id, { kind, amount: amount ?? 0, date, note, accountId: kind === "value" ? null : acc }), msg, { undoable: true })) onClose();
  };
  const diff = kind === "value" && amount != null ? amount - st.value : 0;
  return (
    <Modal title={inv.name} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="inventry">{kind === "deposit" ? "Aplicar" : kind === "withdraw" ? "Resgatar" : "Atualizar valor"}</Button></>}>
      <form id="inventry" onSubmit={submit} className={`txform k-${kind === "withdraw" ? "expense" : "income"}`}>
        <Segmented label="O que aconteceu" value={kind} onChange={(k) => { setKind(k); setAmount(k === "value" ? st.value || null : null); }} options={[
          { value: "deposit", label: "Aplicar", icon: <LuArrowDownToLine /> },
          { value: "withdraw", label: "Resgatar", icon: <LuArrowUpFromLine /> },
          { value: "value", label: "Atualizar valor", icon: <LuRefreshCw /> },
        ]} />
        <Field label={kind === "value" ? "Quanto vale hoje" : "Valor"} hint={kind === "value"
          ? <>Estimativa atual: <b>{formatBRL(st.value)}</b>{amount != null && diff !== 0 && <> · {diff > 0 ? "rendeu" : "caiu"} <b>{formatBRL(Math.abs(diff))}</b> desde a última atualização</>}</>
          : kind === "withdraw" ? <>Disponível: <b>{formatBRL(st.value)}</b></> : undefined}>
          {(id) => <MoneyInput id={id} big value={amount} onChange={setAmount} />}
        </Field>
        <div className="grid2">
          <Field label="Data">{(id) => <input id={id} type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} required />}</Field>
          {kind !== "value" && (
            <Field label={kind === "deposit" ? "O dinheiro saiu de qual conta?" : "O dinheiro voltou para qual conta?"}>{(id) => (
              <SourceSelect id={id} rawAccounts value={acc} accounts={accounts} balances={balancesById(state)} emptyLabel="Nenhuma — só registrar" onChange={setAcc} />
            )}</Field>
          )}
        </div>
        <Field label="Observação">{(id) => <input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} />}</Field>
        <p className="hint">{kind === "value"
          ? "Veja o valor no app do banco ou da corretora. A diferença para o que você aplicou é o rendimento."
          : acc ? <>Vai criar uma transferência {kind === "deposit" ? <>saindo de “{accName}”</> : <>entrando em “{accName}”</>}: o saldo da conta muda, mas não conta como despesa nem receita.</>
          : <>Só registra no investimento — nenhum saldo de conta muda.</>}</p>
      </form>
    </Modal>
  );
}

const ENTRY_LABEL: Record<EntryKind, string> = { deposit: "Aplicação", withdraw: "Resgate", value: "Valor atualizado" };

function InvestmentDetail({ inv, onClose, onEdit, onEntry, onArchive, onDelete }: {
  inv: Investment; onClose: () => void; onEdit: () => void; onEntry: (k: EntryKind) => void; onArchive: () => void; onDelete: () => void;
}) {
  const { today, run } = useApp();
  const ui = useUI();
  const st = investmentStatus(inv, today);
  const series = useMemo(() => investmentSeries(inv, today), [inv, today]);
  const k = INVESTMENT_KIND[inv.kind];
  return (
    <Modal wide title={inv.name} onClose={onClose} footer={<>
      <IconButton label="Excluir investimento" onClick={onDelete}><LuTrash2 /></IconButton>
      <IconButton label={inv.archived ? "Reativar" : "Arquivar"} onClick={onArchive}>{inv.archived ? <LuArchiveRestore /> : <LuArchive />}</IconButton>
      <span className="spacer" />
      <Button icon={<LuPencil />} onClick={onEdit}>Editar</Button>
      <Button variant="soft" icon={<LuRefreshCw />} onClick={() => onEntry("value")}>Atualizar valor</Button>
      <Button variant="primary" icon={<LuArrowDownToLine />} onClick={() => onEntry("deposit")}>Aplicar</Button>
    </>}>
      <div className="stackf">
        <div className="gd-top">
          <div><small>Vale hoje</small><Money cents={st.value} className="n2" /></div>
          <div><small>Aplicado</small><Money cents={st.invested} className="n2" /></div>
          <div><small>Rendimento</small><Gain gain={st.gain} gainPct={st.gainPct} /></div>
          <div><small>Tipo</small><Badge tone="muted">{k.short}</Badge></div>
        </div>
        {series.length > 1 && <BalanceLine data={series} height={180} markToday={false} />}
        <dl className="facts">
          <div><dt>Onde está</dt><dd>{inv.institution || "—"}</dd></div>
          <div><dt>Vencimento</dt><dd>{inv.maturity ? formatDate(inv.maturity) : "—"}</dd></div>
          <div><dt>Última atualização do valor</dt><dd>{st.lastValueDate ? formatDate(st.lastValueDate) : "nunca"}</dd></div>
          <div><dt>Primeira aplicação</dt><dd>{st.firstDate ? formatDate(st.firstDate) : "—"}</dd></div>
          <div><dt>Total aplicado</dt><dd><Money cents={st.deposits} /></dd></div>
          <div><dt>Total resgatado</dt><dd><Money cents={st.withdrawals} /></dd></div>
        </dl>
        {inv.notes && <p className="hint">{inv.notes}</p>}
        <div className="btn-row"><Button variant="soft" icon={<LuArrowUpFromLine />} onClick={() => onEntry("withdraw")} disabled={st.value <= 0}>Resgatar</Button></div>
        <h3 className="sub-h">Histórico</h3>
        {inv.entries.length === 0 ? <Empty title="Nenhum movimento ainda" /> : (
          <ul className="rows">
            {[...inv.entries].map((e, i) => ({ e, i })).sort((a, b) => b.e.date.localeCompare(a.e.date) || b.i - a.i).map(({ e }) => (
              <li key={e.id} className="row">
                <IconDot name={e.kind === "deposit" ? "piggy" : e.kind === "withdraw" ? "coins" : "trending-up"} color={e.kind === "deposit" ? "#3fbf9f" : e.kind === "withdraw" ? "#f08a5d" : "#6b7a99"} size={30} />
                <div className="row-main"><strong>{ENTRY_LABEL[e.kind]}</strong><small>{formatDate(e.date)}{e.txId ? " · com transferência" : ""}{e.note ? ` · ${e.note}` : ""}</small></div>
                {e.kind === "value" ? <Money cents={e.amount} tone="muted" /> : <Money cents={e.kind === "deposit" ? e.amount : -e.amount} tone="auto" sign />}
                <div className="row-actions show">
                  <IconButton label="Excluir registro" onClick={async () => {
                    if (await ui.confirm({ title: "Excluir registro?", danger: true, confirmLabel: "Excluir", text: e.txId ? "O registro sai do investimento e a transferência da conta também é desfeita." : "O registro sai do investimento." }))
                      run((s) => A.deleteInvestmentEntry(s, inv.id, e.id), "Registro excluído.", { undoable: true });
                  }}><LuTrash2 /></IconButton>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

export function Investments() {
  const { state, today, run } = useApp();
  const ui = useUI();
  const list = state.investments ?? [];
  const [form, setForm] = useState<Draft | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [entry, setEntry] = useState<{ id: string; kind: EntryKind } | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const pf = useMemo(() => portfolio(list, today), [list, today]);
  const archived = list.filter((i) => i.archived);
  const shown = (showArchived ? archived : list.filter((i) => !i.archived))
    .map((inv) => ({ inv, st: investmentStatus(inv, today) }))
    .sort((a, b) => b.st.value - a.st.value);
  const open = list.find((i) => i.id === detail);
  const entryInv = list.find((i) => i.id === entry?.id);

  return (
    <div className="page">
      <header className="page-h">
        <div><p className="eyebrow">Patrimônio</p><h1>Investimentos</h1></div>
        <Button variant="primary" icon={<LuPlus />} onClick={() => setForm(blank(today))}>Novo investimento</Button>
      </header>

      {list.length === 0 ? (
        <Panel><Empty icon={<LuTrendingUp size={28} />} title="Nenhum investimento ainda"
          text="CDB, Tesouro, ações, fundos, cripto… Cadastre quanto você aplicou e, de tempos em tempos, quanto vale — o Plutus mostra o rendimento, como sua carteira está dividida e soma tudo no patrimônio."
          action={<Button variant="primary" onClick={() => setForm(blank(today))}>Cadastrar o primeiro</Button>} /></Panel>
      ) : (
        <>
          <div className="kpis k4">
            <div><small>Valor total</small><Money cents={pf.value} tone="in" className="n2" /></div>
            <div><small>Total aplicado</small><Money cents={pf.invested} className="n2" /><span className="kpi-sub">aplicações menos resgates</span></div>
            <div><small>Rendimento</small><span className="n2"><Gain gain={pf.gain} gainPct={pf.gainPct} /></span></div>
            <div><small>Investimentos</small><span className="n2">{pf.rows.length}</span>{pf.stale > 0 && <span className="kpi-sub t-warn">{pf.stale} sem atualizar há mais de 45 dias</span>}</div>
          </div>

          <div className="inv-cols">
            <Panel title="Como a carteira está dividida">
              {pf.slices.length === 0 ? <Empty title="Sem valor aplicado" /> : (
                <div className="cat-w">
                  <Donut slices={pf.slices.map((s) => ({ key: s.kind, label: s.label, value: s.value, color: s.color }))} centerLabel="Carteira" />
                  <ul className="cat-list">
                    {pf.slices.map((s) => (
                      <li key={s.kind}>
                        <IconDot name={INVESTMENT_KIND[s.kind].icon} color={s.color} size={28} />
                        <span className="cl-name">{s.label}<small>{Math.round(s.share * 100)}%</small></span>
                        <Money cents={s.value} />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Panel>

            <Panel title={showArchived ? "Arquivados" : "Seus investimentos"} action={archived.length > 0 && (
              <div className="btn-row">
                <button className={`chip ${!showArchived ? "on" : ""}`} onClick={() => setShowArchived(false)}>Ativos</button>
                <button className={`chip ${showArchived ? "on" : ""}`} onClick={() => setShowArchived(true)}>Arquivados ({archived.length})</button>
              </div>
            )}>
              <ul className="rows">
                {shown.map(({ inv, st }) => {
                  const k = INVESTMENT_KIND[inv.kind];
                  const stale = st.value > 0 && (st.daysSinceUpdate == null || st.daysSinceUpdate > 45);
                  return (
                    <li key={inv.id} className="row inv-row">
                      <IconDot name={k.icon} color={k.color} />
                      <button className="row-main as-btn" onClick={() => setDetail(inv.id)}>
                        <strong>{inv.name}</strong>
                        <small>{k.short}{inv.institution ? ` · ${inv.institution}` : ""} · <span className={stale ? "t-warn" : ""}>{updatedText(st.daysSinceUpdate, st.lastValueDate)}</span></small>
                      </button>
                      <div className="row-end inv-end">
                        <Money cents={st.value} />
                        <Gain gain={st.gain} gainPct={st.gainPct} small />
                      </div>
                      <div className="row-actions">
                        <IconButton label={`Atualizar valor de ${inv.name}`} onClick={() => setEntry({ id: inv.id, kind: "value" })}><LuRefreshCw /></IconButton>
                        <IconButton label={`Aplicar em ${inv.name}`} onClick={() => setEntry({ id: inv.id, kind: "deposit" })}><LuArrowDownToLine /></IconButton>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          </div>
          <p className="hint">O valor dos investimentos entra no patrimônio dos Relatórios. Aplicações feitas a partir de uma conta tiram o dinheiro dela (sem contar como despesa); resgates devolvem.</p>
        </>
      )}

      {open && !form && !entry && (
        <InvestmentDetail inv={open} onClose={() => setDetail(null)} onEdit={() => setForm({ ...open })} onEntry={(k) => setEntry({ id: open.id, kind: k })}
          onArchive={() => { run((s) => A.saveInvestment(s, { ...open, archived: !open.archived }, today), open.archived ? "Investimento reativado." : "Investimento arquivado.", { undoable: true }); setDetail(null); }}
          onDelete={async () => {
            if (await ui.confirm({ title: `Excluir “${open.name}”?`, danger: true, confirmLabel: "Excluir investimento", text: "O investimento e o histórico saem. Transferências de contas que já aconteceram continuam nos lançamentos." })) {
              run((s) => A.deleteInvestment(s, open.id), "Investimento excluído.", { undoable: true }); setDetail(null);
            }
          }} />
      )}
      {form && <InvestmentForm draft={form} onClose={() => setForm(null)} />}
      {entryInv && entry && <EntryForm inv={entryInv} kind={entry.kind} onClose={() => setEntry(null)} />}
    </div>
  );
}
