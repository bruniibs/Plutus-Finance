import React, { useMemo, useState } from "react";
import { LuArrowDownLeft, LuArrowLeftRight, LuArrowUpRight, LuChevronDown, LuCreditCard, LuRepeat } from "react-icons/lu";
import type { AppState, Category, CategoryKind, Frequency, TxStatus } from "../../domain/types";
import type { AttachmentMeta } from "../../domain/attachments";
import { AttachmentsField } from "./Attachments";
import { firstRule } from "../../domain/rules";
import { SplitEditor, rowsFromSplits, splitRemainder, splitsFromRows, type SplitRow } from "./SplitEditor";
import { FREQUENCY_LABEL } from "../../domain/recurrence";
import { addMonthsToKey, formatDate, formatMonth } from "../../domain/dates";
import { formatBRL } from "../../domain/money";
import { invoiceDates, invoiceForPurchase } from "../../domain/invoices";
import { splitInstallments } from "../../domain/money";
import * as A from "../../store/actions";
import { PAYMENT_METHODS } from "../../store/defaults";
import { useApp } from "../../store/store";
import { useUI } from "../ui";
import { Button, Field, Modal, MoneyInput, Segmented, Toggle } from "./kit";
import { CategorySelect, SourceSelect } from "./pickers";
import { balancesById } from "../../domain/ledger";
import { inboxKey } from "../../domain/inbox";

type Kind = "expense" | "income" | "transfer";

export { CategorySelect } from "./pickers";

const initialRows = rowsFromSplits;

function initial(state: AppState, opts: ReturnType<typeof useUI>["txForm"], today: string) {
  const firstAcc = state.accounts.find((a) => !a.archived)?.id ?? null;
  const t = opts?.txId ? state.transactions.find((x) => x.id === opts.txId) : undefined;
  if (t && t.cardId && t.kind === "expense") {
    const items = A.purchaseItems(state, t).sort((a, b) => a.invoice!.localeCompare(b.invoice!));
    return {
      kind: "expense" as Kind, source: "card:" + t.cardId, amount: t.installment?.purchaseTotal ?? t.amount,
      description: t.description, date: t.date, dueDate: "", status: "paid" as TxStatus, toAccountId: null as string | null,
      categoryId: t.categoryId, installments: t.installment?.total ?? 1, firstInvoice: items[0]?.invoice ?? null,
      paymentMethod: "Crédito", notes: t.notes, tags: t.tags.join(", "), groupId: t.installment?.groupId ?? t.id,
      rows: initialRows(A.purchaseSplits(state, t), t.categoryId), attachments: t.attachments ?? [],
    };
  }
  if (t) {
    return {
      kind: t.kind as Kind, source: "acc:" + t.accountId, amount: t.amount, description: t.description, date: t.date,
      dueDate: t.dueDate ?? "", status: t.status, toAccountId: t.toAccountId, categoryId: t.categoryId, installments: 1,
      firstInvoice: null, paymentMethod: t.paymentMethod, notes: t.notes, tags: t.tags.join(", "), groupId: undefined as string | undefined,
      rows: initialRows(t.splits ?? null, t.categoryId), attachments: t.attachments ?? [],
    };
  }
  const d = opts?.inbox?.draft;
  if (d) {
    const src = d.source ?? "acc:" + firstAcc;
    return {
      kind: d.kind as Kind, source: src, amount: d.amount, description: d.description, date: d.date, dueDate: "",
      status: (d.date > today ? "pending" : "paid") as TxStatus, toAccountId: null as string | null,
      categoryId: d.categoryId, installments: src.startsWith("card:") ? d.installments : 1, firstInvoice: null as string | null,
      paymentMethod: d.kind === "income" ? "Pix" : "Débito", notes: d.notes, tags: "", groupId: undefined as string | undefined,
      rows: initialRows(d.splits, d.categoryId), attachments: d.attachments ?? [],
    };
  }
  const source = opts?.cardId ? "card:" + opts.cardId : "acc:" + (opts?.accountId ?? firstAcc);
  return {
    kind: (opts?.kind ?? "expense") as Kind, source, amount: null as number | null, description: "", date: opts?.date ?? today, dueDate: "",
    status: (opts?.date && opts.date > today ? "pending" : "paid") as TxStatus, toAccountId: state.accounts.find((a) => !a.archived && "acc:" + a.id !== source)?.id ?? null,
    categoryId: null as string | null, installments: 1, firstInvoice: null as string | null, paymentMethod: "Pix", notes: "", tags: "", groupId: undefined as string | undefined,
    rows: [] as SplitRow[], attachments: [] as AttachmentMeta[],
  };
}

export function TxForm() {
  const store = useApp();
  const { state, today } = store;
  const ui = useUI();
  const opts = ui.txForm;
  const editing = !!opts?.txId;
  const [f, setF] = useState(() => initial(state, opts, today));
  const [more, setMore] = useState(!!(f.notes || f.tags));
  const [repeat, setRepeat] = useState(false);
  const [freq, setFreq] = useState<Frequency>("monthly");
  const [isSub, setIsSub] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));

  const accounts = state.accounts.filter((a) => !a.archived);
  const cards = state.cards.filter((c) => !c.archived);
  const balances = useMemo(() => balancesById(state), [state]);
  const isCard = f.kind === "expense" && f.source.startsWith("card:");
  const sourceId = f.source.split(":")[1] || null;
  const card = isCard ? state.cards.find((c) => c.id === sourceId) : undefined;
  const editingOther = editing && (state.transactions.find((t) => t.id === opts?.txId)?.kind === "card_payment" || state.transactions.find((t) => t.id === opts?.txId)?.kind === "refund");

  const invoiceInfo = useMemo(() => {
    if (!card || !f.date) return null;
    const auto = invoiceForPurchase(card, f.date);
    const first = f.firstInvoice ?? auto;
    const d = invoiceDates(card, first);
    const parts = f.amount && f.amount >= f.installments ? splitInstallments(f.amount, f.installments) : null;
    return { auto, first, due: d.dueDate, parts, options: [-1, 0, 1, 2].map((n) => addMonthsToKey(auto, n)) };
  }, [card, f.date, f.firstInvoice, f.amount, f.installments]);

  // regra automática: ao sair da descrição, sugere categoria (e tags) se ainda não escolheu
  const [ruleHint, setRuleHint] = useState<string | null>(null);
  const applyRule = () => {
    if (editing || f.kind === "transfer" || f.categoryId || f.rows.length) return;
    const r = firstRule(state.rules, { description: f.description, amount: f.kind === "income" ? f.amount ?? 1 : -(f.amount ?? 1), source: f.source });
    const cat = r?.categoryId ? state.categories.find((c) => c.id === r.categoryId && c.kind === f.kind) : undefined;
    if (!r || (!cat && !r.tags.length)) return;
    setF((p) => ({ ...p, categoryId: cat?.id ?? p.categoryId, tags: r.tags.length ? [...new Set([...p.tags.split(",").map((t) => t.trim()).filter(Boolean), ...r.tags])].join(", ") : p.tags }));
    setRuleHint(`Preenchido pela regra “${r.name}”.`);
  };

  // dividir em categorias: a principal fica com o que sobrar do total
  const splitting = f.kind !== "transfer" && f.rows.length > 0;
  const remainder = splitRemainder(f.rows, f.amount);

  const linkedGoal = editing ? state.goals.find((g) => g.entries.some((e) => e.txId === opts?.txId)) : undefined;
  if (linkedGoal) {
    return (
      <Modal title="Transferência de meta" onClose={ui.closeTx}>
        <p>Esta transferência foi criada por um aporte ou retirada da meta “{linkedGoal.name}”. Para corrigir, exclua o registro no histórico da meta (a transferência sai junto) e registre de novo.</p>
      </Modal>
    );
  }
  const investTx = editing ? state.transactions.find((t) => t.id === opts?.txId && t.investmentId) : undefined;
  if (investTx) {
    const inv = (state.investments ?? []).find((i) => i.id === investTx.investmentId);
    return (
      <Modal title={investTx.accountId ? "Aplicação em investimento" : "Resgate de investimento"} onClose={ui.closeTx}>
        <p>Esta transferência foi criada {inv ? <>no investimento “{inv.name}”</> : "por um investimento que já foi excluído"}. Para corrigir, exclua o movimento {inv ? "no histórico do investimento (a transferência sai junto)" : "pela lista de lançamentos"} e registre de novo.</p>
      </Modal>
    );
  }
  if (editingOther) {
    return (
      <Modal title="Lançamento automático" onClose={ui.closeTx}>
        <p>Pagamentos de fatura e estornos são gerados pela tela de Cartões. Para corrigir, exclua-o pela lista de lançamentos e registre de novo no cartão.</p>
      </Modal>
    );
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const fromInbox = opts?.inbox;
    if (fromInbox && A.inboxAlreadyApplied(state, fromInbox.id)) { fromInbox.onSaved(); ui.closeTx(); return; }
    // vindo da caixa de entrada: marca o que for criado, para confirmar duas vezes não duplicar
    const run = (fn: (s: AppState) => AppState, msg?: string, o?: { undoable?: boolean }) =>
      store.run(fromInbox ? (s) => A.tagCreated(s, fn(s), inboxKey(fromInbox.id)) : fn, msg, o);
    const tags = f.tags.split(",").map((t) => t.trim()).filter(Boolean);
    if (splitting && remainder < 0) {
      store.run(() => { throw new A.ValidationError(`As categorias somam ${formatBRL(-remainder)} a mais que o valor total.`); });
      return;
    }
    const splits = splitting ? splitsFromRows(f.rows, f.categoryId, f.amount) : null;
    let ok: boolean;
    if (repeat && f.kind !== "transfer") {
      ok = run((s) => {
        let n = A.saveRecurrence(s, {
          name: f.description || (f.kind === "income" ? "Receita fixa" : "Despesa fixa"), kind: f.kind as "income" | "expense", amount: f.amount ?? 0,
          frequency: freq, custom: null, startDate: f.date, endDate: null, categoryId: f.categoryId, splits,
          accountId: isCard ? null : sourceId, cardId: isCard ? sourceId : null, isSubscription: isSub, active: true,
          paymentMethod: f.paymentMethod, notes: f.notes, tags, includeStart: true,
        }, today);
        const rec = n.recurrences[n.recurrences.length - 1];
        if (!isCard && f.status === "paid") n = A.payOccurrence(n, rec.id, f.date, today);
        return n;
      }, `Recorrência criada (${FREQUENCY_LABEL[freq].toLowerCase()}).`, { undoable: true });
    } else if (isCard) {
      ok = run((s) => A.saveCardPurchase(s, {
        description: f.description, amount: f.amount ?? 0, date: f.date, installments: f.installments, cardId: sourceId!,
        categoryId: f.categoryId, splits, attachments: f.attachments, notes: f.notes, tags, firstInvoice: f.firstInvoice,
      }, f.groupId), editing ? "Compra atualizada." : f.installments > 1 ? `Compra registrada em ${f.installments}x.` : "Compra registrada.", { undoable: true });
    } else {
      ok = run((s) => A.saveTransaction(s, {
        kind: f.kind, description: f.description, amount: f.amount ?? 0, date: f.date,
        dueDate: f.status === "paid" ? (f.dueDate || null) : (f.dueDate || f.date), status: f.status,
        accountId: sourceId, toAccountId: f.toAccountId, categoryId: f.categoryId, splits, attachments: f.attachments, paymentMethod: f.paymentMethod, notes: f.notes, tags,
      }, editing ? opts!.txId : undefined), editing ? "Lançamento atualizado." : "Lançamento registrado.", { undoable: true });
    }
    if (ok) { fromInbox?.onSaved(); ui.closeTx(); }
  };

  const title = editing ? "Editar lançamento" : opts?.inbox ? "Revisar lançamento do Telegram" : "Novo lançamento";
  const pendingLabel = f.kind === "income" ? "A receber" : "A pagar";
  const doneLabel = f.kind === "income" ? "Recebido" : f.kind === "transfer" ? "Feita" : "Pago";

  return (
    <Modal title={title} onClose={ui.closeTx} footer={<>
      <Button onClick={ui.closeTx}>Cancelar</Button>
      <Button variant="primary" type="submit" form="txform">{editing ? "Salvar" : repeat ? "Criar recorrência" : "Adicionar"}</Button>
    </>}>
      <form id="txform" onSubmit={submit} className={`txform k-${f.kind}`}>
        {!editing || !f.groupId ? (
          <Segmented label="Tipo" value={f.kind} onChange={(k) => setF((p) => ({ ...p, kind: k, categoryId: null, rows: [], source: k === "expense" ? p.source : p.source.startsWith("card:") ? "acc:" + (accounts[0]?.id ?? "") : p.source }))} options={[
            { value: "expense", label: "Despesa", icon: <LuArrowUpRight /> },
            { value: "income", label: "Receita", icon: <LuArrowDownLeft /> },
            { value: "transfer", label: "Transferência", icon: <LuArrowLeftRight /> },
          ]} />
        ) : null}

        {editing && state.transactions.find((t) => t.id === opts?.txId)?.recurrence && (
          <p className="card-hint"><LuRepeat /> Esta é uma cobrança de recorrência. Alterar aqui muda só esta ocorrência — para mudar todas, edite em Recorrências.</p>
        )}
        <Field label={isCard ? "Valor total da compra" : "Valor"}>{(id) => <MoneyInput id={id} big value={f.amount} onChange={(v) => set("amount", v)} />}</Field>

        <div className="grid2">
          <Field label="Descrição" hint={ruleHint ?? undefined}>{(id) => <input id={id} value={f.description} onChange={(e) => set("description", e.target.value)} onBlur={applyRule} placeholder={f.kind === "income" ? "Ex.: Salário" : f.kind === "transfer" ? "Ex.: Guardar na reserva" : "Ex.: Mercado"} maxLength={80} />}</Field>
          <Field label={isCard ? "Data da compra" : "Data"}>{(id) => <input id={id} type="date" value={f.date} onChange={(e) => set("date", e.target.value)} required />}</Field>
        </div>

        <div className="grid2">
          <Field label={f.kind === "transfer" ? "De" : f.kind === "income" ? "Entrar em" : "Pagar com"}>{(id) => (
            <SourceSelect id={id} value={f.source} accounts={accounts} cards={f.kind === "expense" ? cards : []} balances={balances}
              onChange={(v) => v && setF((p) => ({ ...p, source: v, firstInvoice: null }))} />
          )}</Field>
          {f.kind === "transfer" ? (
            <Field label="Para">{(id) => (
              <SourceSelect id={id} rawAccounts value={f.toAccountId} accounts={accounts.filter((a) => "acc:" + a.id !== f.source)} balances={balances} onChange={(v) => set("toAccountId", v)} />
            )}</Field>
          ) : (
            <Field label={splitting ? "Categoria principal" : "Categoria"}>{(id) => <CategorySelect id={id} kind={f.kind as CategoryKind} value={f.categoryId} onChange={(v) => set("categoryId", v)} categories={state.categories} />}</Field>
          )}
        </div>

        {f.kind !== "transfer" && (
          <SplitEditor kind={f.kind as CategoryKind} total={f.amount} main={f.categoryId} rows={f.rows} onChange={(rows) => set("rows", rows)} />
        )}
        {!(repeat && !editing) && <AttachmentsField value={f.attachments} onChange={(v) => set("attachments", v)} />}

        {isCard && invoiceInfo && (
          <div className="card-box">
            <div className="grid2">
              <Field label="Parcelas">{(id) => (
                <select id={id} value={f.installments} onChange={(e) => set("installments", Number(e.target.value))}>
                  {Array.from({ length: 24 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n === 1 ? "À vista" : `${n}x`}</option>)}
                </select>
              )}</Field>
              <Field label="Primeira parcela na fatura de">{(id) => (
                <select id={id} value={invoiceInfo.first} onChange={(e) => set("firstInvoice", e.target.value === invoiceInfo.auto ? null : e.target.value)}>
                  {invoiceInfo.options.map((k) => <option key={k} value={k}>{formatMonth(k)}{k === invoiceInfo.auto ? " (automático)" : ""}</option>)}
                </select>
              )}</Field>
            </div>
            <p className="card-hint"><LuCreditCard /> {invoiceInfo.parts
              ? <>{f.installments > 1 ? <>{f.installments}x de <b>{formatBRL(invoiceInfo.parts[1] ?? invoiceInfo.parts[0])}</b>{invoiceInfo.parts[0] !== invoiceInfo.parts[1] && <> (1ª de {formatBRL(invoiceInfo.parts[0])})</>}, </> : null}
                começando na fatura que vence em <b>{formatDate(invoiceInfo.due)}</b>. O limite é ocupado pelo valor total.</>
              : "Informe o valor para ver as parcelas."}</p>
          </div>
        )}

        {!isCard && (
          <div className="grid2">
            <Field label="Situação">{() => (
              <Segmented label="Situação" value={f.status === "paid" ? "paid" : "pending"} onChange={(v) => set("status", v as TxStatus)} options={[
                { value: "paid", label: doneLabel }, { value: "pending", label: pendingLabel },
              ]} />
            )}</Field>
            {f.status !== "paid" && (
              <Field label="Vencimento" hint="Entra no saldo projetado nessa data.">{(id) => <input id={id} type="date" value={f.dueDate || f.date} onChange={(e) => set("dueDate", e.target.value)} />}</Field>
            )}
          </div>
        )}

        {!editing && f.kind !== "transfer" && (!isCard || f.installments === 1) && (
          <div className="repeat-box">
            <Toggle checked={repeat} onChange={setRepeat} label="Repetir" />
            {repeat && (
              <>
                <select aria-label="Frequência" value={freq} onChange={(e) => setFreq(e.target.value as Frequency)}>
                  {Object.entries(FREQUENCY_LABEL).filter(([k]) => k !== "custom").map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                {f.kind === "expense" && <Toggle checked={isSub} onChange={setIsSub} label="Assinatura" />}
              </>
            )}
          </div>
        )}

        <button type="button" className={`more ${more ? "open" : ""}`} onClick={() => setMore(!more)} aria-expanded={more}>
          Mais detalhes <LuChevronDown />
        </button>
        {more && (
          <div className="grid2">
            {!isCard && <Field label="Forma de pagamento">{(id) => (
              <select id={id} value={f.paymentMethod} onChange={(e) => set("paymentMethod", e.target.value)}>
                {PAYMENT_METHODS.filter((m) => m !== "Crédito").map((m) => <option key={m}>{m}</option>)}
              </select>
            )}</Field>}
            <Field label="Tags" hint="Separe por vírgula">{(id) => <input id={id} value={f.tags} onChange={(e) => set("tags", e.target.value)} placeholder="freela, viagem" />}</Field>
            <Field label="Observações" className="span2">{(id) => <textarea id={id} rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} maxLength={500} />}</Field>
          </div>
        )}
      </form>
    </Modal>
  );
}
