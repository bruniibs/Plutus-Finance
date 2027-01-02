/**
 * Ações = funções puras (estado antigo + entrada) -> estado novo.
 * Toda validação financeira acontece AQUI, antes de qualquer coisa ser salva.
 * Se algo estiver errado, a ação lança um Error com mensagem em português,
 * e a interface mostra essa mensagem sem alterar nada.
 */
import type { Account, AppState, Budget, Card, Debt, Goal, GoalEntry, Category, Cents, ISODate, Investment, InvestmentEntry, MonthKey, Recurrence, Rule, Transaction, TxKind, TxStatus } from "../domain/types";
import { INVESTMENT_KIND, investmentValueAt } from "../domain/investments";
import { occurrenceTx, syncRecurrences } from "../domain/recurrence";
import { goalSaved } from "../domain/goals";
import { debtStatus, nextDueDate } from "../domain/debts";
import { findInstallmentGroup, type ImportRow, type ImportTarget } from "../domain/importers/plan";
import { accountEffect as accountEffectOf } from "../domain/ledger";
import { currentInvoice, invoiceDates, planInstallments, summarizeInvoice, invoiceForPurchase } from "../domain/invoices";
import { addDays, addMonths, addMonthsToKey } from "../domain/dates";
import { splitInstallments } from "../domain/money";
import { normRuleText, parseTerms, ruleMatches } from "../domain/rules";
import { uid } from "./defaults";
import { inboxKey, type InboxItem } from "../domain/inbox";
import { cleanAttachments, type AttachmentMeta } from "../domain/attachments";
import { isSplit, normalizeSplits, scaleSplits, txCategoryIds, type Split } from "../domain/splits";
import type { DetectedSubscription, PriceAlert } from "../domain/subscriptions";
import { cleanFilter, type TxFilter } from "../domain/txfilter";

export class ValidationError extends Error {}
function fail(msg: string): never {
  throw new ValidationError(msg);
}

const now = () => new Date().toISOString();

function assertAmount(v: Cents) {
  if (!Number.isInteger(v) || v <= 0) fail("Informe um valor maior que zero.");
  if (v > 100_000_000_00) fail("Valor alto demais — confira se digitou certo.");
}

/** Campo de comprovantes do lançamento: lista nova, a antiga (se não veio nada) ou nenhum. */
function attachmentsOf(next: AttachmentMeta[] | undefined, prev: AttachmentMeta[] | undefined): { attachments?: AttachmentMeta[] } {
  const list = next === undefined ? prev : cleanAttachments(next);
  return list && list.length ? { attachments: list } : {};
}

const accountExists = (s: AppState, id: string | null) => !!id && s.accounts.some((a) => a.id === id);

/** Divisão em categorias validada (null = sem divisão; aí vale a categoria escolhida). */
function checkSplits(s: AppState, splits: Split[] | null | undefined, total: Cents, kind: "income" | "expense", categoryId: string | null) {
  let n: ReturnType<typeof normalizeSplits>;
  try { n = normalizeSplits(splits, total); } catch (e) { fail((e as Error).message); }
  if (!n) return { splits: null, categoryId };
  for (const p of n.splits ?? []) {
    const c = p.categoryId ? s.categories.find((x) => x.id === p.categoryId) : null;
    if (p.categoryId && (!c || c.kind !== kind)) fail("Uma das categorias da divisão não existe mais.");
  }
  return n;
}
const cardOf = (s: AppState, id: string) => s.cards.find((c) => c.id === id) ?? fail("Cartão não encontrado.");

// ---------------------------------------------------------------- lançamentos em conta

export interface TxInput {
  kind: Extract<TxKind, "income" | "expense" | "transfer">;
  description: string;
  amount: Cents;
  date: ISODate;
  dueDate: ISODate | null;
  status: TxStatus;
  accountId: string | null;
  toAccountId: string | null;
  categoryId: string | null;
  /** Dividir em categorias: partes que somam `amount` (vazio/null = não dividir). */
  splits?: Split[] | null;
  /** Comprovantes (undefined = manter os que já tinha, ao editar). */
  attachments?: AttachmentMeta[];
  paymentMethod: string;
  notes: string;
  tags: string[];
}

export function saveTransaction(s: AppState, input: TxInput, editingId?: string): AppState {
  assertAmount(input.amount);
  if (!input.date) fail("Informe a data.");
  if (!accountExists(s, input.accountId)) fail(input.kind === "transfer" ? "Escolha a conta de origem." : "Escolha a conta.");
  if (input.kind === "transfer") {
    if (!accountExists(s, input.toAccountId)) fail("Escolha a conta de destino.");
    if (input.toAccountId === input.accountId) fail("Origem e destino precisam ser contas diferentes.");
  }
  const description = input.description.trim() || (input.kind === "transfer" ? "Transferência" : input.kind === "income" ? "Receita" : "Despesa");
  const prev = editingId ? s.transactions.find((t) => t.id === editingId) : undefined;
  if (editingId && !prev) fail("Lançamento não encontrado.");
  const cat = input.kind === "transfer" ? { splits: null, categoryId: null } : checkSplits(s, input.splits, input.amount, input.kind, input.categoryId);
  const tx: Transaction = {
    id: prev?.id ?? uid(),
    kind: input.kind,
    description,
    amount: input.amount,
    date: input.date,
    dueDate: input.status === "paid" ? input.dueDate : input.dueDate ?? input.date,
    status: input.status,
    paidAt: input.status === "paid" ? prev?.paidAt ?? input.date : null,
    accountId: input.accountId,
    toAccountId: input.kind === "transfer" ? input.toAccountId : null,
    cardId: null,
    invoice: null,
    categoryId: cat.categoryId,
    splits: cat.splits,
    ...attachmentsOf(input.attachments, prev?.attachments),
    paymentMethod: input.paymentMethod,
    notes: input.notes,
    tags: input.tags,
    installment: null,
    recurrence: prev?.recurrence ?? null, // editar uma ocorrência mantém o vínculo (evita duplicar)
    createdAt: prev?.createdAt ?? now(),
  };
  const transactions = prev ? s.transactions.map((t) => (t.id === prev.id ? tx : t)) : [...s.transactions, tx];
  return { ...s, transactions };
}

export function setPaid(s: AppState, id: string, paid: boolean, date: ISODate): AppState {
  return {
    ...s,
    transactions: s.transactions.map((t) =>
      t.id !== id || t.cardId ? t : { ...t, status: paid ? "paid" : "pending", paidAt: paid ? date : null, dueDate: t.dueDate ?? t.date }),
  };
}

// ---------------------------------------------------------------- compras no cartão

export interface CardPurchaseInput {
  description: string;
  amount: Cents; // valor TOTAL da compra
  date: ISODate;
  installments: number;
  cardId: string;
  categoryId: string | null;
  /** Dividir em categorias: partes que somam o valor TOTAL (cada parcela é dividida na mesma proporção). */
  splits?: Split[] | null;
  /** Comprovantes da compra (vão em todas as parcelas). undefined = manter, ao editar. */
  attachments?: AttachmentMeta[];
  notes: string;
  tags: string[];
  firstInvoice: MonthKey | null; // null = calculado pela data e fechamento
}

/** Cria (ou recria, ao editar) todas as parcelas de uma compra. */
export function saveCardPurchase(s: AppState, input: CardPurchaseInput, editingGroupId?: string): AppState {
  assertAmount(input.amount);
  if (!input.date) fail("Informe a data da compra.");
  const card = cardOf(s, input.cardId);
  if (!Number.isInteger(input.installments) || input.installments < 1 || input.installments > 48) fail("Parcelas: escolha entre 1 e 48.");
  if (input.amount < input.installments) fail("Valor pequeno demais para esse número de parcelas.");

  const groupId = editingGroupId ?? uid();
  const old = editingGroupId ? s.transactions.filter((t) => t.installment?.groupId === editingGroupId || t.id === editingGroupId) : [];
  if (editingGroupId && old.length === 0) fail("Compra não encontrada.");

  let plan = planInstallments(card, input.amount, input.installments, input.date);
  if (input.firstInvoice && input.firstInvoice !== plan[0].invoice) {
    const shift = input.firstInvoice;
    plan = plan.map((p, i) => ({ ...p, invoice: addMonthsToKey(shift, i) }));
  }
  const description = input.description.trim() || "Compra no cartão";
  const cat = checkSplits(s, input.splits, input.amount, "expense", input.categoryId);
  const createdAt = old[0]?.createdAt ?? now();
  const items: Transaction[] = plan.map((p) => ({
    id: uid(),
    kind: "expense",
    description,
    amount: p.amount,
    date: input.date,
    dueDate: null,
    status: "paid",
    paidAt: null,
    accountId: null,
    toAccountId: null,
    cardId: card.id,
    invoice: p.invoice,
    categoryId: cat.categoryId,
    splits: cat.splits ? scaleSplits(cat.splits, p.amount) : null,
    ...attachmentsOf(input.attachments, old[0]?.attachments),
    paymentMethod: "Crédito",
    notes: input.notes,
    tags: input.tags,
    installment: input.installments > 1 ? { groupId, number: p.number, total: p.total, purchaseTotal: input.amount } : null,
    createdAt,
  }));
  if (input.installments === 1 && editingGroupId && old.length === 1) {
    items[0].id = old[0].id;
    items[0].recurrence = old[0].recurrence ?? null; // assinatura no cartão editada continua vinculada
  }

  const oldIds = new Set(old.map((t) => t.id));
  // Ultrapassar o limite não é bloqueado (alguns cartões permitem);
  // a interface mostra o limite disponível negativo em destaque.
  const transactions = [...s.transactions.filter((t) => !oldIds.has(t.id)), ...items];
  return { ...s, transactions };
}

/** Todas as parcelas da mesma compra (ou o próprio item, se for à vista). */
export function purchaseItems(s: AppState, t: Transaction): Transaction[] {
  return t.installment ? s.transactions.filter((x) => x.installment?.groupId === t.installment!.groupId) : [t];
}

/** Divisão em categorias da compra inteira (soma das parcelas), para editar ou duplicar. */
export function purchaseSplits(s: AppState, t: Transaction): Split[] | null {
  if (!isSplit(t)) return null;
  const by = new Map<string, Split>();
  for (const x of purchaseItems(s, t)) {
    for (const p of x.splits ?? [{ categoryId: x.categoryId, amount: x.amount }]) {
      const k = p.categoryId ?? "";
      const cur = by.get(k) ?? { categoryId: p.categoryId, amount: 0 };
      cur.amount += p.amount;
      by.set(k, cur);
    }
  }
  return [...by.values()];
}

/** Cancelar compra: remove todas as parcelas. Libera o limite inteiro. */
export function cancelPurchase(s: AppState, txId: string): AppState {
  const t = s.transactions.find((x) => x.id === txId) ?? fail("Compra não encontrada.");
  if (t.recurrence) return deleteTransaction(s, t.id); // assinatura no cartão: some só esta cobrança
  const ids = new Set(purchaseItems(s, t).map((x) => x.id));
  return { ...s, transactions: s.transactions.filter((x) => !ids.has(x.id)) };
}

/** Estorno: crédito na fatura atual (na data do estorno). Reduz fatura e devolve limite. */
export function refundPurchase(s: AppState, txId: string, amount: Cents, date: ISODate): AppState {
  assertAmount(amount);
  const t = s.transactions.find((x) => x.id === txId) ?? fail("Compra não encontrada.");
  if (!t.cardId) fail("Estorno só se aplica a compras no cartão.");
  const total = t.installment?.purchaseTotal ?? t.amount;
  const already = s.transactions
    .filter((x) => x.kind === "refund" && x.refundOf === (t.installment?.groupId ?? t.id))
    .reduce((a, x) => a + x.amount, 0);
  if (amount + already > total) fail("O estorno não pode ser maior que o valor da compra.");
  const card = cardOf(s, t.cardId);
  const refund: Transaction = {
    ...t,
    id: uid(),
    kind: "refund",
    description: `Estorno: ${t.description}`,
    amount,
    date,
    invoice: invoiceForPurchase(card, date),
    installment: null,
    splits: isSplit(t) ? scaleSplits(t.splits!, amount) : null, // estorno devolve na mesma proporção
    refundOf: t.installment?.groupId ?? t.id,
    notes: "",
    createdAt: now(),
  };
  return { ...s, transactions: [...s.transactions, refund] };
}

/** Antecipar: traz todas as parcelas futuras para a fatura atual. */
export function anticipateInstallments(s: AppState, txId: string, today: ISODate): AppState {
  const t = s.transactions.find((x) => x.id === txId) ?? fail("Compra não encontrada.");
  if (!t.installment || !t.cardId) fail("Só compras parceladas podem ser antecipadas.");
  const card = cardOf(s, t.cardId);
  const cur = currentInvoice(card, today);
  const ids = new Set(purchaseItems(s, t).filter((x) => x.invoice! > cur).map((x) => x.id));
  if (ids.size === 0) fail("Não há parcelas futuras para antecipar.");
  return { ...s, transactions: s.transactions.map((x) => (ids.has(x.id) ? { ...x, invoice: cur, notes: x.notes || "Parcela antecipada" } : x)) };
}

// ---------------------------------------------------------------- fatura

export interface AdjustInvoiceInput {
  cardId: string;
  invoice: MonthKey;
  target: Cents; // valor que a fatura deve ter
  categoryId: string | null; // com categoria, o ajuste conta como gasto; sem, só acerta o valor
  note?: string;
}

/**
 * Ajustar fatura: acerta o total para o valor informado com um lançamento de ajuste (a mais = débito,
 * a menos = crédito). Ajustar de novo substitui o ajuste anterior dessa fatura, em vez de somar.
 */
export function adjustInvoice(s: AppState, input: AdjustInvoiceInput, today: ISODate): AppState {
  const card = cardOf(s, input.cardId);
  if (!Number.isInteger(input.target) || input.target < 0) fail("Informe um valor válido para a fatura.");
  if (input.target > 100_000_000_00) fail("Valor alto demais.");
  if (input.categoryId && !s.categories.some((c) => c.id === input.categoryId)) fail("Categoria não encontrada.");
  const isOld = (t: Transaction) => t.adjustment && t.cardId === card.id && t.invoice === input.invoice;
  const rest = s.transactions.filter((t) => !isOld(t));
  const base = summarizeInvoice(card, input.invoice, rest, today).total;
  const diff = input.target - base;
  if (diff === 0) return { ...s, transactions: rest };
  const d = invoiceDates(card, input.invoice);
  // data dentro do período da fatura: hoje, se cair nele; senão o último dia de compras
  const date = today >= d.openFrom && today <= d.lastPurchaseDay ? today : d.lastPurchaseDay;
  const adj: Transaction = {
    id: uid(), kind: diff > 0 ? "expense" : "refund", description: "Ajuste de fatura", amount: Math.abs(diff), date, dueDate: null,
    status: "paid", paidAt: null, accountId: null, toAccountId: null, cardId: card.id, invoice: input.invoice,
    categoryId: input.categoryId, paymentMethod: "Crédito", notes: (input.note ?? "").slice(0, 500), tags: [], installment: null,
    refundOf: null, recurrence: null, splits: null, adjustment: true, createdAt: now(),
  };
  return { ...s, transactions: [...rest, adj] };
}

export interface InvoicePaymentInput {
  cardId: string;
  invoice: MonthKey;
  amount: Cents;
  accountId: string;
  date: ISODate;
}

/**
 * Pagamento de fatura é um movimento conta -> cartão. Ele:
 *  - reduz o saldo da conta pagadora
 *  - reduz o restante da fatura e libera limite
 *  - NÃO aparece como despesa nos relatórios (as compras já são as despesas)
 */
export function payInvoice(s: AppState, input: InvoicePaymentInput, today: ISODate): AppState {
  assertAmount(input.amount);
  const card = cardOf(s, input.cardId);
  if (!accountExists(s, input.accountId)) fail("Escolha a conta usada para pagar.");
  const inv = summarizeInvoice(card, input.invoice, s.transactions, today);
  if (inv.remaining <= 0) fail("Essa fatura não tem valor em aberto.");
  if (input.amount > inv.remaining) fail(`O pagamento é maior que o restante da fatura.`);
  const pay: Transaction = {
    id: uid(),
    kind: "card_payment",
    description: `Pagamento fatura ${card.nickname || card.name}`,
    amount: input.amount,
    date: input.date,
    dueDate: inv.dueDate,
    status: "paid",
    paidAt: input.date,
    accountId: input.accountId,
    toAccountId: null,
    cardId: card.id,
    invoice: input.invoice,
    categoryId: null,
    paymentMethod: "Pagamento de fatura",
    notes: "",
    tags: [],
    installment: null,
    createdAt: now(),
  };
  return { ...s, transactions: [...s.transactions, pay] };
}

// ---------------------------------------------------------------- genéricos

export function deleteTransaction(s: AppState, id: string): AppState {
  // transferência criada por um aporte/retirada de meta: o registro da meta sai junto
  const goal = s.goals.find((g) => g.entries.some((e) => e.txId === id));
  if (goal) return deleteGoalEntry(s, goal.id, goal.entries.find((e) => e.txId === id)!.id);
  // aplicação/resgate de investimento: o movimento do investimento sai junto
  const inv = (s.investments ?? []).find((i) => i.entries.some((e) => e.txId === id));
  if (inv) return deleteInvestmentEntry(s, inv.id, inv.entries.find((e) => e.txId === id)!.id);
  const t = s.transactions.find((x) => x.id === id);
  // ocorrência de recorrência excluída não deve ser gerada de novo
  const recurrences = t?.recurrence
    ? s.recurrences.map((r) => (r.id === t.recurrence!.id ? { ...r, skipped: [...r.skipped, t.recurrence!.date] } : r))
    : s.recurrences;
  return { ...s, recurrences, transactions: s.transactions.filter((x) => x.id !== id) };
}

export function duplicateTransaction(s: AppState, id: string): AppState {
  const t = s.transactions.find((x) => x.id === id) ?? fail("Lançamento não encontrado.");
  if (t.cardId && (t.kind === "expense")) {
    const total = t.installment?.purchaseTotal ?? t.amount;
    return saveCardPurchase(s, {
      description: t.description, amount: total, date: t.date, installments: t.installment?.total ?? 1,
      cardId: t.cardId, categoryId: t.categoryId, splits: purchaseSplits(s, t), notes: t.notes, tags: t.tags, firstInvoice: null,
    });
  }
  if (t.kind === "card_payment" || t.kind === "refund") fail("Pagamentos de fatura e estornos não podem ser duplicados.");
  if (t.investmentId) fail("Aplicações e resgates são registrados na tela de Investimentos.");
  const copy: Transaction = { ...t, id: uid(), description: `${t.description} (cópia)`, recurrence: null, createdAt: now() };
  return { ...s, transactions: [...s.transactions, copy] };
}

// ---------------------------------------------------------------- contas

export function saveAccount(s: AppState, a: Omit<Account, "id"> & { id?: string }): AppState {
  if (!a.name.trim()) fail("Dê um nome para a conta.");
  if (!Number.isInteger(a.initialBalance)) fail("Saldo inicial inválido.");
  const acc: Account = { ...a, name: a.name.trim(), id: a.id ?? uid() };
  const exists = s.accounts.some((x) => x.id === acc.id);
  return { ...s, accounts: exists ? s.accounts.map((x) => (x.id === acc.id ? acc : x)) : [...s.accounts, acc] };
}

export function deleteAccount(s: AppState, id: string): AppState {
  const used = s.transactions.some((t) => t.accountId === id || t.toAccountId === id);
  if (used) fail("Essa conta tem movimentações. Arquive-a em vez de excluir, para não quebrar o histórico.");
  if (s.cards.some((c) => c.paymentAccountId === id)) fail("Um cartão usa essa conta para pagar a fatura. Troque a conta do cartão primeiro.");
  return { ...s, accounts: s.accounts.filter((a) => a.id !== id) };
}

// ---------------------------------------------------------------- cartões

export function saveCard(s: AppState, c: Omit<Card, "id"> & { id?: string }): AppState {
  if (!c.name.trim()) fail("Dê um nome para o cartão.");
  if (!Number.isInteger(c.limit) || c.limit < 0) fail("Limite inválido.");
  for (const [d, label] of [[c.closingDay, "fechamento"], [c.dueDay, "vencimento"]] as const)
    if (!Number.isInteger(d) || d < 1 || d > 31) fail(`Dia de ${label} deve estar entre 1 e 31.`);
  if (c.closingDay === c.dueDay) fail("Fechamento e vencimento não podem ser no mesmo dia.");
  const card: Card = { ...c, name: c.name.trim(), id: c.id ?? uid() };
  const prev = s.cards.find((x) => x.id === card.id);
  // Se o ciclo mudar, compras já registradas continuam nas faturas onde estão;
  // só as novas usam o ciclo novo.
  return { ...s, cards: prev ? s.cards.map((x) => (x.id === card.id ? card : x)) : [...s.cards, card] };
}

export function deleteCard(s: AppState, id: string): AppState {
  if (s.transactions.some((t) => t.cardId === id)) fail("Esse cartão tem compras registradas. Arquive-o em vez de excluir.");
  return { ...s, cards: s.cards.filter((c) => c.id !== id) };
}

// ---------------------------------------------------------------- categorias

export function saveCategory(s: AppState, c: Omit<Category, "id" | "order"> & { id?: string; order?: number }): AppState {
  if (!c.name.trim()) fail("Dê um nome para a categoria.");
  if (c.parentId) {
    const parent = s.categories.find((x) => x.id === c.parentId);
    if (!parent) fail("Categoria-mãe não encontrada.");
    if (parent!.parentId) fail("Subcategorias têm só um nível.");
    if (parent!.kind !== c.kind) fail("A subcategoria precisa ser do mesmo tipo da categoria-mãe.");
    if (c.id && c.id === c.parentId) fail("Uma categoria não pode ser mãe dela mesma.");
  }
  const siblings = s.categories.filter((x) => x.parentId === c.parentId && x.kind === c.kind);
  const cat: Category = { ...c, name: c.name.trim(), id: c.id ?? uid(), order: c.order ?? siblings.length };
  const exists = s.categories.some((x) => x.id === cat.id);
  let categories = exists ? s.categories.map((x) => (x.id === cat.id ? cat : x)) : [...s.categories, cat];
  // se mudou o tipo de uma categoria-mãe, as filhas acompanham
  categories = categories.map((x) => (x.parentId === cat.id ? { ...x, kind: cat.kind } : x));
  return { ...s, categories };
}

export function moveCategory(s: AppState, id: string, dir: -1 | 1): AppState {
  const c = s.categories.find((x) => x.id === id);
  if (!c) return s;
  const sib = s.categories.filter((x) => x.parentId === c.parentId && x.kind === c.kind).sort((a, b) => a.order - b.order);
  const i = sib.findIndex((x) => x.id === id);
  const j = i + dir;
  if (j < 0 || j >= sib.length) return s;
  [sib[i], sib[j]] = [sib[j], sib[i]];
  const order = new Map(sib.map((x, k) => [x.id, k]));
  return { ...s, categories: s.categories.map((x) => (order.has(x.id) ? { ...x, order: order.get(x.id)! } : x)) };
}

/** Exclui categoria (e subcategorias). Lançamentos que a usam vão para `reassignTo` (ou ficam sem categoria). */
export function deleteCategory(s: AppState, id: string, reassignTo: string | null): AppState {
  const ids = new Set([id, ...s.categories.filter((c) => c.parentId === id).map((c) => c.id)]);
  if (reassignTo && ids.has(reassignTo)) fail("Escolha outra categoria para receber os lançamentos.");
  return {
    ...s,
    categories: s.categories.filter((c) => !ids.has(c.id)),
    budgets: s.budgets.filter((b) => !ids.has(b.categoryId)),
    transactions: s.transactions.map((t) => reassignCategory(t, ids, reassignTo)),
    recurrences: s.recurrences.map((r) => reassignCategory(r, ids, reassignTo)),
  };
}

/** Troca as categorias excluídas por `to` (inclusive dentro da divisão, juntando partes que caírem juntas). */
function reassignCategory<T extends { amount: Cents; categoryId: string | null; splits?: Split[] | null }>(t: T, ids: Set<string>, to: string | null): T {
  const hit = (c: string | null) => !!c && ids.has(c);
  if (isSplit(t) && t.splits!.some((p) => hit(p.categoryId))) {
    const moved = t.splits!.map((p) => (hit(p.categoryId) ? { ...p, categoryId: to } : p));
    const n = normalizeSplits(moved, t.amount)!;
    return { ...t, splits: n.splits, categoryId: n.categoryId };
  }
  return hit(t.categoryId) ? { ...t, categoryId: to } : t;
}

export const countCategoryUse = (s: AppState, id: string) => {
  const ids = new Set([id, ...s.categories.filter((c) => c.parentId === id).map((c) => c.id)]);
  return s.transactions.filter((t) => txCategoryIds(t).some((c) => c && ids.has(c))).length;
};

// ---------------------------------------------------------------- recorrências

export type RecurrenceInput = Omit<Recurrence, "id" | "skipped" | "createdAt" | "since"> & {
  id?: string;
  /** Cobranças anteriores a hoje: registrar como pagas (true) ou ignorar (false). */
  backfillPaid?: boolean;
  /** Ao criar pelo formulário de lançamento: gerar a partir da própria data inicial. */
  includeStart?: boolean;
};

/** Remove ocorrências ainda não realizadas a partir de `from` (para regenerar com os dados novos). */
function dropFuture(s: AppState, recId: string, from: ISODate): AppState {
  return {
    ...s,
    transactions: s.transactions.filter((t) => !(t.recurrence?.id === recId && t.recurrence.date >= from && (t.cardId ? true : t.status !== "paid"))),
  };
}

export function saveRecurrence(s: AppState, input: RecurrenceInput, today: ISODate): AppState {
  if (!input.name.trim()) fail("Dê um nome para a recorrência.");
  assertAmount(input.amount);
  if (!input.startDate) fail("Informe a data da primeira cobrança.");
  if (input.endDate && input.endDate < input.startDate) fail("A data final precisa ser depois da primeira cobrança.");
  if (input.cardId) {
    if (input.kind !== "expense") fail("Só despesas podem ser cobradas no cartão.");
    cardOf(s, input.cardId);
  } else if (!accountExists(s, input.accountId)) fail("Escolha a conta.");
  if (input.frequency === "custom") {
    const e = input.custom?.every ?? 0;
    if (!Number.isInteger(e) || e < 1 || e > 365) fail("Intervalo personalizado inválido.");
  }

  const prev = input.id ? s.recurrences.find((r) => r.id === input.id) : undefined;
  if (input.id && !prev) fail("Recorrência não encontrada.");
  const since = prev
    ? prev.since
    : input.backfillPaid || input.includeStart
      ? input.startDate
      : input.startDate >= today ? input.startDate : today;
  const { backfillPaid, includeStart, ...rest } = input;
  void includeStart;
  const cat = checkSplits(s, input.splits, input.amount, input.kind, input.categoryId);
  const rec: Recurrence = {
    ...rest,
    categoryId: cat.categoryId,
    splits: cat.splits,
    name: input.name.trim(),
    id: prev?.id ?? uid(),
    custom: input.frequency === "custom" ? input.custom : null,
    accountId: input.cardId ? null : input.accountId,
    since,
    skipped: prev?.skipped ?? [],
    createdAt: prev?.createdAt ?? now(),
  };

  let next: AppState = { ...s, recurrences: prev ? s.recurrences.map((r) => (r.id === rec.id ? rec : r)) : [...s.recurrences, rec] };
  // Editar muda só o que ainda não aconteceu: ocorrências futuras não pagas são refeitas
  if (prev) next = dropFuture(next, rec.id, today);
  next = syncRecurrences(next, today, uid);
  if (backfillPaid) {
    next = {
      ...next,
      transactions: next.transactions.map((t) =>
        t.recurrence?.id === rec.id && !t.cardId && t.status !== "paid" && t.recurrence.date < today ? { ...t, status: "paid", paidAt: t.recurrence.date } : t),
    };
  }
  return next;
}

export function setRecurrenceActive(s: AppState, id: string, active: boolean, today: ISODate): AppState {
  const r = s.recurrences.find((x) => x.id === id) ?? fail("Recorrência não encontrada.");
  // Pausar remove cobranças futuras ainda não pagas. Reativar não gera as do período pausado.
  let next: AppState = { ...s, recurrences: s.recurrences.map((x) => (x.id === id ? { ...x, active, since: active && !r.active ? (today > x.since ? today : x.since) : x.since } : x)) };
  if (!active) next = dropFuture(next, id, today); // cobranças de hoje em diante, não pagas, saem
  return next;
}

/** Exclui a regra. Lançamentos já pagos continuam no histórico; os pendentes de hoje em diante saem. */
export function deleteRecurrence(s: AppState, id: string, today: ISODate): AppState {
  const next = dropFuture(s, id, today);
  return { ...next, recurrences: next.recurrences.filter((r) => r.id !== id) };
}

/** "Paguei" numa ocorrência que ainda era virtual (mês seguinte): cria e já marca como paga. */
export function payOccurrence(s: AppState, recId: string, date: ISODate, today: ISODate): AppState {
  const r = s.recurrences.find((x) => x.id === recId) ?? fail("Recorrência não encontrada.");
  const existing = s.transactions.find((t) => t.recurrence?.id === recId && t.recurrence.date === date);
  if (existing) return setPaid(s, existing.id, true, today);
  const t = occurrenceTx(s, r, date, uid(), now()) ?? fail("A conta ou cartão desta recorrência não existe mais.");
  const paid = t.cardId ? t : { ...t, status: "paid" as const, paidAt: today };
  return { ...s, transactions: [...s.transactions, paid] };
}

// ---------------------------------------------------------------- orçamentos

/** Define (ou remove, com amount = null) o limite de uma categoria num mês. `repeatMonths` aplica também aos meses seguintes que ainda não têm limite para ela. */
export function setBudget(s: AppState, month: MonthKey, categoryId: string, amount: Cents | null, repeatMonths = 0): AppState {
  const cat = s.categories.find((c) => c.id === categoryId);
  if (!cat) fail("Categoria não encontrada.");
  if (cat!.kind !== "expense") fail("Orçamento é só para categorias de despesa.");
  if (cat!.parentId) fail("Use a categoria principal — os gastos das subcategorias já entram nela.");
  if (amount !== null) assertAmount(amount);
  let budgets = s.budgets.filter((b) => !(b.month === month && b.categoryId === categoryId));
  if (amount !== null) {
    budgets.push({ id: uid(), month, categoryId, amount });
    for (let i = 1; i <= repeatMonths; i++) {
      const mk = addMonthsToKey(month, i);
      if (!budgets.some((b) => b.month === mk && b.categoryId === categoryId)) budgets.push({ id: uid(), month: mk, categoryId, amount });
    }
  }
  return { ...s, budgets };
}

/** Copia os limites de um mês para outro. Não sobrescreve o que já existe no destino. */
export function copyBudgets(s: AppState, from: MonthKey, to: MonthKey): AppState {
  const src = s.budgets.filter((b) => b.month === from);
  if (!src.length) fail("O mês de origem não tem orçamentos.");
  const have = new Set(s.budgets.filter((b) => b.month === to).map((b) => b.categoryId));
  const add: Budget[] = src.filter((b) => !have.has(b.categoryId)).map((b) => ({ ...b, id: uid(), month: to }));
  if (!add.length) fail("Esse mês já tem todos esses orçamentos.");
  return { ...s, budgets: [...s.budgets, ...add] };
}

export interface PlanInput {
  month: MonthKey;
  income: Cents;
  save: Cents;
  /** Limite por categoria-mãe; null remove o orçamento daquela categoria no mês. */
  budgets: { categoryId: string; amount: Cents | null }[];
}

/** Salva o plano do mês (renda e quanto guardar) e os limites escolhidos, numa ação só (um "desfazer"). */
export function savePlan(s: AppState, input: PlanInput): AppState {
  if (!/^\d{4}-\d{2}$/.test(input.month)) fail("Mês inválido.");
  for (const v of [input.income, input.save]) if (!Number.isInteger(v) || v < 0) fail("Valores do plano inválidos.");
  let next = s;
  for (const b of input.budgets) next = setBudget(next, input.month, b.categoryId, b.amount && b.amount > 0 ? b.amount : null);
  const plans = (next.plans ?? []).filter((p) => p.month !== input.month);
  return { ...next, plans: [...plans, { month: input.month, income: input.income, save: input.save }] };
}

// ---------------------------------------------------------------- metas

export type GoalInput = Omit<Goal, "id" | "entries" | "createdAt" | "archived"> & { id?: string; archived?: boolean };

export function saveGoal(s: AppState, input: GoalInput, today: ISODate): AppState {
  if (!input.name.trim()) fail("Dê um nome para a meta.");
  assertAmount(input.target);
  if (!Number.isInteger(input.initial) || input.initial < 0) fail("Valor inicial inválido.");
  if (input.accountId && !accountExists(s, input.accountId)) fail("Conta não encontrada.");
  const prev = input.id ? s.goals.find((g) => g.id === input.id) : undefined;
  if (input.id && !prev) fail("Meta não encontrada.");
  const goal: Goal = {
    ...input,
    name: input.name.trim(),
    id: prev?.id ?? uid(),
    entries: prev?.entries ?? [],
    archived: input.archived ?? prev?.archived ?? false,
    createdAt: prev?.createdAt ?? today,
  };
  if (goalSaved(goal) < 0) fail("Com esse valor inicial, o guardado ficaria negativo por causa das retiradas já feitas.");
  return { ...s, goals: prev ? s.goals.map((g) => (g.id === goal.id ? goal : g)) : [...s.goals, goal] };
}

export interface GoalEntryInput {
  kind: GoalEntry["kind"];
  amount: Cents;
  date: ISODate;
  note: string;
  /** Aporte: conta de onde o dinheiro sai. Retirada: conta para onde volta. null = só registrar, sem mover dinheiro. */
  otherAccountId: string | null;
}

/**
 * Aporte/retirada. Se a meta tem conta e foi escolhida outra conta, cria uma transferência real
 * (aporte: outra → meta; retirada: meta → outra). Se não, é só um registro de quanto está separado.
 */
export function addGoalEntry(s: AppState, goalId: string, input: GoalEntryInput): AppState {
  const g = s.goals.find((x) => x.id === goalId) ?? fail("Meta não encontrada.");
  assertAmount(input.amount);
  if (!input.date) fail("Informe a data.");
  if (input.kind === "withdraw" && input.amount > goalSaved(g)) fail(`A retirada é maior que o guardado na meta (${(goalSaved(g) / 100).toFixed(2).replace(".", ",")}).`);
  let next = s;
  let txId: string | null = null;
  if (input.otherAccountId && g.accountId && input.otherAccountId !== g.accountId) {
    if (!accountExists(s, input.otherAccountId)) fail("Conta não encontrada.");
    const before = new Set(s.transactions.map((t) => t.id));
    next = saveTransaction(s, {
      kind: "transfer",
      description: input.kind === "deposit" ? `Aporte: ${g.name}` : `Retirada: ${g.name}`,
      amount: input.amount, date: input.date, dueDate: null, status: "paid",
      accountId: input.kind === "deposit" ? input.otherAccountId : g.accountId,
      toAccountId: input.kind === "deposit" ? g.accountId : input.otherAccountId,
      categoryId: null, paymentMethod: "Transferência", notes: input.note, tags: ["meta"],
    });
    txId = next.transactions.find((t) => !before.has(t.id))!.id;
  }
  const entry: GoalEntry = { id: uid(), kind: input.kind, amount: input.amount, date: input.date, note: input.note.trim(), txId };
  return { ...next, goals: next.goals.map((x) => (x.id === goalId ? { ...x, entries: [...x.entries, entry] } : x)) };
}

/** Remove um aporte/retirada. A transferência criada junto também sai (para os saldos voltarem). */
export function deleteGoalEntry(s: AppState, goalId: string, entryId: string): AppState {
  const g = s.goals.find((x) => x.id === goalId) ?? fail("Meta não encontrada.");
  const e = g.entries.find((x) => x.id === entryId) ?? fail("Registro não encontrado.");
  const entries = g.entries.filter((x) => x.id !== entryId);
  if (goalSaved({ ...g, entries }) < 0) fail("Sem esse aporte, o guardado ficaria negativo. Exclua antes a retirada.");
  return {
    ...s,
    goals: s.goals.map((x) => (x.id === goalId ? { ...x, entries } : x)),
    transactions: e.txId ? s.transactions.filter((t) => t.id !== e.txId) : s.transactions,
  };
}

/** Exclui a meta. Transferências já feitas continuam (o dinheiro realmente se moveu). */
export function deleteGoal(s: AppState, goalId: string): AppState {
  return { ...s, goals: s.goals.filter((g) => g.id !== goalId) };
}

// ---------------------------------------------------------------- investimentos

export type InvestmentInput = Omit<Investment, "id" | "entries" | "createdAt" | "archived"> & {
  id?: string;
  archived?: boolean;
  /** Só ao criar: quanto já está aplicado (só registro, nenhum saldo muda) e desde quando. */
  startAmount?: Cents | null;
  startDate?: ISODate | null;
  /** Só ao criar: quanto vale hoje (se for diferente do aplicado). */
  currentValue?: Cents | null;
};

const investmentOf = (s: AppState, id: string) => (s.investments ?? []).find((i) => i.id === id) ?? fail("Investimento não encontrado.");

export function saveInvestment(s: AppState, input: InvestmentInput, today: ISODate): AppState {
  if (!input.name.trim()) fail("Dê um nome para o investimento.");
  if (!(input.kind in INVESTMENT_KIND)) fail("Escolha o tipo do investimento.");
  const prev = input.id ? investmentOf(s, input.id) : undefined;
  const entries: InvestmentEntry[] = prev?.entries ?? [];
  if (!prev) {
    const start = input.startAmount ?? 0;
    if (!Number.isInteger(start) || start < 0) fail("Valor aplicado inválido.");
    const startDate = input.startDate || today;
    if (startDate > today) fail("A data da aplicação não pode ser no futuro.");
    if (start > 0) entries.push({ id: uid(), kind: "deposit", amount: start, date: startDate, note: "Valor inicial", txId: null });
    const cur = input.currentValue;
    if (cur != null) {
      if (!Number.isInteger(cur) || cur < 0) fail("Valor atual inválido.");
      if (cur !== start) entries.push({ id: uid(), kind: "value", amount: cur, date: today, note: "", txId: null });
    }
  }
  const { startAmount, startDate, currentValue, ...rest } = input;
  void startAmount; void startDate; void currentValue;
  const inv: Investment = {
    ...rest,
    name: input.name.trim(),
    institution: input.institution.trim(),
    notes: input.notes.trim(),
    id: prev?.id ?? uid(),
    entries,
    archived: input.archived ?? prev?.archived ?? false,
    createdAt: prev?.createdAt ?? today,
  };
  const list = s.investments ?? [];
  return { ...s, investments: prev ? list.map((i) => (i.id === inv.id ? inv : i)) : [...list, inv] };
}

export interface InvestmentEntryInput {
  kind: InvestmentEntry["kind"];
  amount: Cents;
  date: ISODate;
  note: string;
  /** Aplicação: conta de onde sai o dinheiro. Resgate: conta para onde volta. null = só registrar. */
  accountId: string | null;
}

/** Aplicação, resgate ou "hoje vale X". Com conta escolhida, o dinheiro sai/entra de verdade (transferência). */
export function addInvestmentEntry(s: AppState, invId: string, input: InvestmentEntryInput): AppState {
  const inv = investmentOf(s, invId);
  if (!input.date) fail("Informe a data.");
  if (input.kind === "value") {
    if (!Number.isInteger(input.amount) || input.amount < 0) fail("Informe quanto o investimento vale.");
  } else assertAmount(input.amount);
  if (input.kind === "withdraw") {
    const available = investmentValueAt(inv, input.date);
    if (input.amount > available) fail(`O resgate é maior que o valor do investimento nessa data (${(available / 100).toFixed(2).replace(".", ",")}). Se ele rendeu, atualize o valor antes.`);
  }
  let txId: string | null = null;
  let transactions = s.transactions;
  if (input.kind !== "value" && input.accountId) {
    if (!accountExists(s, input.accountId)) fail("Conta não encontrada.");
    const deposit = input.kind === "deposit";
    const tx: Transaction = {
      id: uid(), kind: "transfer",
      description: `${deposit ? "Aplicação" : "Resgate"}: ${inv.name}`,
      amount: input.amount, date: input.date, dueDate: null, status: "paid", paidAt: input.date,
      accountId: deposit ? input.accountId : null, toAccountId: deposit ? null : input.accountId,
      cardId: null, invoice: null, categoryId: null, paymentMethod: "Transferência", notes: input.note.trim(), tags: ["investimento"],
      installment: null, investmentId: inv.id, createdAt: now(),
    };
    txId = tx.id;
    transactions = [...transactions, tx];
  }
  const entry: InvestmentEntry = { id: uid(), kind: input.kind, amount: input.amount, date: input.date, note: input.note.trim(), txId };
  return { ...s, transactions, investments: s.investments.map((i) => (i.id === invId ? { ...i, entries: [...i.entries, entry] } : i)) };
}

/** Remove um movimento. A transferência criada junto também sai (os saldos das contas voltam). */
export function deleteInvestmentEntry(s: AppState, invId: string, entryId: string): AppState {
  const inv = investmentOf(s, invId);
  const e = inv.entries.find((x) => x.id === entryId) ?? fail("Registro não encontrado.");
  return {
    ...s,
    investments: s.investments.map((i) => (i.id === invId ? { ...i, entries: i.entries.filter((x) => x.id !== entryId) } : i)),
    transactions: e.txId ? s.transactions.filter((t) => t.id !== e.txId) : s.transactions,
  };
}

/** Exclui o investimento. Transferências que já aconteceram continuam nos lançamentos. */
export function deleteInvestment(s: AppState, invId: string): AppState {
  investmentOf(s, invId);
  return { ...s, investments: s.investments.filter((i) => i.id !== invId) };
}

// ---------------------------------------------------------------- dívidas

export type DebtInput = Omit<Debt, "id" | "adjustments" | "recurrenceId" | "createdAt" | "archived"> & { id?: string; archived?: boolean };

const debtOf = (s: AppState, id: string) => s.debts.find((d) => d.id === id) ?? fail("Dívida não encontrada.");

/** Categoria "Dívidas" (criada na hora para quem começou antes de ela existir). */
function ensureDebtCategory(s: AppState): [AppState, string] {
  const found = s.categories.find((c) => c.kind === "expense" && !c.parentId && c.name.toLowerCase() === "dívidas");
  if (found) return [s, found.id];
  const id = uid();
  const order = s.categories.filter((c) => c.kind === "expense" && !c.parentId).length;
  return [{ ...s, categories: [...s.categories, { id, name: "Dívidas", kind: "expense", color: "#b4532f", icon: "landmark", parentId: null, order }] }, id];
}

/**
 * Cria/edita uma dívida. Com parcela + dia de vencimento + conta, a parcela vira uma recorrência
 * mensal (aparece no calendário, no fluxo de caixa e nos lançamentos a pagar). Pagar essa parcela
 * abate o saldo. Tirar a parcela remove a recorrência (os pagamentos já feitos continuam).
 */
export function saveDebt(s: AppState, input: DebtInput, today: ISODate): AppState {
  if (!input.name.trim()) fail("Dê um nome para a dívida.");
  if (!Number.isInteger(input.balance) || input.balance < 0) fail("Saldo devedor inválido.");
  const prev = input.id ? s.debts.find((d) => d.id === input.id) : undefined;
  if (input.id && !prev) fail("Dívida não encontrada.");
  if (!prev && input.balance <= 0) fail("Informe quanto você ainda deve.");
  if (!input.balanceDate) fail("Informe a data do saldo.");
  if (input.originalAmount != null) assertAmount(input.originalAmount);
  if (input.monthlyRate != null && !(input.monthlyRate >= 0 && input.monthlyRate <= 100)) fail("Juros ao mês inválidos (use um número entre 0 e 100).");
  if (input.installment != null) assertAmount(input.installment);
  if (input.dueDay != null && !(Number.isInteger(input.dueDay) && input.dueDay >= 1 && input.dueDay <= 31)) fail("Dia de vencimento inválido.");
  if (input.installmentsLeft != null && !(Number.isInteger(input.installmentsLeft) && input.installmentsLeft >= 1 && input.installmentsLeft <= 600)) fail("Número de parcelas inválido.");
  if (input.accountId && !accountExists(s, input.accountId)) fail("Conta não encontrada.");
  const wantsRec = input.installment != null && input.dueDay != null;
  if (wantsRec && !input.accountId) fail("Escolha a conta de onde sai a parcela.");

  let next = s;
  let categoryId = input.categoryId;
  if (!categoryId || !s.categories.some((c) => c.id === categoryId)) [next, categoryId] = ensureDebtCategory(next);

  const id = prev?.id ?? uid();
  const prevRec = prev?.recurrenceId ? next.recurrences.find((r) => r.id === prev.recurrenceId) : undefined;
  let recurrenceId: string | null = null;
  if (wantsRec) {
    const startDate = nextDueDate(input.dueDay!, addDays(input.balanceDate, 1));
    const before = new Set(next.recurrences.map((r) => r.id));
    next = saveRecurrence(next, {
      id: prevRec?.id,
      name: `Parcela: ${input.name.trim()}`,
      kind: "expense",
      amount: input.installment!,
      frequency: "monthly",
      custom: null,
      startDate,
      endDate: input.installmentsLeft ? addMonths(startDate, input.installmentsLeft - 1) : null,
      categoryId,
      accountId: input.accountId,
      cardId: null,
      isSubscription: false,
      active: prevRec?.active ?? true,
      paymentMethod: prevRec?.paymentMethod ?? "Boleto",
      notes: "",
      tags: ["dívida"],
    }, today);
    recurrenceId = prevRec?.id ?? next.recurrences.find((r) => !before.has(r.id))!.id;
  } else if (prevRec) {
    next = deleteRecurrence(next, prevRec.id, today);
  }

  const debt: Debt = {
    ...input,
    id,
    name: input.name.trim(),
    creditor: input.creditor.trim(),
    categoryId,
    recurrenceId,
    adjustments: prev?.adjustments ?? [],
    notes: input.notes.trim(),
    archived: input.archived ?? prev?.archived ?? false,
    createdAt: prev?.createdAt ?? today,
  };
  return { ...next, debts: prev ? next.debts.map((d) => (d.id === id ? debt : d)) : [...next.debts, debt] };
}

export interface DebtPaymentInput {
  amount: Cents;
  date: ISODate;
  accountId: string;
  note: string;
}

/** Pagamento avulso ou amortização: vira uma despesa paga na conta e abate o saldo. Se quitar, encerra as parcelas futuras. */
export function registerDebtPayment(s: AppState, debtId: string, input: DebtPaymentInput, today: ISODate): AppState {
  const d = debtOf(s, debtId);
  assertAmount(input.amount);
  if (!input.date) fail("Informe a data do pagamento.");
  if (!accountExists(s, input.accountId)) fail("Escolha a conta de onde saiu o dinheiro.");
  const st = debtStatus(s, d, input.date);
  if (input.amount > st.balance)
    fail(`O pagamento é maior que o saldo devedor estimado (R$ ${(st.balance / 100).toFixed(2).replace(".", ",")}). Se o credor informou outro valor, ajuste o saldo antes.`);
  const before = new Set(s.transactions.map((t) => t.id));
  let next = saveTransaction(s, {
    kind: "expense",
    description: `Pagamento: ${d.name}`,
    amount: input.amount,
    date: input.date,
    dueDate: null,
    status: "paid",
    accountId: input.accountId,
    toAccountId: null,
    categoryId: d.categoryId,
    paymentMethod: "Pix",
    notes: input.note.trim(),
    tags: ["dívida"],
  });
  next = { ...next, transactions: next.transactions.map((t) => (before.has(t.id) ? t : { ...t, debtId })) };
  if (debtStatus(next, d, today > input.date ? today : input.date).done) next = endDebtInstallments(next, debtId, today);
  return next;
}

/** "O credor diz que o saldo é X em tal data": passa a valer a partir dessa data. */
export function adjustDebtBalance(s: AppState, debtId: string, input: { date: ISODate; balance: Cents; note: string }): AppState {
  debtOf(s, debtId);
  if (!input.date) fail("Informe a data do saldo.");
  if (!Number.isInteger(input.balance) || input.balance < 0) fail("Saldo inválido.");
  return {
    ...s,
    debts: s.debts.map((d) =>
      d.id === debtId
        ? { ...d, adjustments: [...d.adjustments.filter((a) => a.date !== input.date), { id: uid(), date: input.date, balance: input.balance, note: input.note.trim() }] }
        : d),
  };
}

export function deleteDebtAdjustment(s: AppState, debtId: string, adjId: string): AppState {
  debtOf(s, debtId);
  return { ...s, debts: s.debts.map((d) => (d.id === debtId ? { ...d, adjustments: d.adjustments.filter((a) => a.id !== adjId) } : d)) };
}

/** Para de gerar parcelas (dívida quitada ou renegociada). As já pagas continuam no histórico. */
export function endDebtInstallments(s: AppState, debtId: string, today: ISODate): AppState {
  const d = debtOf(s, debtId);
  const r = d.recurrenceId ? s.recurrences.find((x) => x.id === d.recurrenceId) : undefined;
  return r && r.active ? setRecurrenceActive(s, r.id, false, today) : s;
}

export function setDebtArchived(s: AppState, debtId: string, archived: boolean, today: ISODate): AppState {
  let next = archived ? endDebtInstallments(s, debtId, today) : s;
  next = { ...next, debts: next.debts.map((d) => (d.id === debtId ? { ...d, archived } : d)) };
  return next;
}

/** Exclui a dívida e as parcelas futuras não pagas. Pagamentos já feitos continuam como despesas (o dinheiro saiu). */
export function deleteDebt(s: AppState, debtId: string, today: ISODate): AppState {
  const d = debtOf(s, debtId);
  let next = d.recurrenceId && s.recurrences.some((r) => r.id === d.recurrenceId) ? deleteRecurrence(s, d.recurrenceId, today) : s;
  next = {
    ...next,
    transactions: next.transactions.map((t) => (t.debtId === debtId ? { ...t, debtId: null } : t)),
    debts: next.debts.filter((x) => x.id !== debtId),
  };
  return next;
}

// ---------------------------------------------------------------- regras automáticas

export type RuleInput = Omit<Rule, "id" | "terms"> & { id?: string; terms: string[] | string };

export function saveRule(s: AppState, input: RuleInput): AppState {
  const terms = typeof input.terms === "string" ? parseTerms(input.terms) : [...new Set(input.terms.map(normRuleText).filter(Boolean))];
  if (!terms.length) fail("Diga qual palavra a descrição precisa ter (ex.: uber).");
  if (input.min != null && input.max != null && input.min > input.max) fail("O valor mínimo está maior que o máximo.");
  const cat = input.categoryId ? s.categories.find((c) => c.id === input.categoryId) : undefined;
  if (input.categoryId && !cat) fail("Categoria não encontrada.");
  if (input.transferTo && !accountExists(s, input.transferTo)) fail("Escolha a conta da transferência.");
  if (!input.ignore && !input.categoryId && !input.rename?.trim() && !input.tags.length && !input.transferTo) fail("Escolha o que a regra faz (categoria, nome, tags, transferência ou ignorar).");
  const list = s.rules ?? [];
  const prev = input.id ? list.find((r) => r.id === input.id) : undefined;
  if (input.id && !prev) fail("Regra não encontrada.");
  const rule: Rule = {
    ...input, id: prev?.id ?? uid(), terms,
    name: input.name.trim() || terms.join(", "),
    rename: input.rename?.trim() || null,
    tags: [...new Set(input.tags.map((t) => t.trim().replace(/^#/, "")).filter(Boolean))],
    // direção coerente com a categoria: categoria de despesa só em saídas, de receita só em entradas
    direction: cat && input.direction === "any" ? (cat.kind === "expense" ? "out" : "in") : input.direction,
  };
  return { ...s, rules: prev ? list.map((r) => (r.id === rule.id ? rule : r)) : [...list, rule] };
}

export function deleteRule(s: AppState, id: string): AppState {
  return { ...s, rules: (s.rules ?? []).filter((r) => r.id !== id) };
}

/** Sobe/desce na lista (a primeira que combina vence). */
export function moveRule(s: AppState, id: string, dir: -1 | 1): AppState {
  const list = [...(s.rules ?? [])];
  const i = list.findIndex((r) => r.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return s;
  [list[i], list[j]] = [list[j], list[i]];
  return { ...s, rules: list };
}

const txSource = (t: Transaction) => (t.cardId ? `card:${t.cardId}` : t.accountId ? `acc:${t.accountId}` : null);
const txSigned = (t: Transaction) => (t.kind === "income" || t.kind === "refund" ? t.amount : -t.amount);

/** Lançamentos que já existem e que esta regra mudaria (para mostrar antes de aplicar). */
export function ruleTargets(s: AppState, rule: Rule): Transaction[] {
  return s.transactions.filter((t) => {
    if (t.kind !== "income" && t.kind !== "expense" && t.kind !== "refund") return false;
    if (t.investmentId || t.recurrence) return false;
    if (!ruleMatches({ ...rule, active: true }, { description: t.description, amount: txSigned(t), source: txSource(t) })) return false;
    return !!changedByRule(s, rule, t);
  });
}

function changedByRule(s: AppState, rule: Rule, t: Transaction): Transaction | null {
  let n: Transaction = t;
  const canTransfer = rule.transferTo && !t.cardId && t.accountId && t.accountId !== rule.transferTo && (t.kind === "income" || t.kind === "expense") && !t.installment && !t.debtId;
  if (canTransfer) {
    const out = t.kind === "expense";
    n = { ...n, kind: "transfer", accountId: out ? t.accountId : rule.transferTo, toAccountId: out ? rule.transferTo : t.accountId, categoryId: null, splits: null };
  } else if (rule.categoryId && !isSplit(t)) {
    const cat = s.categories.find((c) => c.id === rule.categoryId);
    const kindOk = cat && (cat.kind === "income" ? t.kind === "income" : t.kind !== "income");
    if (kindOk && t.categoryId !== rule.categoryId) n = { ...n, categoryId: rule.categoryId };
  }
  if (rule.rename && t.description !== rule.rename) n = { ...n, description: rule.rename };
  const tags = [...new Set([...t.tags, ...rule.tags])];
  if (tags.length !== t.tags.length) n = { ...n, tags };
  return n === t ? null : n;
}

/** Aplica a regra nos lançamentos que já existem (categoria, nome, tags e, se for o caso, vira transferência). */
export function applyRuleToExisting(s: AppState, ruleId: string): { state: AppState; changed: number } {
  const rule = (s.rules ?? []).find((r) => r.id === ruleId) ?? fail("Regra não encontrada.");
  const ids = new Set(ruleTargets(s, rule).map((t) => t.id));
  let changed = 0;
  const transactions = s.transactions.map((t) => {
    if (!ids.has(t.id)) return t;
    const n = changedByRule(s, rule, t);
    if (n) changed++;
    return n ?? t;
  });
  return { state: { ...s, transactions }, changed };
}

// ---------------------------------------------------------------- zerar movimentações

export type BalanceChoice = "initial" | "current" | "zero";

/**
 * "Começar do 0" sem perder os cadastros: apaga TODOS os lançamentos e mantém contas, cartões,
 * categorias, orçamentos, recorrências, metas, dívidas e investimentos.
 * - Saldo das contas: volta ao saldo inicial do cadastro, fica o de hoje ou vai a zero.
 * - Dívidas: os pagamentos eram lançamentos; um ajuste com o saldo de hoje evita que a dívida "cresça".
 * - Recorrências: recomeçam de hoje (as cobranças antigas não voltam).
 * - Metas e investimentos: guardado/valor continuam; só perdem o vínculo com as transferências apagadas.
 */
export function clearMovements(s: AppState, balances: BalanceChoice, today: ISODate): AppState {
  const accounts = s.accounts.map((a) => ({
    ...a,
    initialBalance: balances === "zero" ? 0 : balances === "current" ? s.transactions.reduce((b, t) => b + accountEffectOf(t, a.id), a.initialBalance) : a.initialBalance,
  }));
  const debts = s.debts.map((d) => {
    if (d.archived) return d;
    const st = debtStatus(s, d, today);
    if (st.done && !d.adjustments.length) return d;
    return { ...d, adjustments: [...d.adjustments.filter((a) => a.date !== today), { id: uid(), date: today, balance: Math.max(0, st.balance), note: "Saldo ao zerar as movimentações" }] };
  });
  return {
    ...s,
    accounts,
    debts,
    transactions: [],
    recurrences: s.recurrences.map((r) => ({ ...r, since: r.since > today ? r.since : today, skipped: [] })),
    goals: s.goals.map((g) => ({ ...g, entries: g.entries.map((e) => (e.txId ? { ...e, txId: null } : e)) })),
    investments: (s.investments ?? []).map((i) => ({ ...i, entries: i.entries.map((e) => (e.txId ? { ...e, txId: null } : e)) })),
  };
}

// ---------------------------------------------------------------- importação

/**
 * Aplica as linhas marcadas de um plano de importação.
 * Cada lançamento criado guarda a importKey da linha — reimportar o mesmo arquivo não duplica.
 */
export function applyImport(s: AppState, target: ImportTarget, rows: ImportRow[], today: ISODate): { state: AppState; created: number; matched: number } {
  let next = s;
  let created = 0, matched = 0;
  const add = (t: Omit<Transaction, "id" | "createdAt" | "paymentMethod" | "notes" | "tags" | "installment" | "toAccountId" | "dueDate" | "paidAt"> & Partial<Transaction>) => {
    const tx: Transaction = {
      id: uid(), createdAt: now(), paymentMethod: "Importado", notes: "", tags: ["importado", ...(curTags ?? [])], installment: null,
      toAccountId: null, dueDate: null, paidAt: t.status === "paid" && !t.cardId ? t.date : null, ...t,
    } as Transaction;
    next = { ...next, transactions: [...next.transactions, tx] };
    created++;
  };
  let curTags: string[] | undefined;
  for (const r of rows) {
    if (!r.include || r.action === "skip") continue;
    curTags = r.tags;
    const amount = Math.abs(r.amount);
    if (!amount) continue;
    const label = r.label.trim() || r.description;
    if (target.kind === "account") {
      const acc = target.accountId;
      if (!accountExists(next, acc)) fail("Conta de destino não encontrada.");
      if (r.action === "match" && r.matchTxId) {
        next = setPaid(next, r.matchTxId, true, r.date);
        next = { ...next, transactions: next.transactions.map((t) => (t.id === r.matchTxId ? { ...t, importKey: r.key } : t)) };
        matched++;
      } else if (r.action === "income" || r.action === "expense") {
        add({ kind: r.action, description: label, amount, date: r.date, status: "paid", accountId: acc, cardId: null, invoice: null, categoryId: r.categoryId, importKey: r.key });
      } else if (r.action === "transfer") {
        if (!r.toAccountId || r.toAccountId === acc) fail(`Linha ${r.line}: escolha a outra conta da transferência.`);
        const out = r.amount < 0;
        add({ kind: "transfer", description: label, amount, date: r.date, status: "paid", accountId: out ? acc : r.toAccountId, toAccountId: out ? r.toAccountId : acc, cardId: null, invoice: null, categoryId: null, importKey: r.key });
      } else if (r.action === "card_payment") {
        if (!r.cardId || !r.invoice) fail(`Linha ${r.line}: escolha o cartão e a fatura paga.`);
        add({ kind: "card_payment", description: label, amount, date: r.date, status: "paid", accountId: acc, cardId: r.cardId, invoice: r.invoice, categoryId: null, importKey: r.key, paymentMethod: "Pagamento de fatura" });
      }
    } else {
      const card = cardOf(next, target.cardId);
      const invoice = r.invoice ?? invoiceForPurchase(card, r.date);
      if (r.action === "refund") {
        add({ kind: "refund", description: label, amount, date: r.date, status: "paid", accountId: null, cardId: card.id, invoice, categoryId: r.categoryId, importKey: r.key });
      } else if (r.action === "purchase" && r.installment && r.installmentFromTotal) {
        // valor total da compra: divide em parcelas como uma compra lançada no app (centavos extras na 1ª)
        const groupId = uid();
        splitInstallments(amount, r.installment.total).forEach((part, i) => {
          add({ kind: "expense", description: label, amount: part, date: r.date, status: "paid", accountId: null, cardId: card.id, invoice: addMonthsToKey(invoice, i),
            categoryId: r.categoryId, importKey: i === 0 ? r.key : null, paymentMethod: "Crédito",
            installment: { groupId, number: i + 1, total: r.installment!.total, purchaseTotal: amount } });
          if (i > 0) created--; // conta como uma compra só
        });
      } else if (r.action === "purchase" && r.installment) {
        const { number, total } = r.installment;
        const group = findInstallmentGroup(next, card.id, label, amount, total);
        if (group) {
          if (group.some((t) => t.installment!.number === number)) continue;
          const g = group[0].installment!;
          add({ kind: "expense", description: group[0].description, amount, date: r.date, status: "paid", accountId: null, cardId: card.id, invoice, categoryId: r.categoryId ?? group[0].categoryId, importKey: r.key, installment: { ...g, number } });
        } else {
          // cria esta parcela e as próximas (as anteriores ficam nas faturas passadas que não foram importadas)
          const groupId = uid();
          for (let k = number; k <= total; k++) {
            add({ kind: "expense", description: label, amount, date: r.date, status: "paid", accountId: null, cardId: card.id, invoice: addMonthsToKey(invoice, k - number),
              categoryId: r.categoryId, importKey: k === number ? r.key : null, installment: { groupId, number: k, total, purchaseTotal: amount * total } });
            if (k !== number) created--; // conta como uma compra só
          }
        }
      } else if (r.action === "purchase") {
        add({ kind: "expense", description: label, amount, date: r.date, status: "paid", accountId: null, cardId: card.id, invoice, categoryId: r.categoryId, importKey: r.key, paymentMethod: "Crédito" });
      } else if (r.action === "match" && r.matchTxId) {
        next = { ...next, transactions: next.transactions.map((t) => (t.id === r.matchTxId ? { ...t, importKey: r.key } : t)) };
        matched++;
      }
    }
  }
  void today;
  return { state: next, created, matched };
}

/** Saldo da conta numa data (só o que foi pago até lá). */
export function balanceOn(s: AppState, accountId: string, date: ISODate): Cents {
  const a = s.accounts.find((x) => x.id === accountId);
  if (!a) return 0;
  let b = a.initialBalance;
  for (const t of s.transactions) {
    if (t.status !== "paid" || (t.paidAt ?? t.date) > date) continue;
    if (t.accountId === accountId || t.toAccountId === accountId) b += accountEffectOf(t, accountId);
  }
  return b;
}

/** Ajusta o saldo inicial para o saldo da conta bater com o banco numa data. */
export function matchBankBalance(s: AppState, accountId: string, bankBalance: Cents, date: ISODate): AppState {
  const diff = bankBalance - balanceOn(s, accountId, date);
  if (!diff) return s;
  return { ...s, accounts: s.accounts.map((a) => (a.id === accountId ? { ...a, initialBalance: a.initialBalance + diff } : a)) };
}

// ---------------------------------------------------------------- caixa de entrada (bot do Telegram)

/**
 * Marca com `key` os lançamentos que `next` criou em relação a `prev` (para não duplicar
 * se o mesmo item da caixa de entrada for confirmado duas vezes).
 */
export function tagCreated(prev: AppState, next: AppState, key: string): AppState {
  const old = new Set(prev.transactions.map((t) => t.id));
  return { ...next, transactions: next.transactions.map((t) => (old.has(t.id) ? t : { ...t, importKey: key })) };
}

export const inboxAlreadyApplied = (s: AppState, itemId: string) => s.transactions.some((t) => t.importKey === inboxKey(itemId));

/** Confirma um item da caixa de entrada como está (o botão "Adicionar"). */
export function applyInboxItem(s: AppState, item: InboxItem): AppState {
  if (inboxAlreadyApplied(s, item.id)) return s;
  const d = item.draft;
  if (d.amount == null) fail("A IA não identificou o valor — use Revisar para completar.");
  if (!d.source) fail("A IA não identificou a conta ou o cartão — use Revisar para escolher.");
  const [type, id] = d.source.split(":");
  const notes = d.notes;
  const next = type === "card"
    ? saveCardPurchase(s, { description: d.description, amount: d.amount, date: d.date, installments: d.installments, cardId: id, categoryId: d.categoryId, splits: d.splits, attachments: d.attachments, notes, tags: [], firstInvoice: null })
    : saveTransaction(s, { kind: d.kind, description: d.description, amount: d.amount, date: d.date, dueDate: null, status: "paid", accountId: id, toAccountId: null,
        categoryId: d.categoryId, splits: d.splits, attachments: d.attachments, paymentMethod: d.kind === "income" ? "Pix" : "Débito", notes, tags: [] });
  return tagCreated(s, next, inboxKey(item.id));
}

// ---------------------------------------------------------------- assinaturas detectadas

export interface AdoptInput { name: string; isSubscription: boolean; categoryId: string | null }

/** Transforma a sugestão em recorrência a partir da próxima cobrança; as cobranças antigas passam a ser dela. */
export function adoptSubscription(s: AppState, det: DetectedSubscription, opts: AdoptInput, today: ISODate): AppState {
  const card = det.cardId ? s.cards.find((c) => c.id === det.cardId && !c.archived) : undefined;
  const acc = !card ? (s.accounts.find((a) => a.id === det.accountId && !a.archived) ?? s.accounts.find((a) => !a.archived)) : undefined;
  if (!card && !acc) fail("Cadastre uma conta antes.");
  const before = new Set(s.recurrences.map((r) => r.id));
  let next = saveRecurrence(s, {
    name: opts.name, kind: "expense", amount: det.amount, frequency: det.frequency, custom: null,
    startDate: det.next, endDate: null, categoryId: opts.categoryId, splits: null,
    accountId: acc?.id ?? null, cardId: card?.id ?? null, isSubscription: opts.isSubscription, active: true,
    paymentMethod: det.paymentMethod || (card ? "Crédito" : "Pix"), notes: "", tags: [],
  }, today);
  const rec = next.recurrences.find((r) => !before.has(r.id))!;
  const ids = new Set(det.txIds);
  next = { ...next, transactions: next.transactions.map((t) => (ids.has(t.id) && !t.recurrence ? { ...t, recurrence: { id: rec.id, date: t.date } } : t)) };
  return dismissDetection(next, `sub:${det.key}`);
}

/** "Não é assinatura" / "ignorar este aviso": a sugestão não volta. */
export function dismissDetection(s: AppState, key: string): AppState {
  const list = s.settings.dismissedDetections ?? [];
  if (list.includes(key)) return s;
  return { ...s, settings: { ...s.settings, dismissedDetections: [...list, key].slice(-300) } };
}

/** Atualiza o valor da recorrência para o preço novo (as cobranças futuras ainda não pagas são refeitas). */
export function applyPriceAlert(s: AppState, alert: PriceAlert, today: ISODate): AppState {
  const r = s.recurrences.find((x) => x.id === alert.recurrenceId) ?? fail("Recorrência não encontrada.");
  const splits = r.splits?.length ? scaleSplits(r.splits, alert.to) : null;
  return saveRecurrence(s, { ...r, amount: alert.to, splits }, today);
}

// ---------------------------------------------------------------- filtros salvos

/** Salva o filtro atual com um nome (mesmo nome = substitui). */
export function saveFilter(s: AppState, name: string, filter: TxFilter): AppState {
  const n = name.trim().slice(0, 40);
  if (!n) fail("Dê um nome para o filtro.");
  const f = cleanFilter(filter)!;
  const list = s.settings.savedFilters ?? [];
  const same = list.find((x) => x.name.toLowerCase() === n.toLowerCase());
  if (!same && list.length >= 30) fail("Já tem 30 filtros salvos. Apague algum antes.");
  const next = same ? list.map((x) => (x.id === same.id ? { ...x, name: n, filter: f } : x)) : [...list, { id: uid(), name: n, filter: f }];
  return { ...s, settings: { ...s.settings, savedFilters: next } };
}

export function deleteFilter(s: AppState, id: string): AppState {
  const list = (s.settings.savedFilters ?? []).filter((x) => x.id !== id);
  return { ...s, settings: { ...s.settings, savedFilters: list } };
}
