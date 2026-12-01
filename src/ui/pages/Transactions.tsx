import React, { useMemo, useState } from "react";
import { LuArrowLeftRight, LuRepeat, LuUpload, LuChevronLeft, LuChevronRight, LuCopy, LuCreditCard, LuDownload, LuPencil, LuSearch, LuSplit, LuTrash2, LuX } from "react-icons/lu";
import type { AppState, EffectiveStatus, Transaction } from "../../domain/types";
import { addMonthsToKey, formatDate, formatMonth, formatMonthShort, monthKey, relativeDay } from "../../domain/dates";
import { effectiveStatus, expenseValue, reportMonth } from "../../domain/ledger";
import { isSplit, txCategoryIds } from "../../domain/splits";
import { formatBRL } from "../../domain/money";
import * as A from "../../store/actions";
import { useApp } from "../../store/store";
import { useUI } from "../ui";
import { IconDot } from "../icons";
import { Badge, Button, Empty, IconButton, Money, Panel } from "../components/kit";
import { CategorySelect, SourceSelect } from "../components/pickers";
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

type TypeFilter = "all" | "income" | "expense" | "transfer";

export function Transactions() {
  const { state, today } = useApp();
  const ui = useUI();
  const [month, setMonth] = useState(monthKey(today));
  const [allTime, setAllTime] = useState(false);
  const [q, setQ] = useState("");
  const [type, setType] = useState<TypeFilter>("all");
  const [status, setStatus] = useState<"all" | EffectiveStatus>("all");
  const [source, setSource] = useState("all");
  const [cat, setCat] = useState<string | null>(null);
  const [minV, setMinV] = useState("");
  const [maxV, setMaxV] = useState("");

  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    const catIds = cat ? new Set([cat, ...state.categories.filter((c) => c.parentId === cat).map((c) => c.id)]) : null;
    const lo = minV ? Number(minV.replace(",", ".")) * 100 : null, hi = maxV ? Number(maxV.replace(",", ".")) * 100 : null;
    return state.transactions
      .filter((t) => allTime || reportMonth(t) === month)
      .filter((t) => type === "all" || (type === "expense" ? t.kind === "expense" || t.kind === "refund" : type === "transfer" ? t.kind === "transfer" || t.kind === "card_payment" : t.kind === type))
      .filter((t) => status === "all" || (!t.cardId && effectiveStatus(t, today) === status))
      .filter((t) => source === "all" || (source.startsWith("card:") ? t.cardId === source.slice(5) : t.accountId === source.slice(4) || t.toAccountId === source.slice(4)))
      .filter((t) => !catIds || txCategoryIds(t).some((c) => c && catIds.has(c)))
      .filter((t) => (lo == null || t.amount >= lo) && (hi == null || t.amount <= hi))
      .filter((t) => !term || t.description.toLowerCase().includes(term) || t.notes.toLowerCase().includes(term) || t.tags.some((g) => g.toLowerCase().includes(term.replace(/^#/, ""))))
      .sort((a, b) => (b.date === a.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)));
  }, [state, month, allTime, q, type, status, source, cat, minV, maxV, today]);

  const totals = useMemo(() => {
    let inc = 0, exp = 0;
    for (const t of list) {
      if (t.kind === "income") inc += t.amount;
      else exp += expenseValue(t);
    }
    return { inc, exp };
  }, [list]);

  const groups = useMemo(() => {
    const m = new Map<string, Transaction[]>();
    for (const t of list) m.set(t.date, [...(m.get(t.date) ?? []), t]);
    return [...m.entries()];
  }, [list]);

  const filtered = q || type !== "all" || status !== "all" || source !== "all" || cat || minV || maxV;
  const clear = () => { setQ(""); setType("all"); setStatus("all"); setSource("all"); setCat(null); setMinV(""); setMaxV(""); };

  return (
    <div className="page">
      <header className="page-h">
        <div><p className="eyebrow">Movimentações</p><h1>Lançamentos</h1></div>
        <div className="h-actions">
          <Button variant="soft" icon={<LuUpload />} onClick={() => go("importar")}>Importar</Button>
          <Button variant="soft" icon={<LuDownload />} onClick={() => downloadText(`lancamentos-${allTime ? "todos" : month}.csv`, toCSV(state, list))}>CSV</Button>
          <Button variant="soft" icon={<LuArrowLeftRight />} onClick={() => ui.openTx({ kind: "transfer" })}>Transferir</Button>
        </div>
      </header>

      <div className="toolbar">
        <div className={`monthnav ${allTime ? "off" : ""}`}>
          <IconButton label="Mês anterior" onClick={() => { setAllTime(false); setMonth(addMonthsToKey(month, -1)); }}><LuChevronLeft /></IconButton>
          <button className="mn-label" onClick={() => { setAllTime(false); setMonth(monthKey(today)); }} title="Voltar ao mês atual">{allTime ? "Todo o período" : formatMonth(month)}</button>
          <IconButton label="Próximo mês" onClick={() => { setAllTime(false); setMonth(addMonthsToKey(month, 1)); }}><LuChevronRight /></IconButton>
        </div>
        <label className="search">
          <LuSearch />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar descrição, observação ou #tag" aria-label="Buscar" />
          {q && <IconButton label="Limpar busca" onClick={() => setQ("")}><LuX /></IconButton>}
        </label>
        <button className={`chip ${allTime ? "on" : ""}`} onClick={() => setAllTime(!allTime)}>Todo o período</button>
      </div>

      <div className="filters">
        <select aria-label="Tipo" value={type} onChange={(e) => setType(e.target.value as TypeFilter)}>
          <option value="all">Todos os tipos</option><option value="expense">Despesas</option><option value="income">Receitas</option><option value="transfer">Transferências e faturas</option>
        </select>
        <select aria-label="Situação" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="all">Qualquer situação</option><option value="paid">Pago</option><option value="pending">Pendente</option><option value="overdue">Atrasado</option>
        </select>
        <div className="catf"><SourceSelect compact ariaLabel="Conta ou cartão" value={source === "all" ? null : source} onChange={(v) => setSource(v ?? "all")} accounts={state.accounts} cards={state.cards} emptyLabel="Todas as contas e cartões" /></div>
        <div className="catf">
          <CategorySelect kind={type === "income" ? "income" : "expense"} value={cat} onChange={setCat} categories={state.categories} emptyLabel="Todas as categorias" allowCreate={false} />
        </div>
        <input className="vmin" inputMode="decimal" placeholder="Valor mín." aria-label="Valor mínimo" value={minV} onChange={(e) => setMinV(e.target.value)} />
        <input className="vmin" inputMode="decimal" placeholder="Valor máx." aria-label="Valor máximo" value={maxV} onChange={(e) => setMaxV(e.target.value)} />
        {filtered && <Button onClick={clear} icon={<LuX />}>Limpar filtros</Button>}
      </div>

      <div className="tot-strip">
        <span>{list.length} {list.length === 1 ? "lançamento" : "lançamentos"}</span>
        <span>Receitas <Money cents={totals.inc} tone="in" /></span>
        <span>Despesas <Money cents={totals.exp} tone="out" /></span>
        <span>Resultado <Money cents={totals.inc - totals.exp} tone="auto" sign /></span>
      </div>

      <Panel>
        {groups.length === 0 ? (
          <Empty title={filtered ? "Nada encontrado com esses filtros" : "Nenhum lançamento neste mês"} text={filtered ? undefined : "Use o botão + para registrar o primeiro."}
            action={filtered ? <Button variant="soft" onClick={clear}>Limpar filtros</Button> : <Button variant="primary" onClick={() => ui.openTx()}>Novo lançamento</Button>} />
        ) : groups.map(([date, txs]) => (
          <div key={date} className="day">
            <h3 className="day-h"><span>{relativeDay(date, today)}</span><small>{formatDate(date)}</small></h3>
            <ul className="rows">{txs.map((t) => <TxRow key={t.id} t={t} state={state} today={today} />)}</ul>
          </div>
        ))}
      </Panel>
      {!allTime && <p className="foot-note">Compras no cartão aparecem no mês da fatura em que caem, com a data da compra no grupo do dia.</p>}
    </div>
  );
}
