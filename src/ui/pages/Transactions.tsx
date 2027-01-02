import React, { useMemo, useState } from "react";
import { LuArrowLeftRight, LuBookmark, LuBookmarkPlus, LuRepeat, LuUpload, LuChevronLeft, LuChevronRight, LuCopy, LuCreditCard, LuDownload, LuPencil, LuSearch, LuSlidersHorizontal, LuSplit, LuTrash2, LuX } from "react-icons/lu";
import type { AppState, EffectiveStatus, Transaction } from "../../domain/types";
import { addMonthsToKey, formatDate, formatMonth, formatMonthShort, monthKey, relativeDay } from "../../domain/dates";
import { effectiveStatus, expenseValue } from "../../domain/ledger";
import { isSplit } from "../../domain/splits";
import { formatBRL } from "../../domain/money";
import * as A from "../../store/actions";
import { useApp } from "../../store/store";
import { useUI } from "../ui";
import { IconDot } from "../icons";
import { Badge, Button, Empty, Field, IconButton, Modal, Money, Panel } from "../components/kit";
import { MultiSelect } from "../components/MultiSelect";
import type { SelectOption } from "../components/SearchSelect";
import { EMPTY_FILTER, NO_CATEGORY, PRESET_LABEL, allTags, applyFilter, filterTotals, hasFilters, parseCents, periodRange, type Period, type PeriodPreset, type TxFilter, type TypeFilter } from "../../domain/txfilter";
import { toCSV, downloadText } from "../export";
import { AttachmentMark } from "../components/Attachments";
import { go } from "../router";

const STATUS: Record<EffectiveStatus, { label: string; tone: "ok" | "warn" | "bad" | "info" }> = {
  paid: { label: "Pago", tone: "ok" },
  pending: { label: "Pendente", tone: "warn" },
  scheduled: { label: "Agendado", tone: "info" },
  overdue: { label: "Atrasado", tone: "bad" },
};

/** "Mercado + Besteira + Higiene" (da maior parte para a menor). */
export function splitNames(state: AppState, t: Pick<Transaction, "splits">): string {
  return [...(t.splits ?? [])].sort((a, b) => b.amount - a.amount)
    .map((p) => state.categories.find((c) => c.id === p.categoryId)?.name ?? "Sem categoria").join(" + ");
}

/** Dica com o valor de cada parte: "Mercado R$ 195,00 · Besteira R$ 30,00". */
export function splitTitle(state: AppState, t: Pick<Transaction, "splits">): string {
  return [...(t.splits ?? [])].sort((a, b) => b.amount - a.amount)
    .map((p) => `${state.categories.find((c) => c.id === p.categoryId)?.name ?? "Sem categoria"} ${formatBRL(p.amount)}`).join(" · ");
}

export function signedAmount(t: Transaction): number {
  if (t.kind === "income") return t.amount;
  if (t.kind === "transfer" || t.kind === "card_payment") return -t.amount; // exibido neutro
  return -expenseValue(t);
}

export function TxRow({ t, state, today, compact }: { t: Transaction; state: AppState; today: string; compact?: boolean }) {
  const ui = useUI();
  const { run } = useApp();
  const cat = state.categories.find((c) => c.id === t.categoryId);
  const parent = cat?.parentId ? state.categories.find((c) => c.id === cat.parentId) : undefined;
  const acc = state.accounts.find((a) => a.id === t.accountId);
  const to = state.accounts.find((a) => a.id === t.toAccountId);
  const card = state.cards.find((c) => c.id === t.cardId);
  const st = effectiveStatus(t, today);
  const neutral = t.kind === "transfer" || t.kind === "card_payment";
  const icon = neutral ? (t.investmentId ? "trending-up" : t.kind === "transfer" ? "repeat" : "card") : cat?.icon ?? (t.kind === "income" ? "plus" : "tag");
  const color = neutral ? "#8a90a8" : cat?.color ?? "#9aa0b4";

  const invName = t.investmentId ? (state.investments ?? []).find((i) => i.id === t.investmentId)?.name ?? "Investimento" : "";
  const where = t.kind === "transfer" ? `${acc?.name ?? invName ?? "?"} → ${to?.name ?? (invName || "?")}`
    : t.kind === "card_payment" ? `${acc?.name ?? "?"} → ${card?.nickname || card?.name}`
    : card ? `${card.nickname || card.name} · fatura ${formatMonthShort(t.invoice!)}`
    : acc?.name ?? "";

  const remove = async () => {
    if (t.cardId && t.kind === "expense") {
      const items = A.purchaseItems(state, t);
      const ok = await ui.confirm({ title: t.recurrence ? "Excluir esta cobrança?" : "Cancelar compra?", danger: true, confirmLabel: "Cancelar compra",
        text: items.length > 1 ? <>Isso remove as <b>{items.length} parcelas</b> de “{t.description}” e libera o limite. Para devolver só uma parte, use <b>Estorno</b> na tela do cartão.</> : <>“{t.description}” será removida e o limite liberado.</> });
      if (ok) run((s) => A.cancelPurchase(s, t.id), "Compra cancelada.", { undoable: true });
    } else {
      const ok = await ui.confirm({ title: t.recurrence ? "Excluir esta cobrança?" : "Excluir lançamento?", danger: true, confirmLabel: "Excluir",
        text: t.recurrence ? <>Só a cobrança de {formatDate(t.recurrence.date)} de “{t.description}” sai — a recorrência continua. Para encerrar todas, use a tela de Recorrências.</> : <>“{t.description}” será excluído. Você pode desfazer logo em seguida.</> });
      if (ok) run((s) => A.deleteTransaction(s, t.id), "Lançamento excluído.", { undoable: true });
    }
  };

  return (
    <li className="row tx-row">
      <IconDot name={icon} color={color} />
      <button className="row-main as-btn" onClick={() => ui.openTx({ txId: t.id })}>
        <strong>{t.description}{t.installment && <span className="inst"> {t.installment.number}/{t.installment.total}</span>}{t.recurrence && <LuRepeat className="rec-ic" aria-label="recorrente" />}{t.attachments?.length ? <AttachmentMark n={t.attachments.length} /> : null}</strong>
        <small>
          {neutral ? (t.investmentId ? (t.accountId ? "Aplicação em investimento" : "Resgate de investimento") : t.kind === "transfer" ? "Transferência" : "Pagamento de fatura") : isSplit(t) ? <span className="split-label" title={splitTitle(state, t)}><LuSplit aria-label="dividido" /> {splitNames(state, t)}</span> : parent ? `${parent.name} › ${cat!.name}` : cat?.name ?? "Sem categoria"}
          {" · "}{where}
          {compact ? ` · ${formatDate(t.date)}` : ""}
          {t.tags.length > 0 && <span className="tags">{t.tags.map((g) => <i key={g}>#{g}</i>)}</span>}
        </small>
      </button>
      <div className="row-end">
        <Money cents={signedAmount(t)} tone={neutral ? "muted" : "auto"} sign={!neutral} />
        {!t.cardId && t.kind !== "card_payment" ? (
          <button className={`badge b-${STATUS[st].tone} as-btn`} title={st === "paid" ? "Marcar como pendente" : "Marcar como pago"}
            onClick={() => run((s) => A.setPaid(s, t.id, st !== "paid", today), st !== "paid" ? (t.kind === "income" ? "Marcado como recebido." : "Marcado como pago.") : "Marcado como pendente.", { undoable: true })}>
            {t.kind === "income" && st === "paid" ? "Recebido" : t.kind === "income" && st !== "overdue" ? "A receber" : STATUS[st].label}
            {st !== "paid" && t.dueDate ? ` · ${formatDate(t.dueDate).slice(0, 5)}` : ""}
          </button>
        ) : t.kind === "refund" ? <Badge tone="info">Estorno</Badge> : t.cardId && t.kind === "expense" ? <Badge tone="accent"><LuCreditCard /> Crédito</Badge> : null}
      </div>
      <div className="row-actions">
        {t.kind !== "card_payment" && t.kind !== "refund" && <IconButton label="Editar" onClick={() => ui.openTx({ txId: t.id })}><LuPencil /></IconButton>}
        {t.kind !== "card_payment" && t.kind !== "refund" && <IconButton label="Duplicar" onClick={() => run((s) => A.duplicateTransaction(s, t.id), "Lançamento duplicado.", { undoable: true })}><LuCopy /></IconButton>}
        <IconButton label="Excluir" onClick={remove}><LuTrash2 /></IconButton>
      </div>
    </li>
  );
}

// O filtro fica guardado enquanto o app está aberto (voltar para Lançamentos não perde a busca)
let lastFilter: TxFilter = EMPTY_FILTER;
let lastMonth: string | null = null;

const sameFilter = (a: TxFilter, b: TxFilter) => JSON.stringify(a) === JSON.stringify(b);

function periodValue(p: Period): string {
  return p.mode === "preset" ? p.preset : p.mode;
}

export function Transactions() {
  const { state, today, run } = useApp();
  const ui = useUI();
  const [month, setMonthRaw] = useState(lastMonth ?? monthKey(today));
  const [f, setF] = useState<TxFilter>(lastFilter);
  const [minV, setMinV] = useState(f.min != null ? formatBRL(f.min).replace(/[R$\s\u00a0]/g, "") : "");
  const [maxV, setMaxV] = useState(f.max != null ? formatBRL(f.max).replace(/[R$\s\u00a0]/g, "") : "");
  const [saving, setSaving] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const setMonth = (m: string) => { lastMonth = m; setMonthRaw(m); };
  const update = (p: Partial<TxFilter>) => setF((cur) => { const n = { ...cur, ...p }; lastFilter = n; return n; });
  const setPeriod = (v: string) => {
    if (v === "month" || v === "all") update({ period: { mode: v } });
    else if (v === "range") update({ period: { mode: "range", ...periodRange(f.period, today) } });
    else update({ period: { mode: "preset", preset: v as PeriodPreset } });
  };

  const list = useMemo(() => applyFilter(state, f, month, today), [state, f, month, today]);
  const totals = useMemo(() => filterTotals(state, list), [state, list]);
  const groups = useMemo(() => {
    const m = new Map<string, Transaction[]>();
    for (const t of list) m.set(t.date, [...(m.get(t.date) ?? []), t]);
    return [...m.entries()];
  }, [list]);

  const catOptions = useMemo(() => {
    const kinds = f.type === "income" ? ["income"] : f.type === "expense" ? ["expense"] : ["expense", "income"];
    const out: SelectOption[] = [{ value: NO_CATEGORY, label: "Sem categoria", icon: { name: "tag", color: "#8a93a8" } }];
    for (const k of kinds) {
      const roots = state.categories.filter((c) => c.kind === k && !c.parentId).sort((a, b) => a.order - b.order);
      for (const r of roots) {
        const group = k === "income" ? "Receitas" : kinds.length > 1 ? "Despesas" : undefined;
        out.push({ value: r.id, label: r.name, path: r.name, group, icon: { name: r.icon, color: r.color } });
        for (const sc of state.categories.filter((c) => c.parentId === r.id).sort((a, b) => a.order - b.order))
          out.push({ value: sc.id, label: sc.name, path: `${r.name} › ${sc.name}`, group, icon: { name: sc.icon, color: sc.color }, indent: true });
      }
    }
    return out;
  }, [state.categories, f.type]);
  const tagOptions = useMemo<SelectOption[]>(() => allTags(state).map((t) => ({ value: t.tag, label: "#" + t.tag, hint: String(t.count) })), [state]);
  const sourceOptions = useMemo<SelectOption[]>(() => [
    ...state.accounts.filter((a) => !a.archived || f.sources.includes("acc:" + a.id)).map((a) => ({ value: "acc:" + a.id, label: a.name, group: "Contas", icon: { name: a.icon, color: a.color, logo: a.logo } })),
    ...state.cards.filter((c) => !c.archived || f.sources.includes("card:" + c.id)).map((c) => ({ value: "card:" + c.id, label: c.nickname || c.name, path: `${c.nickname || c.name} (crédito)`, group: "Cartões de crédito", icon: { name: "card", color: c.color, logo: c.logo } })),
  ], [state.accounts, state.cards, f.sources]);

  const filtered = hasFilters(f);
  const activeCount = [f.type !== "all", f.status !== "all", f.sources.length > 0, f.categories.length > 0, f.tags.length > 0, f.min != null || f.max != null].filter(Boolean).length;
  const clear = () => { update({ ...EMPTY_FILTER, period: f.period }); setMinV(""); setMaxV(""); };
  const saved = state.settings.savedFilters ?? [];
  const activeSaved = saved.find((x) => sameFilter(x.filter, f));
  const applySaved = (x: (typeof saved)[number]) => {
    const n = activeSaved?.id === x.id ? { ...EMPTY_FILTER, period: { mode: "month" } as Period } : x.filter;
    update(n);
    setMinV(n.min != null ? formatBRL(n.min).replace(/[R$\s\u00a0]/g, "") : "");
    setMaxV(n.max != null ? formatBRL(n.max).replace(/[R$\s\u00a0]/g, "") : "");
  };
  const removeSaved = async (x: (typeof saved)[number]) => {
    if (await ui.confirm({ title: `Apagar o filtro “${x.name}”?`, confirmLabel: "Apagar", danger: true, text: "Só o atalho é apagado; os lançamentos continuam." }))
      run((s) => A.deleteFilter(s, x.id), "Filtro apagado.", { undoable: true });
  };

  const { from, to } = periodRange(f.period, today);
  const periodText = f.period.mode === "month" ? formatMonth(month) : f.period.mode === "all" ? "Todo o período"
    : f.period.mode === "preset" ? PRESET_LABEL[f.period.preset]
    : from && to ? `${formatDate(from)} a ${formatDate(to)}` : from ? `Desde ${formatDate(from)}` : to ? `Até ${formatDate(to)}` : "Todo o período";
  const fileName = f.period.mode === "month" ? month : (from ?? "inicio") + "_" + (to ?? "hoje");
  const showBreakdown = (filtered || f.period.mode !== "month") && totals.byCategory.length > 0;
  const catById = new Map(state.categories.map((c) => [c.id, c]));

  return (
    <div className="page">
      <header className="page-h">
        <div><p className="eyebrow">Movimentações</p><h1>Lançamentos</h1></div>
        <div className="h-actions">
          <Button variant="soft" icon={<LuUpload />} onClick={() => go("importar")}>Importar</Button>
          <Button variant="soft" icon={<LuDownload />} onClick={() => downloadText(`lancamentos-${fileName}.csv`, toCSV(state, list))}>CSV</Button>
          <Button variant="soft" icon={<LuArrowLeftRight />} onClick={() => ui.openTx({ kind: "transfer" })}>Transferir</Button>
        </div>
      </header>

      <div className="toolbar">
        {f.period.mode === "month" ? (
          <div className="monthnav">
            <IconButton label="Mês anterior" onClick={() => setMonth(addMonthsToKey(month, -1))}><LuChevronLeft /></IconButton>
            <button className="mn-label" onClick={() => setMonth(monthKey(today))} title="Voltar ao mês atual">{formatMonth(month)}</button>
            <IconButton label="Próximo mês" onClick={() => setMonth(addMonthsToKey(month, 1))}><LuChevronRight /></IconButton>
          </div>
        ) : f.period.mode === "range" ? (
          <div className="range-in">
            <label><span>De</span><input type="date" value={f.period.from ?? ""} max={f.period.to ?? undefined} onChange={(e) => update({ period: { mode: "range", from: e.target.value || null, to: (f.period as { to: string | null }).to } })} /></label>
            <label><span>até</span><input type="date" value={f.period.to ?? ""} min={f.period.from ?? undefined} onChange={(e) => update({ period: { mode: "range", from: (f.period as { from: string | null }).from, to: e.target.value || null } })} /></label>
          </div>
        ) : null}
        <select className="period-sel" aria-label="Período" value={periodValue(f.period)} onChange={(e) => setPeriod(e.target.value)}>
          <option value="month">Por mês</option>
          {(Object.keys(PRESET_LABEL) as PeriodPreset[]).map((k) => <option key={k} value={k}>{PRESET_LABEL[k]}</option>)}
          <option value="range">Escolher datas…</option>
          <option value="all">Todo o período</option>
        </select>
        <label className="search">
          <LuSearch />
          <input value={f.q} onChange={(e) => update({ q: e.target.value })} placeholder="Buscar descrição, valor, categoria ou #tag" aria-label="Buscar" />
          {f.q && <IconButton label="Limpar busca" onClick={() => update({ q: "" })}><LuX /></IconButton>}
        </label>
      </div>

      <button type="button" className={`btn btn-soft filters-toggle ${showFilters ? "on" : ""}`} aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}>
        <LuSlidersHorizontal /><span>Filtros{activeCount ? ` (${activeCount})` : ""}</span>
      </button>
      <div className={`filters ${showFilters ? "open" : ""}`}>
        <select aria-label="Tipo" value={f.type} onChange={(e) => update({ type: e.target.value as TypeFilter })}>
          <option value="all">Todos os tipos</option><option value="expense">Despesas</option><option value="income">Receitas</option><option value="transfer">Transferências e faturas</option>
        </select>
        <select aria-label="Situação" value={f.status} onChange={(e) => update({ status: e.target.value as TxFilter["status"] })}>
          <option value="all">Qualquer situação</option><option value="paid">Pago</option><option value="pending">Pendente</option><option value="overdue">Atrasado</option>
        </select>
        <div className="catf"><MultiSelect ariaLabel="Contas e cartões" options={sourceOptions} value={f.sources} onChange={(v) => update({ sources: v })} emptyLabel="Todas as contas e cartões" noun={["conta ou cartão", "contas e cartões"]} searchPlaceholder="Buscar conta ou cartão…" /></div>
        <div className="catf"><MultiSelect ariaLabel="Categorias" options={catOptions} value={f.categories} onChange={(v) => update({ categories: v })} emptyLabel="Todas as categorias" noun={["categoria", "categorias"]} searchPlaceholder="Buscar categoria…" /></div>
        {tagOptions.length > 0 && <div className="catf tagf"><MultiSelect ariaLabel="Tags" options={tagOptions} value={f.tags} onChange={(v) => update({ tags: v })} emptyLabel="Todas as tags" noun={["tag", "tags"]} searchPlaceholder="Buscar tag…" /></div>}
        <input className="vmin" inputMode="decimal" placeholder="Valor mín." aria-label="Valor mínimo" value={minV} onChange={(e) => { setMinV(e.target.value); update({ min: parseCents(e.target.value) }); }} />
        <input className="vmin" inputMode="decimal" placeholder="Valor máx." aria-label="Valor máximo" value={maxV} onChange={(e) => { setMaxV(e.target.value); update({ max: parseCents(e.target.value) }); }} />
        {filtered && <Button onClick={clear} icon={<LuX />}>Limpar filtros</Button>}
        {(filtered || f.period.mode !== "month") && !activeSaved && <Button variant="soft" icon={<LuBookmarkPlus />} onClick={() => setSaving(true)}>Salvar filtro</Button>}
      </div>

      {saved.length > 0 && (
        <div className="saved-filters" role="group" aria-label="Filtros salvos">
          <LuBookmark className="sf-ico" />
          {saved.map((x) => (
            <span key={x.id} className={`chip sf-chip ${activeSaved?.id === x.id ? "on" : ""}`}>
              <button type="button" onClick={() => applySaved(x)} aria-pressed={activeSaved?.id === x.id}>{x.name}</button>
              <button type="button" className="sf-x" aria-label={`Apagar o filtro ${x.name}`} title="Apagar" onClick={() => removeSaved(x)}><LuX size={13} /></button>
            </span>
          ))}
        </div>
      )}

      <div className="tot-strip">
        <span>{totals.count} {totals.count === 1 ? "lançamento" : "lançamentos"}{f.period.mode !== "month" && <> · {periodText}</>}</span>
        <span>Receitas <Money cents={totals.income} tone="in" /></span>
        <span>Despesas <Money cents={totals.expense} tone="out" /></span>
        <span>Resultado <Money cents={totals.income - totals.expense} tone="auto" sign /></span>
      </div>

      {showBreakdown && (
        <details className="panel fbreak" open={totals.byCategory.length <= 6}>
          <summary>Onde foram as despesas <small>{totals.byCategory.length} {totals.byCategory.length === 1 ? "categoria" : "categorias"}</small></summary>
          <ul>
            {totals.byCategory.slice(0, 8).map((b) => {
              const c = b.categoryId ? catById.get(b.categoryId) : undefined;
              const pct = totals.expense ? b.value / totals.expense : 0;
              return (
                <li key={b.categoryId ?? "none"}>
                  <IconDot name={c?.icon ?? "tag"} color={c?.color ?? "#8a93a8"} size={26} />
                  <span className="fb-name">{c?.name ?? "Sem categoria"}</span>
                  <span className="fb-bar"><i style={{ width: `${Math.max(2, pct * 100)}%`, background: c?.color ?? "#8a93a8" }} /></span>
                  <Money cents={b.value} />
                  <small>{Math.round(pct * 100)}%</small>
                </li>
              );
            })}
          </ul>
          {totals.byCategory.length > 8 && <p className="hint">E mais {totals.byCategory.length - 8}.</p>}
        </details>
      )}

      <Panel>
        {groups.length === 0 ? (
          <Empty title={filtered ? "Nada encontrado com esses filtros" : f.period.mode === "month" ? "Nenhum lançamento neste mês" : "Nenhum lançamento neste período"} text={filtered ? undefined : "Use o botão + para registrar o primeiro."}
            action={filtered ? <Button variant="soft" onClick={clear}>Limpar filtros</Button> : <Button variant="primary" onClick={() => ui.openTx()}>Novo lançamento</Button>} />
        ) : groups.map(([date, txs]) => (
          <div key={date} className="day">
            <h3 className="day-h"><span>{relativeDay(date, today)}</span><small>{formatDate(date)}</small></h3>
            <ul className="rows">{txs.map((t) => <TxRow key={t.id} t={t} state={state} today={today} />)}</ul>
          </div>
        ))}
      </Panel>
      <p className="foot-note">{f.period.mode === "month" ? "Compras no cartão aparecem no mês da fatura em que caem, com a data da compra no grupo do dia." : "Fora da visão por mês, as compras no cartão entram pela data da compra."}</p>
      {saving && <SaveFilterForm filter={f} onClose={() => setSaving(false)} />}
    </div>
  );
}

function SaveFilterForm({ filter, onClose }: { filter: TxFilter; onClose: () => void }) {
  const { run } = useApp();
  const [name, setName] = useState("");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (run((s) => A.saveFilter(s, name, filter), `Filtro “${name.trim()}” salvo.`, { undoable: true })) onClose();
  };
  return (
    <Modal title="Salvar filtro" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="sfform">Salvar</Button></>}>
      <form id="sfform" onSubmit={submit}>
        <Field label="Nome do filtro">{(id) => <input id={id} autoFocus value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} placeholder="Ex.: Rolês com as amigas" />}</Field>
        <p className="hint">Ele aparece como atalho acima da lista{filter.period.mode === "month" ? " e vale para o mês que estiver aberto" : ", com o mesmo período"}. Usar o mesmo nome de um filtro salvo substitui o antigo.</p>
      </form>
    </Modal>
  );
}
