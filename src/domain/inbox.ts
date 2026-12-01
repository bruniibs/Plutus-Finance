// Caixa de entrada: lançamentos sugeridos (pelo bot do Telegram) esperando revisão no app.
// Nada aqui entra nos saldos até a pessoa confirmar — a IA pode errar valor, conta ou categoria.
import type { AppState, AttachmentMeta, Cents, ISODate, Split } from "./types";
import { formatBRL } from "./money";
import { formatDate } from "./dates";
import { normalizeSplits } from "./splits";

export interface InboxDraft {
  kind: "expense" | "income";
  description: string;
  amount: Cents | null; // null = a IA não conseguiu ler o valor
  date: ISODate;
  categoryId: string | null;
  /** "acc:<id>" ou "card:<id>" (mesmo formato do formulário); null = não identificado */
  source: string | null;
  installments: number; // só para cartão; 1 = à vista
  notes: string;
  /** Dividido em categorias (partes somam `amount`; `categoryId` = a maior parte). */
  splits?: Split[] | null;
  /** Foto/PDF que veio pelo bot, já guardado como comprovante. */
  attachments?: AttachmentMeta[];
}

export interface InboxItem {
  id: string;
  draft: InboxDraft;
  origin: "texto" | "foto" | "audio" | "arquivo";
  /** o que a pessoa escreveu ou a transcrição do áudio (ajuda a conferir) */
  text: string;
  createdAt: string;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Marca usada em importKey: confirmar o mesmo item duas vezes não duplica o lançamento. */
export const inboxKey = (id: string) => `inbox:${id}`;

/**
 * Confere o que veio da IA contra os dados reais da pessoa: ids que não existem viram null,
 * valores e datas inválidos são descartados. Nunca confie no formato de saída de um modelo.
 */
export function sanitizeDraft(raw: any, s: AppState | null, today: ISODate): InboxDraft {
  const kind = raw?.kind === "income" ? "income" : "expense";
  const amount = Number.isInteger(raw?.amountCents) && raw.amountCents > 0 && raw.amountCents <= 100_000_000_00 ? raw.amountCents : null;
  const date = typeof raw?.date === "string" && ISO.test(raw.date) && !Number.isNaN(Date.parse(raw.date)) ? raw.date : today;

  const category = s?.categories.find((c) => c.id === raw?.categoryId && c.kind === kind);
  let source: string | null = null;
  if (raw?.sourceType === "card" && kind === "expense" && s?.cards.some((c) => c.id === raw.sourceId && !c.archived)) source = "card:" + raw.sourceId;
  if (raw?.sourceType === "account" && s?.accounts.some((a) => a.id === raw.sourceId && !a.archived)) source = "acc:" + raw.sourceId;

  const inst = Number(raw?.installments);
  const div = draftSplits(raw?.outrasCategorias, s, kind, amount, category?.id ?? null);
  return {
    kind,
    description: String(raw?.description ?? "").trim().slice(0, 80),
    amount,
    date,
    categoryId: div.categoryId,
    splits: div.splits,
    source,
    installments: source?.startsWith("card:") && Number.isInteger(inst) && inst >= 1 && inst <= 24 ? inst : 1,
    notes: String(raw?.notes ?? "").trim().slice(0, 500),
  };
}

/**
 * Partes que a IA separou da categoria principal (ex.: "30 de besteira"). Só valem partes com
 * categoria existente e valor positivo, e só se somadas ficarem abaixo do total — a principal
 * fica com o resto. Qualquer coisa estranha: sem divisão (a pessoa pode dividir ao revisar).
 */
function draftSplits(raw: unknown, s: AppState | null, kind: "income" | "expense", amount: Cents | null, main: string | null): { splits: Split[] | null; categoryId: string | null } {
  if (!Array.isArray(raw) || amount == null || !s) return { splits: null, categoryId: main };
  const extras = raw
    .filter((p) => p && Number.isInteger(p.amountCents) && p.amountCents > 0 && s.categories.some((c) => c.id === p.categoryId && c.kind === kind))
    .slice(0, 10)
    .map((p) => ({ categoryId: p.categoryId as string, amount: p.amountCents as number }));
  const extra = extras.reduce((a, p) => a + p.amount, 0);
  if (!extras.length || extra >= amount) return { splits: null, categoryId: main };
  return normalizeSplits([{ categoryId: main, amount: amount - extra }, ...extras], amount) ?? { splits: null, categoryId: main };
}

/** Linha curta para mostrar no Telegram e na lista: "Mercado · R$ 32,00 · Nubank · Alimentação · 30/11/2026". */
export function describeDraft(d: InboxDraft, s: AppState | null): string {
  const [type, id] = (d.source ?? ":").split(":");
  const where = type === "card"
    ? s?.cards.find((c) => c.id === id)?.nickname || s?.cards.find((c) => c.id === id)?.name
    : s?.accounts.find((a) => a.id === id)?.name;
  const catName = (id: string | null) => s?.categories.find((c) => c.id === id)?.name;
  const cat = d.splits && d.splits.length > 1
    ? [...d.splits].sort((a, b) => b.amount - a.amount).map((p) => `${catName(p.categoryId) ?? "sem categoria"} ${formatBRL(p.amount)}`).join(" + ")
    : catName(d.categoryId);
  return [
    d.description || (d.kind === "income" ? "Receita" : "Despesa"),
    d.amount != null ? (d.kind === "income" ? "+" : "") + formatBRL(d.amount) + (d.installments > 1 ? ` em ${d.installments}x` : "") : "valor não identificado",
    where ?? "conta não identificada",
    cat ?? "sem categoria",
    formatDate(d.date),
  ].join(" · ");
}
