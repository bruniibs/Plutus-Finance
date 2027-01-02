/**
 * PLANO DE IMPORTAÇÃO
 * Transforma linhas de um arquivo (OFX ou planilha) em uma proposta revisável:
 * cada linha recebe um tipo sugerido, uma categoria sugerida e um estado
 * (nova, já importada, possível duplicata, ignorada). Nada é salvo aqui.
 *
 * Regras principais:
 * - Impressão digital (importKey) = destino + data + valor + descrição + id do banco + ordem de repetição.
 *   O Nubank repete o mesmo FITID em multa/juros/IOF, então o FITID sozinho NÃO basta.
 * - Linha que já foi importada antes → marcada e desmarcada.
 * - Lançamento manual parecido (mesmo valor, até 3 dias de diferença) → "possível duplicata":
 *   se ele estiver pendente, a sugestão é marcá-lo como pago em vez de criar outro.
 * - Cartão: "Pagamento recebido" e "Valor pendente do mês anterior" são ignorados por padrão
 *   (o pagamento sai da conta; o pendente é a fatura anterior, cujas compras já foram contadas).
 * - "Parcela k/n" vira compra parcelada; parcelas seguintes da mesma compra não duplicam.
 */
import type { AppState, Card, Cents, ISODate, MonthKey, Transaction } from "../types";
import { addMonthsToKey, diffDays } from "../dates";
import { invoiceDates, invoiceForPurchase, summarizeInvoice } from "../invoices";
import { firstRule } from "../rules";

export type RowAction = "expense" | "income" | "transfer" | "card_payment" | "purchase" | "refund" | "match" | "skip";
export type RowState = "new" | "imported" | "duplicate" | "ignored";

export interface ImportRow {
  id: string;
  line: number;
  date: ISODate;
  description: string; // como veio do banco
  label: string; // descrição limpa, editável
  amount: Cents; // com sinal (negativo = saída)
  key: string;
  action: RowAction;
  include: boolean;
  state: RowState;
  reason: string | null;
  categoryId: string | null;
  installment: { number: number; total: number } | null;
  /** O valor da linha é o TOTAL da compra, a ser dividido em installment.total parcelas (não o valor de uma parcela). */
  installmentFromTotal?: boolean;
  toAccountId: string | null; // transferência
  cardId: string | null; // pagamento de fatura (extrato de conta)
  invoice: MonthKey | null; // fatura do item (extrato de cartão) ou paga (extrato de conta)
  matchTxId: string | null; // lançamento existente parecido
  /** Tags da regra automática que combinou (vão junto de "importado"). */
  tags?: string[];
  /** Regra automática que combinou com a linha. */
  rule?: string | null;
}

export type ImportTarget = { kind: "account"; accountId: string } | { kind: "card"; cardId: string; invoice: MonthKey | null };

export interface SourceRow {
  line: number;
  date: ISODate;
  description: string;
  amount: Cents;
  fitid?: string;
  /** O arquivo diz se a linha é da conta ou do cartão (planilhas que juntam os dois). */
  origin?: "account" | "card" | null;
  /** O arquivo diz em quantas parcelas foi a compra, e o valor é o total. */
  installments?: number | null;
}

export const normText = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Remove prefixos de adquirente e ruídos para comparar descrições: "Ifd*Nui Restaurante" → "nui restaurante". */
export function cleanDescription(s: string): string {
  return s
    .replace(/\s*-\s*parcela\s*\d+\s*\/\s*\d+\s*$/i, "")
    .replace(/\s+\d{1,2}\/\d{1,2}\s*$/, "")
    .replace(/^(ifd|ebw|ebn|mp|paygo|pg|pag|dl|ec|hna|pp|ppro|sumup|stone|cielo|getnet|pagseguro|iz|zp)\s*\*\s*/i, "")
    .replace(/\s*-\s*nupay\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Chave para aprender categorias: as duas primeiras palavras significativas. */
export function learnKey(s: string): string {
  const words = normText(cleanDescription(s)).replace(/[^a-z ]/g, " ").split(" ").filter((w) => w.length > 2 && !["pix", "enviado", "recebido", "compra", "pagamento", "transferencia", "debito", "credito", "com", "para", "dos", "das", "shop"].includes(w));
  return words.slice(0, 2).join(" ");
}

export function parseInstallment(s: string): { number: number; total: number } | null {
  const m = s.match(/parcela\s*(\d+)\s*\/\s*(\d+)/i) ?? s.match(/\b(\d{1,2})\s*\/\s*(\d{1,2})\s*$/);
  if (!m) return null;
  const number = Number(m[1]), total = Number(m[2]);
  return number >= 1 && total >= 2 && number <= total && total <= 48 ? { number, total } : null;
}

// palavra-chave → nome da categoria (a primeira que existir entre as categorias do usuário)
const RULES: [RegExp, string[]][] = [
  [/ifood|ifd\*|rappi|aiqfome|delivery|james/, ["Delivery", "Alimentação"]],
  [/supermerc|mercado|atacad|assai|carrefour|extra |pao de acucar|hortifruti|sacolao|feira|bom x/, ["Mercado", "Alimentação"]],
  [/restaur|subway|burger|mcdonald|bk |pizza|outback|madero|sushi|churrasc/, ["Restaurante", "Alimentação"]],
  [/lanch|pastel|pastei|confeit|doce|cookies|cafe|padaria|sorvet|acai|cana |bala|kibon|bubble|tea |salgad/, ["Lanches", "Alimentação"]],
  [/uber|99app|99 pop|cabify|indriver/, ["App de transporte", "Transporte"]],
  [/posto|combust|shell|ipiranga|petrobras/, ["Combustível", "Transporte"]],
  [/bilhete|metro|cptm|sptrans|onibus|emtu|recarga top/, ["Ônibus e metrô", "Transporte"]],
  [/netflix|spotify|youtube|hbo|disney|prime video|globoplay|crunchyroll|deezer|max /, ["Streaming", "Assinaturas"]],
  [/apple\.com|google |icloud|microsoft|adobe|canva|notion|chatgpt|openai|claude/, ["Aplicativos", "Assinaturas", "Tecnologia"]],
  [/academia|smart fit|bluefit|gym|crossfit/, ["Academia"]],
  [/farmac|drogar|droga |raia|pacheco|panvel/, ["Farmácia", "Saúde"]],
  [/tiktok|shopee|mercadolivre|mercado livre|amazon|aliexpress|shein|magalu|americanas|temu/, ["Compras"]],
  [/juros|multa|iof|encargo|tarifa|anuidade/, ["Outras despesas"]],
  [/faculdade|universidade|mensalidade|braz cubas/, ["Mensalidade", "Faculdade"]],
  [/claro|vivo|tim |oi |celular/, ["Celular", "Contas e serviços"]],
  [/energia|enel|eletropaulo|cpfl|sabesp|agua/, ["Contas e serviços"]],
  [/cinema|cinemark|ingresso|show|roller|parque/, ["Eventos", "Lazer"]],
  [/cosmet|perfum|boticario|natura|salao|beleza/, ["Cuidados pessoais"]],
];
const INCOME_RULES: [RegExp, string[]][] = [
  [/salario|folha|pagamento de salario|proventos/, ["Salário"]],
  [/adiantamento|vale/, ["Adiantamento"]],
  [/rendimento|rend pago|juros sobre|dividend/, ["Investimentos"]],
  [/estorno|reembolso|devolucao|cashback/, ["Reembolsos"]],
];

export function suggestCategory(state: AppState, description: string, kind: "income" | "expense"): string | null {
  // 1) o que você já fez antes com descrição parecida
  const k = learnKey(description);
  if (k) {
    const count = new Map<string, number>();
    for (const t of state.transactions) {
      if (!t.categoryId || (kind === "income" ? t.kind !== "income" : t.kind !== "expense")) continue;
      if (learnKey(t.description) === k) count.set(t.categoryId, (count.get(t.categoryId) ?? 0) + 1);
    }
    const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
    if (best) return best[0];
  }
  // 2) palavras-chave
  const d = normText(description) + " ";
  for (const [re, names] of kind === "income" ? INCOME_RULES : RULES) {
    if (!re.test(d)) continue;
    for (const n of names) {
      const c = state.categories.find((x) => x.kind === kind && normText(x.name) === normText(n));
      if (c) return c.id;
    }
  }
  return null;
}

const CARD_PAYMENT_IN_CARD = /^pagamento (recebido|efetuado|da fatura)|^pgto|^pagamento$/;
const PREVIOUS_BALANCE = /valor pendente|saldo (anterior|em atraso|da fatura anterior)|fatura anterior/;
const CARD_PAYMENT_IN_BANK = /pagamento (de )?fatura|pagto cart|pag fatura|fatura cart|cartao de credito|pgto fatura|nu pagamentos.*fatura/;
const TRANSFER_HINT = /pix|ted|doc|transf/;

function institutionWords(s: string): string[] {
  const n = normText(s);
  const words = [n];
  if (/nubank|nu pagamentos|^nu$/.test(n)) words.push("nu pagamentos", "nubank");
  if (/mercado pago/.test(n)) words.push("mercado pago", "mercadopago");
  if (/inter/.test(n)) words.push("banco inter", "inter ");
  if (/banco do brasil|^bb$/.test(n)) words.push("banco do brasil", " bb ");
  return words.filter((w) => w.length >= 3);
}

/**
 * Fatura que estaria sendo paga numa data: a mais antiga já fechada e com valor em aberto;
 * se nenhuma estiver em aberto no Plutus, a de vencimento mais próximo da data.
 */
export function invoicePaidOn(state: AppState, card: Card, date: ISODate): MonthKey {
  const k = invoiceForPurchase(card, date);
  const options = [-2, -1, 0, 1].map((n) => addMonthsToKey(k, n));
  const open = options.filter((o) => invoiceDates(card, o).closingDate <= date && summarizeInvoice(card, o, state.transactions, date).remaining > 0);
  if (open.length) return open[0];
  return options.sort((x, y) => Math.abs(diffDays(invoiceDates(card, x).dueDate, date)) - Math.abs(diffDays(invoiceDates(card, y).dueDate, date)))[0];
}

export function buildPlan(state: AppState, target: ImportTarget, source: SourceRow[]): ImportRow[] {
  const existingKeys = new Set(state.transactions.map((t) => t.importKey).filter(Boolean) as string[]);
  const seen = new Map<string, number>();
  const usedMatches = new Set<string>();
  const targetId = target.kind === "account" ? target.accountId : target.cardId;
  const card = target.kind === "card" ? state.cards.find((c) => c.id === target.cardId) : undefined;
  const pool = state.transactions.filter((t) => !t.importKey && (target.kind === "account" ? t.accountId === targetId && !t.cardId : t.cardId === targetId));

  return source.map((s, i) => {
    const base = `${target.kind}:${targetId}|${s.date}|${s.amount}|${normText(s.description)}|${s.fitid ?? ""}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const key = `${base}|${n}`;
    const d = normText(s.description);
    const row: ImportRow = {
      id: `r${i}`, line: s.line, date: s.date, description: s.description, label: cleanDescription(s.description) || s.description,
      amount: s.amount, key, action: "skip", include: true, state: "new", reason: null, categoryId: null,
      installment: null, toAccountId: null, cardId: null, invoice: null, matchTxId: null,
    };

    if (card) {
      row.invoice = target.kind === "card" && target.invoice ? target.invoice : invoiceForPurchase(card, s.date);
      if (s.amount < 0) {
        row.action = "purchase";
        row.installment = parseInstallment(s.description);
        if (!row.installment && s.installments && s.installments > 1 && Math.abs(s.amount) >= s.installments) {
          row.installment = { number: 1, total: s.installments };
          row.installmentFromTotal = true;
        }
        if (PREVIOUS_BALANCE.test(d)) { row.action = "skip"; row.include = false; row.state = "ignored"; row.reason = "Saldo da fatura anterior — as compras dela já foram contadas."; }
      } else if (CARD_PAYMENT_IN_CARD.test(d)) {
        row.action = "skip"; row.include = false; row.state = "ignored";
        row.reason = "Pagamento da fatura: registre pela conta que pagou (ou importe o extrato dela).";
      } else row.action = "refund";
    } else {
      row.action = s.amount > 0 ? "income" : "expense";
      if (s.amount < 0 && CARD_PAYMENT_IN_BANK.test(d)) {
        // qual cartão: o banco citado na descrição → o cartão pago por esta conta → o cartão do mesmo banco da conta → o único
        const cards = state.cards.filter((x) => !x.archived);
        const acc = state.accounts.find((a) => a.id === targetId);
        const only = (l: Card[]) => (l.length === 1 ? l[0] : undefined);
        const c = cards.find((x) => institutionWords(`${x.institution} ${x.name} ${x.nickname}`).some((w) => d.includes(w)))
          ?? only(cards.filter((x) => x.paymentAccountId === targetId))
          ?? (acc?.institution ? only(cards.filter((x) => x.institution && normText(x.institution) === normText(acc.institution))) : undefined)
          ?? only(cards);
        row.action = "card_payment";
        row.cardId = c?.id ?? null;
        row.invoice = c ? invoicePaidOn(state, c, s.date) : null;
        row.reason = "Parece pagamento de fatura — não conta como despesa.";
      } else if (TRANSFER_HINT.test(d)) {
        const other = state.accounts.find((a) => a.id !== targetId && !a.archived && institutionWords(`${a.institution} ${a.name}`).some((w) => d.includes(w)));
        if (other) { row.action = "transfer"; row.toAccountId = other.id; row.reason = `Parece transferência para ${other.name}.`; }
      }
    }

    // arquivo que mistura conta e cartão: cada importação leva só o que é do destino escolhido
    if (s.origin && s.origin !== target.kind) {
      row.action = "skip"; row.include = false; row.state = "ignored";
      row.reason = s.origin === "card"
        ? "É do cartão — importe o arquivo de novo escolhendo o cartão como destino."
        : "É da conta — importe o arquivo de novo escolhendo a conta como destino.";
      return row;
    }

    // regras automáticas da pessoa: valem antes das sugestões
    const rule = firstRule(state.rules, { description: s.description, amount: s.amount, source: `${target.kind === "account" ? "acc" : "card"}:${targetId}` });
    if (rule?.ignore) {
      row.action = "skip"; row.include = false; row.state = "ignored"; row.reason = `Regra “${rule.name}”: ignorar.`;
      return row;
    }
    if (rule?.transferTo && target.kind === "account" && rule.transferTo !== targetId && (row.action === "income" || row.action === "expense")) {
      row.action = "transfer"; row.toAccountId = rule.transferTo;
    }
    if (rule?.rename) row.label = rule.rename;
    if (rule?.tags.length) row.tags = rule.tags;

    if (row.action === "purchase" || row.action === "expense") row.categoryId = suggestCategory(state, s.description, "expense");
    if (row.action === "income") row.categoryId = suggestCategory(state, s.description, "income");
    if (row.action === "refund") row.categoryId = suggestCategory(state, s.description, "expense");
    const ruleCat = rule?.categoryId ? state.categories.find((c) => c.id === rule.categoryId) : undefined;
    if (ruleCat && (ruleCat.kind === "income" ? row.action === "income" : row.action === "purchase" || row.action === "expense" || row.action === "refund")) row.categoryId = ruleCat.id;
    if (rule) row.reason = `Regra “${rule.name}”.`;
    row.rule = rule?.id ?? null;

    // já importado antes?
    if (existingKeys.has(key)) { row.state = "imported"; row.include = false; row.reason = "Já importado antes."; return row; }

    // parcela de compra que já existe no Plutus?
    if (card && row.installment && !row.installmentFromTotal) {
      const g = findInstallmentGroup(state, card.id, row.label, Math.abs(s.amount), row.installment.total);
      if (g && g.some((t) => t.installment!.number === row.installment!.number)) {
        row.state = "imported"; row.include = false; row.reason = `Parcela ${row.installment.number}/${row.installment.total} já está no Plutus.`; return row;
      }
    }

    // lançamento manual parecido?
    if (row.action !== "skip") {
      const abs = Math.abs(s.amount);
      const m = pool.find((t) => !usedMatches.has(t.id) && t.amount === abs && Math.abs(diffDays(t.dueDate && t.status !== "paid" ? t.dueDate : t.date, s.date)) <= 3 &&
        ((s.amount < 0) === (t.kind === "expense" || t.kind === "transfer" || t.kind === "card_payment")));
      if (m) {
        usedMatches.add(m.id);
        row.matchTxId = m.id;
        if (!m.cardId && m.status !== "paid" && (m.kind === "expense" || m.kind === "income")) {
          row.action = "match"; row.reason = `Igual a “${m.description}”, que está pendente — vai ser marcado como pago.`;
        } else {
          row.state = "duplicate"; row.include = false; row.reason = `Parece com “${m.description}” (${m.date.split("-").reverse().join("/")}), que você já lançou.`;
        }
      }
    }
    return row;
  });
}

/** Parcelas já existentes de uma mesma compra parcelada (mesmo cartão, descrição, valor da parcela e nº de parcelas). */
export function findInstallmentGroup(state: AppState, cardId: string, label: string, parcel: Cents, total: number): Transaction[] | null {
  const key = learnKey(label) || normText(label);
  const candidates = state.transactions.filter((t) => t.cardId === cardId && t.installment && t.installment.total === total && Math.abs(t.amount - parcel) <= 1 &&
    (learnKey(t.description) || normText(t.description)) === key);
  if (!candidates.length) return null;
  const gid = candidates[0].installment!.groupId;
  return state.transactions.filter((t) => t.installment?.groupId === gid);
}

export interface PlanSummary { total: number; selected: number; out: Cents; in: Cents; imported: number; duplicates: number; ignored: number }

export function summarizePlan(rows: ImportRow[]): PlanSummary {
  const sel = rows.filter((r) => r.include && r.action !== "skip");
  return {
    total: rows.length,
    selected: sel.length,
    out: Math.abs(sel.filter((r) => r.amount < 0).reduce((a, r) => a + r.amount, 0)),
    in: sel.filter((r) => r.amount > 0).reduce((a, r) => a + r.amount, 0),
    imported: rows.filter((r) => r.state === "imported").length,
    duplicates: rows.filter((r) => r.state === "duplicate").length,
    ignored: rows.filter((r) => r.state === "ignored").length,
  };
}
