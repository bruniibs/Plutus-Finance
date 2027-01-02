import React, { useEffect, useMemo, useRef, useState } from "react";
import { LuArchive, LuBan, LuChevronLeft, LuChevronRight, LuCreditCard, LuFastForward, LuPencil, LuPlus, LuRotateCcw, LuSlidersHorizontal, LuSplit, LuTrash2, LuWallet } from "react-icons/lu";
import type { Card, Transaction } from "../../domain/types";
import { addMonthsToKey, formatDate, formatMonth, relativeDay } from "../../domain/dates";
import { cardUsage, currentInvoice, invoiceKeysForCard, summarizeInvoice, INVOICE_STATUS_LABEL, type InvoiceStatus } from "../../domain/invoices";
import { CategorySelect } from "../components/pickers";
import { formatBRL, sum } from "../../domain/money";
import { filterTotals } from "../../domain/txfilter";
import { isSplit } from "../../domain/splits";
import { splitNames, splitTitle } from "./Transactions";
import { AttachmentMark } from "../components/Attachments";
import { BankLogo, LogoPicker } from "../components/BankLogo";
import * as A from "../../store/actions";
import { useApp } from "../../store/store";
import { useUI } from "../ui";
import { IconDot } from "../icons";
import { Badge, Button, ColorPicker, Empty, Field, IconButton, Modal, Money, MoneyInput, Panel, Progress, Segmented } from "../components/kit";
import { go, useRoute } from "../router";

type Draft = Omit<Card, "id"> & { id?: string };
const blank = (accountId: string | null): Draft => ({ name: "", nickname: "", institution: "", brand: "Mastercard", limit: 0, closingDay: 1, dueDay: 8, color: "#8b74f0", paymentAccountId: accountId, archived: false });
const STATUS_TONE: Record<InvoiceStatus, "ok" | "warn" | "bad" | "info" | "muted" | "accent"> = { future: "muted", open: "info", closed: "warn", paid: "ok", overdue: "bad", empty: "muted" };

function CardForm({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { state, run } = useApp();
  const [f, setF] = useState(draft);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setF((p) => ({ ...p, [k]: v }));
  const days = Array.from({ length: 31 }, (_, i) => i + 1);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (run((s) => A.saveCard(s, f), f.id ? "Cartão atualizado." : "Cartão criado.")) onClose();
  };
  return (
    <Modal title={f.id ? "Editar cartão" : "Novo cartão"} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="cardform">Salvar</Button></>}>
      <form id="cardform" onSubmit={submit} className="stackf">
        <CardVisual card={{ ...f, id: "preview" } as Card} used={0} small />
        <div className="grid2">
          <Field label="Nome do cartão">{(id) => <input id={id} value={f.name} onChange={(e) => set("name", e.target.value)} required maxLength={40} placeholder="Ex.: Platinum" />}</Field>
          <Field label="Apelido">{(id) => <input id={id} value={f.nickname} onChange={(e) => set("nickname", e.target.value)} maxLength={20} placeholder="Como aparece nas listas" />}</Field>
          <Field label="Instituição">{(id) => <input id={id} value={f.institution} onChange={(e) => set("institution", e.target.value)} maxLength={40} />}</Field>
          <Field label="Bandeira">{(id) => (
            <select id={id} value={f.brand} onChange={(e) => set("brand", e.target.value)}>
              {["Mastercard", "Visa", "Elo", "American Express", "Hipercard", "Outra"].map((b) => <option key={b}>{b}</option>)}
            </select>
          )}</Field>
          <Field label="Limite total">{(id) => <MoneyInput id={id} value={f.limit} onChange={(v) => set("limit", v ?? 0)} />}</Field>
          <Field label="Conta que paga a fatura">{(id) => (
            <select id={id} value={f.paymentAccountId ?? ""} onChange={(e) => set("paymentAccountId", e.target.value || null)}>
              <option value="">Escolher na hora</option>
              {state.accounts.filter((a) => !a.archived).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          )}</Field>
          <Field label="Dia de fechamento" hint="Compras a partir deste dia vão para a fatura seguinte.">{(id) => (
            <select id={id} value={f.closingDay} onChange={(e) => set("closingDay", Number(e.target.value))}>{days.map((d) => <option key={d}>{d}</option>)}</select>
          )}</Field>
          <Field label="Dia de vencimento">{(id) => (
            <select id={id} value={f.dueDay} onChange={(e) => set("dueDay", Number(e.target.value))}>{days.map((d) => <option key={d}>{d}</option>)}</select>
          )}</Field>
        </div>
        <Field label="Logo do banco">{() => <LogoPicker value={f.logo} onChange={(v) => set("logo", v)} hint={`${f.institution} ${f.name} ${f.nickname}`} icon="card" color={f.color} />}</Field>
        <Field label="Cor">{() => <ColorPicker value={f.color} onChange={(c) => set("color", c)} />}</Field>
      </form>
    </Modal>
  );
}

export function CardVisual({ card, used, small, onClick, active }: { card: Card; used: number; small?: boolean; onClick?: () => void; active?: boolean }) {
  const avail = card.limit - used;
  const El = onClick ? "button" : "div";
  return (
    <El className={`ccard ${small ? "small" : ""} ${active ? "on" : ""}`} style={{ ["--c" as string]: card.color, ["--used" as string]: card.limit > 0 ? Math.min(1, Math.max(0, used / card.limit)).toFixed(2) : "0" }} onClick={onClick} type={onClick ? "button" : undefined}>
      <div className="cc-top"><span className="cc-inst">{card.logo && <BankLogo logo={card.logo} icon="card" color={card.color} size={24} />}{card.institution || "Cartão"}</span><LuCreditCard /></div>
      <div className="cc-name">{card.nickname || card.name || "Novo cartão"}</div>
      <div className="cc-bottom">
        <span><small>Disponível</small><b>{formatBRL(avail)}</b></span>
        <span className="cc-brand">{card.brand}</span>
      </div>
    </El>
  );
}

function RefundForm({ t, onClose }: { t: Transaction; onClose: () => void }) {
  const { run, today } = useApp();
  const total = t.installment?.purchaseTotal ?? t.amount;
  const [amount, setAmount] = useState<number | null>(total);
  const [date, setDate] = useState(today);
  return (
    <Modal title="Registrar estorno" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" onClick={() => run((s) => A.refundPurchase(s, t.id, amount ?? 0, date), "Estorno registrado.", { undoable: true }) && onClose()}>Registrar</Button></>}>
      <div className="stackf">
        <p>Compra: <b>{t.description}</b> · {formatBRL(total)}</p>
        <div className="grid2">
          <Field label="Valor estornado">{(id) => <MoneyInput id={id} value={amount} onChange={setAmount} />}</Field>
          <Field label="Data do estorno">{(id) => <input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        </div>
        <p className="hint">O estorno entra como crédito na fatura aberta nessa data, devolve o limite e reduz o gasto da categoria.</p>
      </div>
    </Modal>
  );
}

const SHORT_MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const monthName = (key: string) => SHORT_MONTHS[Number(key.slice(5, 7)) - 1];
const dayMonth = (iso: string) => `${Number(iso.slice(8, 10))} ${SHORT_MONTHS[Number(iso.slice(5, 7)) - 1]}`;

/** Ajustar fatura: informa o valor certo e o Plutus lança a diferença. */
function AdjustForm({ card, invoice, onClose }: { card: Card; invoice: string; onClose: () => void }) {
  const { state, today, run } = useApp();
  const old = state.transactions.find((t) => t.adjustment && t.cardId === card.id && t.invoice === invoice);
  const inv = summarizeInvoice(card, invoice, state.transactions, today);
  const oldSigned = old ? (old.kind === "refund" ? -old.amount : old.amount) : 0;
  const base = inv.total - oldSigned; // o que as compras somam, sem o ajuste
  const [target, setTarget] = useState<number | null>(inv.total);
  const [mode, setMode] = useState<"fix" | "expense">(old?.categoryId ? "expense" : "fix");
  const [categoryId, setCategoryId] = useState<string | null>(old?.categoryId ?? null);
  const diff = (target ?? 0) - base;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (target == null) return;
    if (mode === "expense" && !categoryId) { run(() => { throw new A.ValidationError("Escolha a categoria do gasto."); }); return; }
    const msg = diff === 0 ? (old ? "Ajuste removido: a fatura ficou com o valor das compras." : "A fatura já tem esse valor.") : `Fatura de ${formatMonth(invoice)} ajustada para ${formatBRL(target)}.`;
    if (run((s) => A.adjustInvoice(s, { cardId: card.id, invoice, target, categoryId: mode === "expense" ? categoryId : null }, today), msg, { undoable: true })) onClose();
  };
  return (
    <Modal title={`Ajustar fatura de ${formatMonth(invoice)}`} onClose={onClose}
      footer={<>{old && <Button variant="danger" className="mr-auto" onClick={() => run((s) => A.adjustInvoice(s, { cardId: card.id, invoice, target: base, categoryId: null }, today), "Ajuste removido.", { undoable: true }) && onClose()}>Remover ajuste</Button>}<Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="adjform">Ajustar</Button></>}>
      <form id="adjform" onSubmit={submit} className="txform k-expense">
        <Field label="Valor certo da fatura">{(id) => <MoneyInput id={id} big value={target} onChange={setTarget} />}</Field>
        <dl className="adj-calc">
          <div><dt>Compras lançadas</dt><dd><Money cents={base} /></dd></div>
          <div><dt>{diff >= 0 ? "Ajuste a mais" : "Ajuste a menos (crédito)"}</dt><dd><Money cents={diff} sign tone={diff < 0 ? "in" : undefined} /></dd></div>
          <div className="tot"><dt>Fatura fica com</dt><dd><Money cents={target ?? 0} /></dd></div>
        </dl>
        <Segmented label="Como contar o ajuste" value={mode} onChange={setMode} options={[{ value: "fix", label: "Só acertar o valor" }, { value: "expense", label: "Contar como gasto" }]} />
        {mode === "expense"
          ? <Field label="Categoria do gasto">{(id) => <CategorySelect id={id} kind="expense" value={categoryId} onChange={setCategoryId} categories={state.categories} allowNone={false} />}</Field>
          : <p className="hint">Bom para começar do zero: a fatura fica com o valor certo e ocupa o limite, mas o ajuste não entra nos gastos, relatórios e orçamentos (as compras eram de antes de você usar o Plutus).</p>}
        {old && <p className="hint">Esta fatura já tem um ajuste de <Money cents={oldSigned} sign />. Ajustar de novo substitui o anterior.</p>}
      </form>
    </Modal>
  );
}

export function Cards() {
  const { state, today, run } = useApp();
  const ui = useUI();
  const route = useRoute();
  const [form, setForm] = useState<Draft | null>(null);
  const [refund, setRefund] = useState<Transaction | null>(null);
  const [adjust, setAdjust] = useState(false);
  const cards = state.cards.filter((c) => !c.archived);
  const card = state.cards.find((c) => c.id === route.param) ?? cards[0];
  const [invoice, setInvoice] = useState<string | null>(null);
  const tabsRef = useRef<HTMLDivElement>(null);

  const keys = useMemo(() => (card ? invoiceKeysForCard(card, state.transactions, today) : []), [card, state.transactions, today]);
  const curKey = card ? currentInvoice(card, today) : "";
  const key = invoice ?? curKey;
  const inv = card ? summarizeInvoice(card, key, state.transactions, today) : null;
  const usage = card ? cardUsage(card, state.transactions) : null;
  // abas de meses: até 12 faturas para trás (com movimento) e pelo menos 3 para frente
  const tabs = useMemo(() => {
    if (!card) return [];
    const back = addMonthsToKey(curKey, -12);
    let first = keys.find((k) => k >= back) ?? curKey;
    if (first > curKey) first = curKey;
    let last = addMonthsToKey(curKey, 3);
    for (const k of keys) if (k > last) last = k;
    if (key < first) first = key;
    if (key > last) last = key;
    const out: string[] = [];
    for (let k = first; k <= last; k = addMonthsToKey(k, 1)) out.push(k);
    return out.map((k) => summarizeInvoice(card, k, state.transactions, today));
  }, [card, keys, curKey, key, state.transactions, today]);
  useEffect(() => {
    const el = tabsRef.current?.querySelector<HTMLElement>(".ih-tab.on");
    el?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [key, card?.id]);
  const futureInstallments = card ? state.transactions.filter((t) => t.cardId === card.id && t.installment && t.invoice! > curKey).reduce((a, t) => a + t.amount, 0) : 0;
  const breakdown = useMemo(() => (inv ? filterTotals(state, inv.items) : null), [state, inv]);
  const groups = useMemo(() => {
    const m = new Map<string, Transaction[]>();
    if (inv) for (const t of [...inv.items, ...inv.payments].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))) m.set(t.date, [...(m.get(t.date) ?? []), t]);
    return [...m.entries()];
  }, [inv]);

  const archive = async (c: Card) => {
    const has = state.transactions.some((t) => t.cardId === c.id);
    const ok = await ui.confirm({ title: has ? "Arquivar cartão?" : "Excluir cartão?", danger: !has, confirmLabel: has ? "Arquivar" : "Excluir",
      text: has ? <>“{c.nickname || c.name}” tem compras registradas. Ao arquivar, ele sai das listas, mas faturas e histórico ficam guardados.</> : <>“{c.nickname || c.name}” será excluído.</> });
    if (ok) run((s) => (has ? A.saveCard(s, { ...c, archived: true }) : A.deleteCard(s, c.id)), has ? "Cartão arquivado." : "Cartão excluído.", { undoable: true }) && go("cartoes");
  };

  const firstAcc = state.accounts.find((a) => !a.archived)?.id ?? null;
  if (cards.length === 0 && !card) {
    return (
      <div className="page">
        <header className="page-h"><div><p className="eyebrow">Crédito</p><h1>Cartões</h1></div></header>
        <Panel><Empty icon={<LuCreditCard size={28} />} title="Nenhum cartão cadastrado" text="Cadastre o cartão com dia de fechamento e vencimento: o Plutus distribui compras e parcelas nas faturas certas." action={<Button variant="primary" onClick={() => setForm(blank(firstAcc))}>Adicionar cartão</Button>} /></Panel>
        {form && <CardForm draft={form} onClose={() => setForm(null)} />}
      </div>
    );
  }

  const adj = inv?.items.find((t) => t.adjustment);
  const bought = inv ? sum(inv.items.filter((t) => !t.adjustment && t.kind === "expense").map((t) => t.amount)) : 0;
  const credits = inv ? sum(inv.items.filter((t) => !t.adjustment && t.kind === "refund").map((t) => t.amount)) : 0;
  const catById = new Map(state.categories.map((c) => [c.id, c]));

  const itemRow = (t: Transaction) => {
    if (t.kind === "card_payment") return (
      <li key={t.id} className="row tx-row pay-row">
        <IconDot name="card" color="#3fbf9f" size={32} />
        <div className="row-main"><strong>Pagamento da fatura</strong><small>{state.accounts.find((a) => a.id === t.accountId)?.name ?? "—"}</small></div>
        <Money cents={-t.amount} tone="in" />
        <div className="row-actions">
          <IconButton label="Excluir pagamento" onClick={async () => {
            if (await ui.confirm({ title: "Excluir pagamento?", danger: true, confirmLabel: "Excluir", text: "O valor volta para a conta e a fatura fica em aberto de novo." }))
              run((s) => A.deleteTransaction(s, t.id), "Pagamento excluído.", { undoable: true });
          }}><LuTrash2 /></IconButton>
        </div>
      </li>
    );
    if (t.adjustment) return (
      <li key={t.id} className="row tx-row adj-row">
        <span className="idot" style={{ width: 32, height: 32, ["--c" as string]: "#8a93a8" }}><LuSlidersHorizontal size={16} /></span>
        <button className="row-main as-btn" onClick={() => setAdjust(true)}>
          <strong>Ajuste de fatura</strong>
          <small>{t.categoryId ? catById.get(t.categoryId)?.name ?? "Sem categoria" : "Só acerta o valor · não conta como gasto"}</small>
        </button>
        <Money cents={t.kind === "refund" ? -t.amount : t.amount} tone={t.kind === "refund" ? "in" : undefined} />
        <div className="row-actions">
          <IconButton label="Editar ajuste" onClick={() => setAdjust(true)}><LuPencil /></IconButton>
          <IconButton label="Remover ajuste" onClick={() => run((s) => A.deleteTransaction(s, t.id), "Ajuste removido.", { undoable: true })}><LuTrash2 /></IconButton>
        </div>
      </li>
    );
    const cat = catById.get(t.categoryId ?? "");
    const canAnticipate = !!t.installment && A.purchaseItems(state, t).some((x) => x.invoice! > curKey);
    return (
      <li key={t.id} className="row tx-row">
        <IconDot name={t.kind === "refund" ? "rotate-ccw" : cat?.icon ?? "tag"} color={cat?.color ?? "#9aa0b4"} size={32} />
        <button className="row-main as-btn" onClick={() => t.kind === "expense" && ui.openTx({ txId: t.id })}>
          <strong>{t.description}{t.installment && <span className="inst"> {t.installment.number}/{t.installment.total}</span>}{t.attachments?.length ? <AttachmentMark n={t.attachments.length} /> : null}</strong>
          <small>{isSplit(t) ? <span className="split-label" title={splitTitle(state, t)}><LuSplit aria-label="dividido" /> {splitNames(state, t)}</span> : cat?.name ?? "Sem categoria"}{t.installment && ` · compra de ${formatBRL(t.installment.purchaseTotal)}`}</small>
        </button>
        <Money cents={t.kind === "refund" ? -t.amount : t.amount} tone={t.kind === "refund" ? "in" : undefined} />
        <div className="row-actions">
          {t.kind === "expense" && <IconButton label="Estornar" onClick={() => setRefund(t)}><LuRotateCcw /></IconButton>}
          {canAnticipate && <IconButton label="Antecipar parcelas" onClick={async () => {
            const n = A.purchaseItems(state, t).filter((x) => x.invoice! > curKey).length;
            if (await ui.confirm({ title: "Antecipar parcelas?", text: <>As {n} parcelas restantes de “{t.description}” vão para a fatura atual ({formatMonth(curKey)}).</>, confirmLabel: "Antecipar" }))
              run((s) => A.anticipateInstallments(s, t.id, today), "Parcelas antecipadas.", { undoable: true });
          }}><LuFastForward /></IconButton>}
          <IconButton label={t.kind === "refund" ? "Excluir estorno" : "Cancelar compra"} onClick={async () => {
            const items = A.purchaseItems(state, t);
            if (await ui.confirm({ title: t.kind === "refund" ? "Excluir estorno?" : "Cancelar compra?", danger: true, confirmLabel: t.kind === "refund" ? "Excluir" : "Cancelar compra",
              text: t.kind === "refund" ? "O crédito sai da fatura e o limite volta a ser ocupado." : items.length > 1 ? <>Remove as {items.length} parcelas de “{t.description}” de todas as faturas.</> : <>Remove “{t.description}” da fatura.</> }))
              run((s) => (t.kind === "refund" ? A.deleteTransaction(s, t.id) : A.cancelPurchase(s, t.id)), t.kind === "refund" ? "Estorno excluído." : "Compra cancelada.", { undoable: true });
          }}><LuBan /></IconButton>
        </div>
      </li>
    );
  };

  return (
    <div className="page">
      <header className="page-h">
        <div><p className="eyebrow">Crédito</p><h1>Cartões</h1></div>
        <div className="h-actions">
          <Button variant="soft" icon={<LuPlus />} onClick={() => setForm(blank(firstAcc))}>Novo cartão</Button>
        </div>
      </header>

      <div className="card-rail">
        {cards.map((c) => <CardVisual key={c.id} card={c} used={cardUsage(c, state.transactions).used} active={c.id === card?.id} onClick={() => { setInvoice(null); go("cartoes", c.id); }} />)}
      </div>

      {card && inv && usage && breakdown && (
        <>
          <section className="inv-hero" style={{ ["--c" as string]: card.color }}>
            <div className="ih-top">
              <div className="ih-card">
                <BankLogo logo={card.logo} icon="card" color={card.color} size={34} label={card.institution || card.name} />
                <span><strong>{card.nickname || card.name}</strong><small>{card.brand} · fecha dia {card.closingDay} · vence dia {card.dueDay}</small></span>
              </div>
              <div className="ih-tools">
                <IconButton label="Editar cartão" onClick={() => setForm(card)}><LuPencil /></IconButton>
                <IconButton label="Arquivar ou excluir" onClick={() => archive(card)}>{state.transactions.some((t) => t.cardId === card.id) ? <LuArchive /> : <LuTrash2 />}</IconButton>
              </div>
            </div>

            <div className="ih-months">
              <IconButton label="Fatura anterior" onClick={() => setInvoice(addMonthsToKey(key, -1))}><LuChevronLeft /></IconButton>
              <div className="ih-tabs" ref={tabsRef} role="tablist" aria-label="Faturas">
                {tabs.map((u) => (
                  <button key={u.invoice} role="tab" aria-selected={u.invoice === key} className={`ih-tab s-${u.status} ${u.invoice === key ? "on" : ""} ${u.invoice === curKey ? "cur" : ""}`} onClick={() => setInvoice(u.invoice)}>
                    <span>{monthName(u.invoice)}{u.invoice.slice(0, 4) !== curKey.slice(0, 4) && <sup>{u.invoice.slice(2, 4)}</sup>}</span>
                    <small>{u.total ? formatBRL(u.total).replace(/,\d\d$/, "") : "—"}</small>
                  </button>
                ))}
              </div>
              <IconButton label="Próxima fatura" onClick={() => setInvoice(addMonthsToKey(key, 1))}><LuChevronRight /></IconButton>
            </div>

            <div className="ih-main">
              <small>Fatura de {formatMonth(key)}{key === curKey && " · atual"}</small>
              <div className="ih-value"><Money cents={inv.total} /><Badge tone={STATUS_TONE[inv.status]}>{INVOICE_STATUS_LABEL[inv.status]}</Badge></div>
              <p>Fecha em <b>{dayMonth(inv.closingDate)}</b> · vence em <b>{dayMonth(inv.dueDate)}</b>{inv.paid > 0 && <> · pago <Money cents={inv.paid} />{inv.remaining > 0 && <>, falta <Money cents={inv.remaining} /></>}</>}</p>
            </div>

            <div className="ih-actions">
              {inv.remaining > 0 && <Button variant="primary" icon={<LuWallet />} onClick={() => ui.openPay(card.id, key)}>{inv.status === "open" || inv.status === "future" ? "Adiantar pagamento" : "Pagar fatura"}</Button>}
              <Button variant="soft" icon={<LuSlidersHorizontal />} onClick={() => setAdjust(true)}>Ajustar fatura</Button>
              <Button variant="soft" icon={<LuPlus />} onClick={() => ui.openTx({ kind: "expense", cardId: card.id })}>Nova compra</Button>
            </div>
          </section>

          <div className="card-layout2">
            <Panel title={<>Lançamentos da fatura <Badge>{inv.items.length}</Badge></>}>
              {groups.length === 0 ? (
                <Empty title="Nenhuma compra nesta fatura" text={key <= curKey ? "Se a fatura já tem um valor e você não quer lançar compra por compra, use “Ajustar fatura”." : undefined}
                  action={key <= curKey ? <Button variant="soft" icon={<LuSlidersHorizontal />} onClick={() => setAdjust(true)}>Ajustar fatura</Button> : undefined} />
              ) : groups.map(([date, txs]) => (
                <div key={date} className="day">
                  <h3 className="day-h"><span>{relativeDay(date, today)}</span><small>{formatDate(date)}</small></h3>
                  <ul className="rows">{txs.map(itemRow)}</ul>
                </div>
              ))}
              <p className="inv-dates">Entram nesta fatura as compras de {formatDate(inv.openFrom).slice(0, 5)} a {formatDate(inv.lastPurchaseDay).slice(0, 5)}.</p>
            </Panel>

            <div className="card-side">
              <Panel title="Limite">
                <div className="limit">
                  <div className="limit-n"><small>Disponível</small><Money cents={usage.available} tone={usage.available < 0 ? "out" : undefined} className="n2" /></div>
                  <Progress value={usage.usedPct} />
                  <div className="limit-legend"><span>Usado <Money cents={usage.used} /></span><span>Total <Money cents={usage.limit} /></span></div>
                </div>
                <dl className="facts">
                  <div><dt>Parcelas futuras</dt><dd><Money cents={futureInstallments} /></dd></div>
                  <div><dt>Paga com</dt><dd>{state.accounts.find((a) => a.id === card.paymentAccountId)?.name ?? "—"}</dd></div>
                </dl>
              </Panel>

              <Panel title="Resumo da fatura">
                <dl className="inv-summary">
                  <div><dt>Compras</dt><dd><Money cents={bought} /></dd></div>
                  {credits > 0 && <div><dt>Estornos</dt><dd><Money cents={-credits} tone="in" /></dd></div>}
                  {adj && <div><dt>Ajuste</dt><dd><Money cents={adj.kind === "refund" ? -adj.amount : adj.amount} sign /></dd></div>}
                  <div className="tot"><dt>Total</dt><dd><Money cents={inv.total} /></dd></div>
                  {inv.paid > 0 && <div><dt>Pago</dt><dd><Money cents={-inv.paid} tone="in" /></dd></div>}
                  {inv.paid > 0 && <div className="tot"><dt>Falta pagar</dt><dd><Money cents={inv.remaining} tone={inv.remaining > 0 ? "out" : undefined} /></dd></div>}
                </dl>
                {breakdown.byCategory.length > 0 && (
                  <>
                    <h3 className="sub-h">Por categoria</h3>
                    <ul className="cat-bars">
                      {breakdown.byCategory.slice(0, 6).map((b) => {
                        const c = b.categoryId ? catById.get(b.categoryId) : undefined;
                        const pct = breakdown.expense ? b.value / breakdown.expense : 0;
                        return (
                          <li key={b.categoryId ?? "none"}>
                            <IconDot name={c?.icon ?? "tag"} color={c?.color ?? "#8a93a8"} size={24} />
                            <span className="fb-name">{c?.name ?? "Sem categoria"}</span>
                            <Money cents={b.value} />
                            <span className="fb-bar"><i style={{ width: `${Math.max(2, pct * 100)}%`, background: c?.color ?? "#8a93a8" }} /></span>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}
              </Panel>
            </div>
          </div>
        </>
      )}
      {form && <CardForm draft={form} onClose={() => setForm(null)} />}
      {refund && <RefundForm t={refund} onClose={() => setRefund(null)} />}
      {adjust && card && <AdjustForm card={card} invoice={key} onClose={() => setAdjust(false)} />}
    </div>
  );
}
