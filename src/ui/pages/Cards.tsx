import React, { useMemo, useState } from "react";
import { LuArchive, LuBan, LuChevronLeft, LuChevronRight, LuCreditCard, LuFastForward, LuPencil, LuPlus, LuRotateCcw, LuSplit, LuTrash2 } from "react-icons/lu";
import type { Card, Transaction } from "../../domain/types";
import { addMonthsToKey, formatDate, formatMonth, formatMonthShort } from "../../domain/dates";
import { cardUsage, currentInvoice, invoiceKeysForCard, summarizeInvoice, INVOICE_STATUS_LABEL, type InvoiceStatus } from "../../domain/invoices";
import { formatBRL } from "../../domain/money";
import { isSplit } from "../../domain/splits";
import { splitNames, splitTitle } from "./Transactions";
import { AttachmentMark } from "../components/Attachments";
import { BankLogo, LogoPicker } from "../components/BankLogo";
import * as A from "../../store/actions";
import { useApp } from "../../store/store";
import { useUI } from "../ui";
import { IconDot } from "../icons";
import { Badge, Button, ColorPicker, Empty, Field, IconButton, Modal, Money, MoneyInput, Panel, Progress } from "../components/kit";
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

export function Cards() {
  const { state, today, run } = useApp();
  const ui = useUI();
  const route = useRoute();
  const [form, setForm] = useState<Draft | null>(null);
  const [refund, setRefund] = useState<Transaction | null>(null);
  const cards = state.cards.filter((c) => !c.archived);
  const card = state.cards.find((c) => c.id === route.param) ?? cards[0];
  const [invoice, setInvoice] = useState<string | null>(null);

  const keys = useMemo(() => (card ? invoiceKeysForCard(card, state.transactions, today) : []), [card, state.transactions, today]);
  const curKey = card ? currentInvoice(card, today) : "";
  const key = invoice && keys.includes(invoice) ? invoice : curKey;
  const inv = card ? summarizeInvoice(card, key, state.transactions, today) : null;
  const usage = card ? cardUsage(card, state.transactions) : null;
  const upcoming = card ? Array.from({ length: 6 }, (_, i) => summarizeInvoice(card, addMonthsToKey(curKey, i), state.transactions, today)) : [];
  const maxUp = Math.max(1, ...upcoming.map((u) => u.total));
  const futureInstallments = card ? state.transactions.filter((t) => t.cardId === card.id && t.installment && t.invoice! > curKey).reduce((a, t) => a + t.amount, 0) : 0;

  const idx = keys.indexOf(key);
  const step = (d: number) => {
    const next = idx >= 0 ? keys[idx + d] : undefined;
    setInvoice(next ?? addMonthsToKey(key, d));
  };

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

  return (
    <div className="page">
      <header className="page-h">
        <div><p className="eyebrow">Crédito</p><h1>Cartões</h1></div>
        <div className="h-actions">
          <Button variant="soft" icon={<LuPlus />} onClick={() => setForm(blank(firstAcc))}>Novo cartão</Button>
          {card && <Button variant="primary" icon={<LuCreditCard />} onClick={() => ui.openTx({ kind: "expense", cardId: card.id })}>Nova compra</Button>}
        </div>
      </header>

      <div className="card-rail">
        {cards.map((c) => <CardVisual key={c.id} card={c} used={cardUsage(c, state.transactions).used} active={c.id === card?.id} onClick={() => { setInvoice(null); go("cartoes", c.id); }} />)}
      </div>

      {card && inv && usage && (
        <>
          <div className="card-layout">
            <Panel title={card.nickname || card.name} action={<div className="h-actions">
              <IconButton label="Editar cartão" onClick={() => setForm(card)}><LuPencil /></IconButton>
              <IconButton label="Arquivar ou excluir" onClick={() => archive(card)}>{state.transactions.some((t) => t.cardId === card.id) ? <LuArchive /> : <LuTrash2 />}</IconButton>
            </div>}>
              <div className="limit">
                <div className="limit-n"><small>Limite disponível</small><Money cents={usage.available} tone={usage.available < 0 ? "out" : undefined} className="n2" /></div>
                <Progress value={usage.usedPct} />
                <div className="limit-legend"><span>Usado <Money cents={usage.used} /></span><span>Total <Money cents={usage.limit} /></span></div>
              </div>
              <dl className="facts">
                <div><dt>Fecha</dt><dd>dia {card.closingDay}</dd></div>
                <div><dt>Vence</dt><dd>dia {card.dueDay}</dd></div>
                <div><dt>Parcelas futuras</dt><dd><Money cents={futureInstallments} /></dd></div>
                <div><dt>Paga com</dt><dd>{state.accounts.find((a) => a.id === card.paymentAccountId)?.name ?? "—"}</dd></div>
              </dl>
              <h3 className="sub-h">Próximas faturas</h3>
              <div className="up-bars">
                {upcoming.map((u) => (
                  <button key={u.invoice} className={`ub ${u.invoice === key ? "on" : ""}`} onClick={() => setInvoice(u.invoice)}>
                    <span className="ub-v">{formatBRL(u.total).replace(",00", "")}</span>
                    <i style={{ height: `${Math.max(4, (u.total / maxUp) * 64)}px` }} />
                    <small>{formatMonthShort(u.invoice)}</small>
                  </button>
                ))}
              </div>
            </Panel>

            <Panel className="invoice">
              <div className="inv-nav">
                <IconButton label="Fatura anterior" onClick={() => step(-1)}><LuChevronLeft /></IconButton>
                <div className="inv-title">
                  <strong>Fatura de {formatMonth(key)}</strong>
                  <Badge tone={STATUS_TONE[inv.status]}>{INVOICE_STATUS_LABEL[inv.status]}</Badge>
                </div>
                <IconButton label="Próxima fatura" onClick={() => step(1)}><LuChevronRight /></IconButton>
              </div>
              <div className="inv-sum">
                <div><small>Total</small><Money cents={inv.total} className="n2" /></div>
                <div><small>Pago</small><Money cents={inv.paid} /></div>
                <div><small>Restante</small><Money cents={inv.remaining} tone={inv.remaining > 0 ? "out" : undefined} /></div>
              </div>
              <p className="inv-dates">Compras de {formatDate(inv.openFrom).slice(0, 5)} a {formatDate(inv.lastPurchaseDay).slice(0, 5)} · fecha {formatDate(inv.closingDate)} · vence <b>{formatDate(inv.dueDate)}</b></p>
              {inv.remaining > 0 && <Button variant={inv.status === "open" ? "soft" : "primary"} className="full" onClick={() => ui.openPay(card.id, key)}>{inv.status === "open" ? "Adiantar pagamento" : "Pagar fatura"}</Button>}

              {inv.items.length === 0 && inv.payments.length === 0 ? <Empty title="Nenhuma compra nesta fatura" /> : (
                <ul className="rows">
                  {[...inv.items].sort((a, b) => b.date.localeCompare(a.date)).map((t) => {
                    const cat = state.categories.find((c) => c.id === t.categoryId);
                    const canAnticipate = !!t.installment && A.purchaseItems(state, t).some((x) => x.invoice! > curKey);
                    return (
                      <li key={t.id} className="row tx-row">
                        <IconDot name={t.kind === "refund" ? "rotate-ccw" : cat?.icon ?? "tag"} color={cat?.color ?? "#9aa0b4"} size={32} />
                        <button className="row-main as-btn" onClick={() => t.kind === "expense" && ui.openTx({ txId: t.id })}>
                          <strong>{t.description}{t.installment && <span className="inst"> {t.installment.number}/{t.installment.total}</span>}{t.attachments?.length ? <AttachmentMark n={t.attachments.length} /> : null}</strong>
                          <small>{formatDate(t.date)} · {isSplit(t) ? <span className="split-label" title={splitTitle(state, t)}><LuSplit aria-label="dividido" /> {splitNames(state, t)}</span> : cat?.name ?? "Sem categoria"}{t.installment && ` · compra de ${formatBRL(t.installment.purchaseTotal)}`}</small>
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
                  })}
                  {inv.payments.map((p) => (
                    <li key={p.id} className="row tx-row pay-row">
                      <IconDot name="card" color="#3fbf9f" size={32} />
                      <div className="row-main"><strong>Pagamento</strong><small>{formatDate(p.date)} · {state.accounts.find((a) => a.id === p.accountId)?.name}</small></div>
                      <Money cents={-p.amount} tone="in" />
                      <div className="row-actions">
                        <IconButton label="Excluir pagamento" onClick={async () => {
                          if (await ui.confirm({ title: "Excluir pagamento?", danger: true, confirmLabel: "Excluir", text: "O valor volta para a conta e a fatura fica em aberto de novo." }))
                            run((s) => A.deleteTransaction(s, p.id), "Pagamento excluído.", { undoable: true });
                        }}><LuTrash2 /></IconButton>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </>
      )}
      {form && <CardForm draft={form} onClose={() => setForm(null)} />}
      {refund && <RefundForm t={refund} onClose={() => setRefund(null)} />}
    </div>
  );
}
