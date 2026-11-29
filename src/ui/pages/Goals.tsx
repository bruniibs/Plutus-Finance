import React, { useId, useMemo, useRef, useState } from "react";
import { LuArchive, LuArchiveRestore, LuArrowDownToLine, LuArrowUpFromLine, LuImagePlus, LuPencil, LuPlus, LuTarget, LuTrash2, LuX } from "react-icons/lu";
import type { Goal } from "../../domain/types";
import { addDays, diffDays, formatDate, formatMonth, monthKey } from "../../domain/dates";
import { GOAL_PACE_LABEL, goalProgress, goalTimeline, type GoalPace } from "../../domain/goals";
import { balancesById } from "../../domain/ledger";
import { formatBRL, sum } from "../../domain/money";
import * as A from "../../store/actions";
import { useApp } from "../../store/store";
import { useUI } from "../ui";
import { Icon, IconDot } from "../icons";
import { BalanceLine } from "../components/charts";
import { Badge, Button, ColorPicker, Empty, Field, IconButton, IconPicker, Modal, Money, MoneyInput, Panel, Segmented } from "../components/kit";
import { SourceSelect } from "../components/pickers";

const TONE: Record<GoalPace, "ok" | "warn" | "bad" | "info" | "muted"> = { done: "ok", on_track: "info", behind: "warn", starting: "muted", no_date: "muted", overdue: "bad" };

/** Reduz a imagem para no máximo 480px e JPEG — cabe no armazenamento do navegador. */
function resizeImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, 480 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.78));
    };
    img.onerror = () => reject(new Error("Não consegui abrir essa imagem."));
    img.src = url;
  });
}

type Draft = A.GoalInput;
const blank = (): Draft => ({ name: "", description: "", target: 0, initial: 0, targetDate: null, accountId: null, icon: "star", color: "#5b6cff", image: null });

function GoalForm({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { state, run, today, notify } = useApp();
  const [f, setF] = useState(draft);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setF((p) => ({ ...p, [k]: v }));
  const file = useRef<HTMLInputElement>(null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (run((s) => A.saveGoal(s, f, today), f.id ? "Meta atualizada." : "Meta criada.")) onClose();
  };
  return (
    <Modal title={f.id ? "Editar meta" : "Nova meta"} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="goalform">Salvar</Button></>}>
      <form id="goalform" onSubmit={submit} className="stackf">
        <div className="goal-cover-edit" style={{ ["--c" as string]: f.color }}>
          {f.image ? <img src={f.image} alt="" /> : <span className="gc-icon"><Icon name={f.icon} size={34} /></span>}
          <div className="gce-actions">
            <Button variant="soft" icon={<LuImagePlus />} onClick={() => file.current?.click()}>{f.image ? "Trocar imagem" : "Adicionar imagem"}</Button>
            {f.image && <IconButton label="Remover imagem" onClick={() => set("image", null)}><LuX /></IconButton>}
          </div>
          <input ref={file} type="file" accept="image/*" hidden onChange={async (e) => {
            const fl = e.target.files?.[0];
            e.target.value = "";
            if (!fl) return;
            try { set("image", await resizeImage(fl)); } catch (err) { notify(err instanceof Error ? err.message : "Imagem inválida.", "error"); }
          }} />
        </div>
        <div className="grid2">
          <Field label="Nome da meta">{(id) => <input id={id} value={f.name} onChange={(e) => set("name", e.target.value)} required maxLength={50} placeholder="Ex.: Computador novo" />}</Field>
          <Field label="Quero juntar">{(id) => <MoneyInput id={id} value={f.target || null} onChange={(v) => set("target", v ?? 0)} />}</Field>
          <Field label="Já tenho guardado" hint={f.id ? "Valor de partida; aportes ficam no histórico." : "Quanto já separou para isso."}>{(id) => <MoneyInput id={id} value={f.initial} onChange={(v) => set("initial", v ?? 0)} />}</Field>
          <Field label="Até quando (opcional)">{(id) => <input id={id} type="date" value={f.targetDate ?? ""} min={today} onChange={(e) => set("targetDate", e.target.value || null)} />}</Field>
          <Field label="Conta da meta (opcional)" hint="Se o dinheiro fica numa conta separada, aportes podem virar transferências de verdade.">{(id) => (
            <SourceSelect id={id} rawAccounts value={f.accountId} accounts={state.accounts.filter((a) => !a.archived)} balances={balancesById(state)} emptyLabel="Nenhuma — só acompanhar" onChange={(v) => set("accountId", v)} />
          )}</Field>
          <Field label="Descrição">{(id) => <input id={id} value={f.description} onChange={(e) => set("description", e.target.value)} maxLength={80} placeholder="Por que essa meta importa" />}</Field>
        </div>
        {!f.image && <Field label="Ícone">{() => <IconPicker value={f.icon} onChange={(i) => set("icon", i)} color={f.color} />}</Field>}
        <Field label="Cor">{() => <ColorPicker value={f.color} onChange={(c) => set("color", c)} />}</Field>
      </form>
    </Modal>
  );
}

function EntryForm({ goal, kind: k0, onClose }: { goal: Goal; kind: "deposit" | "withdraw"; onClose: () => void }) {
  const { state, run, today } = useApp();
  const [kind, setKind] = useState(k0);
  const [amount, setAmount] = useState<number | null>(null);
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const accounts = state.accounts.filter((a) => !a.archived && a.id !== goal.accountId);
  const main = accounts.find((a) => a.includeInTotal)?.id ?? null;
  const [other, setOther] = useState<string | null>(goal.accountId ? main : null);
  const p = goalProgress(goal, today);
  const goalAcc = state.accounts.find((a) => a.id === goal.accountId);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const willFinish = kind === "deposit" && !p.done && (amount ?? 0) >= p.remaining;
    if (run((s) => A.addGoalEntry(s, goal.id, { kind, amount: amount ?? 0, date, note, otherAccountId: other }),
      willFinish ? `Meta “${goal.name}” concluída!` : kind === "deposit" ? "Aporte registrado." : "Retirada registrada.", { undoable: true })) onClose();
  };
  return (
    <Modal title={goal.name} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="entryform">{kind === "deposit" ? "Guardar" : "Retirar"}</Button></>}>
      <form id="entryform" onSubmit={submit} className={`txform k-${kind === "deposit" ? "income" : "expense"}`}>
        <Segmented label="Tipo" value={kind} onChange={setKind} options={[{ value: "deposit", label: "Guardar", icon: <LuArrowDownToLine /> }, { value: "withdraw", label: "Retirar", icon: <LuArrowUpFromLine /> }]} />
        <Field label="Valor" hint={kind === "deposit" ? <>Falta <b>{formatBRL(p.remaining)}</b>{p.monthlyNeeded ? <> · ideal <b>{formatBRL(p.monthlyNeeded)}</b>/mês</> : null}</> : <>Guardado: <b>{formatBRL(p.saved)}</b></>}>{(id) => <MoneyInput id={id} big value={amount} onChange={setAmount} />}</Field>
        <div className="grid2">
          <Field label="Data">{(id) => <input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} required />}</Field>
          {goalAcc ? (
            <Field label={kind === "deposit" ? "Tirar de qual conta?" : "Devolver para qual conta?"}>{(id) => (
              <SourceSelect id={id} rawAccounts value={other} accounts={accounts} balances={balancesById(state)} emptyLabel={`Já está em ${goalAcc.name} (só registrar)`} onChange={setOther} />
            )}</Field>
          ) : (
            <Field label="Observação">{(id) => <input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} />}</Field>
          )}
        </div>
        {goalAcc && <Field label="Observação">{(id) => <input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} />}</Field>}
        <p className="hint">{goalAcc
          ? other ? <>Vai criar uma transferência de {kind === "deposit" ? <>“{state.accounts.find((a) => a.id === other)?.name}” para “{goalAcc.name}”</> : <>“{goalAcc.name}” para “{state.accounts.find((a) => a.id === other)?.name}”</>}. Os saldos das contas mudam.</> : <>Só registra na meta — os saldos das contas não mudam.</>
          : <>Esta meta não tem conta própria: o registro só acompanha quanto você separou. Nenhum saldo muda.</>}</p>
      </form>
    </Modal>
  );
}

function GoalDetail({ goal, onClose, onEdit, onEntry, onArchive, onDelete }: { goal: Goal; onClose: () => void; onEdit: () => void; onEntry: (k: "deposit" | "withdraw") => void; onArchive: () => void; onDelete: () => void }) {
  const { state, today, run } = useApp();
  const ui = useUI();
  const p = goalProgress(goal, today);
  const daily = useMemo(() => {
    const pts = goalTimeline(goal);
    const start = pts[0].date < today ? pts[0].date : today;
    const n = Math.min(730, Math.max(1, diffDays(start, today)));
    const out: { date: string; balance: number }[] = [];
    let i = 0, bal = pts[0].balance;
    for (let k = 0; k <= n; k++) {
      const d = addDays(start, k);
      while (i < pts.length && pts[i].date <= d) bal = pts[i++].balance;
      out.push({ date: d, balance: bal });
    }
    return out;
  }, [goal, today]);
  const acc = state.accounts.find((a) => a.id === goal.accountId);
  return (
    <Modal wide title={goal.name} onClose={onClose} footer={<>
      <IconButton label="Excluir meta" onClick={onDelete}><LuTrash2 /></IconButton>
      <IconButton label={goal.archived ? "Reativar" : "Arquivar"} onClick={onArchive}>{goal.archived ? <LuArchiveRestore /> : <LuArchive />}</IconButton>
      <span className="spacer" />
      <Button icon={<LuPencil />} onClick={onEdit}>Editar</Button>
      <Button variant="soft" icon={<LuArrowUpFromLine />} onClick={() => onEntry("withdraw")} disabled={p.saved <= 0}>Retirar</Button>
      <Button variant="primary" icon={<LuArrowDownToLine />} onClick={() => onEntry("deposit")}>Guardar</Button>
    </>}>
      <div className="stackf">
        <div className="gd-top">
          <div><small>Guardado</small><Money cents={p.saved} className="n2" /></div>
          <div><small>Meta</small><Money cents={goal.target} className="n2" /></div>
          <div><small>Falta</small><Money cents={p.remaining} className="n2" /></div>
          <div><small>Situação</small><Badge tone={TONE[p.pace]}>{GOAL_PACE_LABEL[p.pace]}</Badge></div>
        </div>
        <BalanceLine data={daily} height={180} markToday={false} />
        <dl className="facts">
          <div><dt>Prazo</dt><dd>{goal.targetDate ? formatDate(goal.targetDate) : "—"}</dd></div>
          <div><dt>Ritmo (últimos 90 dias)</dt><dd><Money cents={p.avgMonthly} />/mês</dd></div>
          <div><dt>Para chegar no prazo</dt><dd>{p.monthlyNeeded ? <><Money cents={p.monthlyNeeded} />/mês</> : "—"}</dd></div>
          <div><dt>Previsão no ritmo atual</dt><dd>{p.done ? "Concluída" : p.eta ? formatMonth(monthKey(p.eta)) : "sem aportes recentes"}</dd></div>
          <div><dt>Conta</dt><dd>{acc?.name ?? "Só acompanhamento"}</dd></div>
          <div><dt>Criada em</dt><dd>{formatDate(goal.createdAt)}</dd></div>
        </dl>
        <h3 className="sub-h">Histórico</h3>
        {goal.entries.length === 0 && goal.initial === 0 ? <Empty title="Nenhum aporte ainda" /> : (
          <ul className="rows">
            {[...goal.entries].sort((a, b) => b.date.localeCompare(a.date)).map((e) => (
              <li key={e.id} className="row">
                <IconDot name={e.kind === "deposit" ? "piggy" : "coins"} color={e.kind === "deposit" ? "#3fbf9f" : "#f08a5d"} size={30} />
                <div className="row-main"><strong>{e.kind === "deposit" ? "Aporte" : "Retirada"}</strong><small>{formatDate(e.date)}{e.txId ? " · com transferência" : ""}{e.note ? ` · ${e.note}` : ""}</small></div>
                <Money cents={e.kind === "deposit" ? e.amount : -e.amount} tone="auto" sign />
                <div className="row-actions show">
                  <IconButton label="Excluir registro" onClick={async () => {
                    if (await ui.confirm({ title: "Excluir registro?", danger: true, confirmLabel: "Excluir", text: e.txId ? "O registro sai da meta e a transferência entre contas também é desfeita." : "O registro sai da meta." }))
                      run((s) => A.deleteGoalEntry(s, goal.id, e.id), "Registro excluído.", { undoable: true });
                  }}><LuTrash2 /></IconButton>
                </div>
              </li>
            ))}
            {goal.initial > 0 && (
              <li className="row"><IconDot name="flag" color="#6b7a99" size={30} /><div className="row-main"><strong>Valor inicial</strong><small>{formatDate(goal.createdAt)}</small></div><Money cents={goal.initial} tone="muted" /></li>
            )}
          </ul>
        )}
      </div>
    </Modal>
  );
}

/** Tema Toasts: o progresso da meta é um pote de geleia enchendo (a geleia tem a cor da meta). */
function JamJar({ pct }: { pct: number }) {
  const uid = "jar" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const p = Math.min(1, Math.max(0, pct));
  const top = 74 - 44 * p; // vidro útil vai de y=30 a y=74
  const label = `${Math.round(pct * 100)}%`;
  return (
    <svg className="goal-jar" width="72" height="92" viewBox="0 0 64 82" role="img" aria-label={`${label} concluído`}>
      <defs>
        <clipPath id={`${uid}-glass`}><path d="M13 29h38c3 0 5 2 5 5v36c0 5-4 9-9 9H17c-5 0-9-4-9-9V34c0-3 2-5 5-5Z" /></clipPath>
        <pattern id={`${uid}-cloth`} width="6" height="6" patternUnits="userSpaceOnUse">
          <rect width="6" height="6" fill="#fff" />
          <rect width="3" height="6" fill="rgba(70,104,190,.45)" />
          <rect width="6" height="3" fill="rgba(70,104,190,.45)" />
        </pattern>
      </defs>
      {/* vidro */}
      <path d="M13 29h38c3 0 5 2 5 5v36c0 5-4 9-9 9H17c-5 0-9-4-9-9V34c0-3 2-5 5-5Z" fill="rgba(255,255,255,.6)" stroke="#aeb9cf" strokeWidth="1.6" />
      {/* geleia */}
      <g clipPath={`url(#${uid}-glass)`}>
        <rect x="0" y={top} width="64" height="82" fill="var(--c)" />
        <path d={`M0 ${top} q8 -3 16 0 t16 0 t16 0 t16 0 v4 H0Z`} fill="rgba(255,255,255,.28)" />
      </g>
      {/* brilho do vidro */}
      <path d="M14 36v30" stroke="rgba(255,255,255,.8)" strokeWidth="3" strokeLinecap="round" />
      {/* tampa de paninho xadrez com cordão */}
      <path d="M5 22c4-6 50-6 54 0l-3 9c-12-3-36-3-48 0Z" fill={`url(#${uid}-cloth)`} stroke="#7d9ad8" strokeWidth="1" />
      <path d="M9 27.5c14-2.5 32-2.5 46 0" fill="none" stroke="#b8283c" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M50 27.6l4 4M50 27.6l1.5 5" stroke="#b8283c" strokeWidth="1.4" strokeLinecap="round" />
      {/* etiqueta */}
      <rect x="16" y="33" width="32" height="15" rx="4" fill="#fffaf0" stroke="#d8c4a0" strokeWidth="1" />
      <text x="32" y="44.2" textAnchor="middle" className="jar-txt">{label}</text>
    </svg>
  );
}

function GoalCard({ goal, onOpen, onEntry }: { goal: Goal; onOpen: () => void; onEntry: (k: "deposit" | "withdraw") => void }) {
  const { today } = useApp();
  const p = goalProgress(goal, today);
  const r = 34, c = 2 * Math.PI * r;
  return (
    <article className={`goal ${p.done ? "done" : ""} ${goal.archived ? "archived" : ""}`} style={{ ["--c" as string]: goal.color }}>
      <button className="goal-cover" onClick={onOpen} aria-label={`Abrir ${goal.name}`}>
        {goal.image ? <img src={goal.image} alt="" /> : <span className="gc-icon"><Icon name={goal.icon} size={30} /></span>}
        <Badge tone={TONE[p.pace]}>{GOAL_PACE_LABEL[p.pace]}</Badge>
      </button>
      <div className="goal-body">
        <div className="goal-head">
          <div><h3>{goal.name}</h3>{goal.description && <p>{goal.description}</p>}</div>
          <svg width="80" height="80" viewBox="0 0 80 80" className="ring" role="img" aria-label={`${Math.round(p.pct * 100)}% concluído`}>
            <circle cx="40" cy="40" r={r} className="ring-bg" />
            <circle cx="40" cy="40" r={r} className="ring-fg" strokeDasharray={`${p.pct * c} ${c}`} transform="rotate(-90 40 40)" />
            <text x="40" y="45" textAnchor="middle">{Math.round(p.pct * 100)}%</text>
          </svg>
          <JamJar pct={p.pct} />
        </div>
        <div className="goal-nums"><Money cents={p.saved} className="n2" /><span>de <Money cents={goal.target} /></span></div>
        <p className="goal-line">
          {p.done ? "Meta alcançada." : <>
            Falta <Money cents={p.remaining} />
            {p.monthlyNeeded ? <> · <Money cents={p.monthlyNeeded} />/mês até {formatDate(goal.targetDate).slice(3)}</> : null}
            {p.eta && !p.done ? <><br />No ritmo atual: {formatMonth(monthKey(p.eta))}</> : p.avgMonthly <= 0 && p.pace !== "starting" ? <><br />Sem aportes nos últimos 90 dias</> : null}
          </>}
        </p>
        <div className="goal-actions">
          <Button variant="primary" icon={<LuArrowDownToLine />} onClick={() => onEntry("deposit")}>Guardar</Button>
          <Button variant="soft" icon={<LuArrowUpFromLine />} onClick={() => onEntry("withdraw")} disabled={p.saved <= 0}>Retirar</Button>
        </div>
      </div>
    </article>
  );
}

export function Goals() {
  const { state, today, run } = useApp();
  const ui = useUI();
  const [form, setForm] = useState<Draft | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [entry, setEntry] = useState<{ id: string; kind: "deposit" | "withdraw" } | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const active = state.goals.filter((g) => !g.archived);
  const archived = state.goals.filter((g) => g.archived);
  const progress = active.map((g) => goalProgress(g, today));
  const open = state.goals.find((g) => g.id === detail);
  const entryGoal = state.goals.find((g) => g.id === entry?.id);
  const list = (showArchived ? archived : active).slice().sort((a, b) => Number(goalProgress(a, today).done) - Number(goalProgress(b, today).done));

  return (
    <div className="page">
      <header className="page-h">
        <div><p className="eyebrow">Objetivos</p><h1>Metas</h1></div>
        <Button variant="primary" icon={<LuPlus />} onClick={() => setForm(blank())}>Nova meta</Button>
      </header>

      {state.goals.length === 0 ? (
        <Panel><Empty icon={<LuTarget size={28} />} title="Nenhuma meta ainda" text="Reserva de emergência, viagem, computador novo… Defina quanto quer juntar e até quando — o Plutus mostra quanto guardar por mês e se você está no ritmo." action={<Button variant="primary" onClick={() => setForm(blank())}>Criar a primeira meta</Button>} /></Panel>
      ) : (
        <>
          <div className="kpis k4">
            <div><small>Guardado nas metas</small><Money cents={sum(progress.map((p) => p.saved))} tone="in" className="n2" /></div>
            <div><small>Falta juntar</small><Money cents={sum(progress.map((p) => p.remaining))} className="n2" /></div>
            <div><small>Para manter os prazos</small><Money cents={sum(progress.map((p) => p.monthlyNeeded ?? 0))} className="n2" /><span className="kpi-sub">por mês, somando as metas com prazo</span></div>
            <div><small>Concluídas</small><span className="n2">{progress.filter((p) => p.done).length} <small className="kpi-sub" style={{ display: "inline" }}>de {active.length}</small></span></div>
          </div>
          {archived.length > 0 && (
            <div className="btn-row">
              <button className={`chip ${!showArchived ? "on" : ""}`} onClick={() => setShowArchived(false)}>Ativas ({active.length})</button>
              <button className={`chip ${showArchived ? "on" : ""}`} onClick={() => setShowArchived(true)}>Arquivadas ({archived.length})</button>
            </div>
          )}
          <div className="goal-grid">
            {list.map((g) => <GoalCard key={g.id} goal={g} onOpen={() => setDetail(g.id)} onEntry={(k) => setEntry({ id: g.id, kind: k })} />)}
          </div>
        </>
      )}

      {open && !form && !entry && (
        <GoalDetail goal={open} onClose={() => setDetail(null)} onEdit={() => setForm({ ...open })} onEntry={(k) => setEntry({ id: open.id, kind: k })}
          onArchive={() => { run((s) => A.saveGoal(s, { ...open, archived: !open.archived }, today), open.archived ? "Meta reativada." : "Meta arquivada.", { undoable: true }); setDetail(null); }}
          onDelete={async () => {
            if (await ui.confirm({ title: `Excluir “${open.name}”?`, danger: true, confirmLabel: "Excluir meta", text: "A meta e o histórico de aportes saem. Transferências entre contas que já aconteceram continuam nos lançamentos." })) {
              run((s) => A.deleteGoal(s, open.id), "Meta excluída.", { undoable: true }); setDetail(null);
            }
          }} />
      )}
      {form && (
        <GoalForm draft={form} onClose={() => setForm(null)} />
      )}
      {entryGoal && entry && <EntryForm goal={entryGoal} kind={entry.kind} onClose={() => setEntry(null)} />}
    </div>
  );
}
