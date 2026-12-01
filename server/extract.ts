// Lê uma mensagem (texto, foto de nota/comprovante ou áudio) e devolve um rascunho de lançamento.
// Usa a API do Gemini, que entende imagem e áudio direto — sem OCR ou transcrição separados.
import type { AppState, Cents, ISODate } from "../src/domain/types";
import { investmentStatus } from "../src/domain/investments";
import { sanitizeDraft, type InboxDraft } from "../src/domain/inbox";

export interface GeminiConfig {
  apiKey: string;
  model: string;
  /** Modelo usado quando o principal está sobrecarregado ou sem cota ("" = nenhum). */
  fallbackModel?: string;
  /** Espera antes de tentar o modelo principal de novo (testes usam 0). */
  retryDelayMs?: number;
  fetch?: typeof fetch;
}

export const DEFAULT_FALLBACK_MODEL = "gemini-3.5-flash-lite";
const RETRYABLE = new Set([429, 500, 502, 503, 504]);

export interface ExtractInput {
  text?: string;
  file?: { data: Buffer; mime: string };
  state: AppState | null;
  today: ISODate;
}

/** "Hoje o investimento X vale Y" — vem de mensagens como "CDB vale 2.150" ou do print da corretora. */
export interface InvestmentUpdate { investmentId: string; value: Cents }

export type Extracted =
  | { ok: true; draft: InboxDraft; transcript: string }
  | { ok: false; reason: string; transcript: string }
  | { ok: "investimentos"; updates: InvestmentUpdate[]; transcript: string };

export class ExtractError extends Error {}

/** Resumo dos cadastros da pessoa: é com estes ids que a IA preenche conta, cartão e categoria. */
export function contextOf(s: AppState | null, today: ISODate = new Date().toISOString().slice(0, 10)) {
  if (!s) return { contas: [], cartoes: [], categoriasDespesa: [], categoriasReceita: [], investimentos: [] };
  const catName = (id: string) => {
    const c = s.categories.find((x) => x.id === id)!;
    const parent = c.parentId ? s.categories.find((x) => x.id === c.parentId) : undefined;
    return parent ? `${parent.name} › ${c.name}` : c.name;
  };
  const cats = (kind: "income" | "expense") => s.categories.filter((c) => c.kind === kind).map((c) => ({ id: c.id, nome: catName(c.id) }));
  return {
    contas: s.accounts.filter((a) => !a.archived).map((a) => ({ id: a.id, nome: a.name, banco: a.institution, tipo: a.type })),
    cartoes: s.cards.filter((c) => !c.archived).map((c) => ({ id: c.id, nome: c.nickname || c.name, banco: c.institution })),
    categoriasDespesa: cats("expense"),
    categoriasReceita: cats("income"),
    investimentos: (s.investments ?? []).filter((i) => !i.archived).map((i) => ({
      id: i.id, nome: i.name, tipo: i.kind, onde: i.institution, valorAtualCents: investmentStatus(i, today).value,
    })),
  };
}

const INSTRUCTIONS = `Você registra lançamentos financeiros de uma pessoa no Brasil a partir do que ela manda (texto, foto de nota fiscal/cupom/comprovante ou áudio em português).
Responda só com o JSON pedido. Regras:
- ehLancamento=false se a mensagem não descreve um gasto ou recebimento (ex.: "oi", pergunta, foto sem valor). Explique em "motivo", curto, em português.
- atualizacoesInvestimento: se a mensagem informa quanto um ou mais investimentos da lista VALEM agora (saldo atual, posição, "o CDB tá em 2.150", print do app do banco/corretora com o saldo de cada aplicação), liste cada um com o investmentId (da lista "investimentos") e valueCents (valor atual total daquele investimento). Nesse caso ehLancamento=false e motivo="".
  · Associe pelo nome, tipo e instituição; se um valor do print não combina com nenhum investimento da lista, deixe-o de fora. Não invente.
  · Aplicar/investir dinheiro novo ("apliquei 500 no tesouro") NÃO é atualização de valor: aí é ehLancamento=false, atualizacoesInvestimento=[] e motivo explicando que aplicações se registram no app, em Investimentos.
  · Fora isso: [].
- amountCents: valor TOTAL pago em centavos, inteiro (R$ 32,90 = 3290). Em nota fiscal use o total final (depois de descontos), não a soma dos itens nem o troco. Se não der para ler, null.
- date: data da compra (AAAA-MM-DD). Na nota, use a data de emissão. Se a pessoa disser "ontem", "sexta" etc., calcule a partir de HOJE. Sem informação: HOJE.
- kind: "income" para dinheiro recebido (salário, pix recebido, venda, reembolso); senão "expense".
- description: nome curto e útil, como a pessoa escreveria no app (ex.: "Mercado Dia", "Uber", "Farmácia"). Use o nome do estabelecimento se houver. Máx. 40 caracteres.
- categoryId: o id da categoria da lista que melhor combina (de despesa ou receita conforme kind). Sem boa opção, null.
- Origem do dinheiro: escolha entre as contas e cartões da lista (use o id em sourceId).
  · "crédito", "no cartão", "parcelei", "em 3x" ou nota com pagamento em crédito -> sourceType "card".
  · "pix", "débito", "dinheiro", "transferi" -> sourceType "account".
  · Só o nome do banco (ex.: "no Nubank"): conta desse banco, a não ser que fale em crédito.
  · Sem pista: null nos dois campos. Não chute.
- outrasCategorias: quando a compra mistura coisas de categorias diferentes, liste só as partes que NÃO são da categoria principal (categoryId), cada uma com categoryId (da lista) e amountCents. A categoria principal fica com o resto automaticamente.
  · Texto/áudio: só se a pessoa separar. Ex.: "mercado 250, sendo 30 de besteira e 25 de higiene" -> categoryId do mercado, outrasCategorias = [{besteira, 3000}, {higiene, 2500}].
  · Foto de nota: some os itens de cada outra categoria (preço final de cada item) e separe só partes de pelo menos R$ 5,00. Ex.: cupom de supermercado com chocolate e refrigerante (besteira/lanches) e sabonete e shampoo (higiene).
  · A soma das partes tem que ser MENOR que o total. Sem divisão: [].
- installments: número de parcelas (só cartão); 1 se à vista ou não informado.
- notes: itens principais da nota resumidos em uma linha, se for foto; senão "".
- transcript: o que a pessoa disse (transcrição do áudio) ou escreveu; para foto, "Foto: " + estabelecimento.`;

const SCHEMA = {
  type: "OBJECT",
  properties: {
    ehLancamento: { type: "BOOLEAN" },
    motivo: { type: "STRING" },
    transcript: { type: "STRING" },
    kind: { type: "STRING", enum: ["expense", "income"] },
    description: { type: "STRING" },
    amountCents: { type: "INTEGER", nullable: true },
    date: { type: "STRING" },
    categoryId: { type: "STRING", nullable: true },
    sourceType: { type: "STRING", enum: ["account", "card"], nullable: true },
    sourceId: { type: "STRING", nullable: true },
    installments: { type: "INTEGER" },
    notes: { type: "STRING" },
    atualizacoesInvestimento: {
      type: "ARRAY",
      items: { type: "OBJECT", properties: { investmentId: { type: "STRING" }, valueCents: { type: "INTEGER" } }, required: ["investmentId", "valueCents"] },
    },
    outrasCategorias: {
      type: "ARRAY",
      items: { type: "OBJECT", properties: { categoryId: { type: "STRING" }, amountCents: { type: "INTEGER" } }, required: ["categoryId", "amountCents"] },
    },
  },
  required: ["ehLancamento", "motivo", "transcript", "kind", "description", "amountCents", "date", "categoryId", "sourceType", "sourceId", "installments", "notes", "outrasCategorias", "atualizacoesInvestimento"],
};

export async function extractTransaction(cfg: GeminiConfig, input: ExtractInput): Promise<Extracted> {
  const doFetch = cfg.fetch ?? fetch;
  const parts: unknown[] = [{
    text: `HOJE: ${input.today}\nCADASTROS: ${JSON.stringify(contextOf(input.state, input.today))}\n\nMENSAGEM DA PESSOA: ${input.text?.trim() || "(sem texto, veja o anexo)"}`,
  }];
  if (input.file) parts.push({ inline_data: { mime_type: input.file.mime, data: input.file.data.toString("base64") } });

  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: INSTRUCTIONS }] },
    contents: [{ role: "user", parts }],
    generationConfig: { responseMimeType: "application/json", responseSchema: SCHEMA },
  });
  const call = (model: string) => doFetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": cfg.apiKey },
    body,
    signal: AbortSignal.timeout(25_000), // 3 tentativas cabem em ~1 min
  });

  // O Gemini às vezes responde 503 ("sobrecarregado") ou 500 por alguns segundos. Plano:
  // tenta o modelo principal, espera e tenta de novo, depois usa o modelo reserva (mais leve,
  // com cota separada — também serve quando o principal estoura o limite, 429).
  const fallback = cfg.fallbackModel === undefined ? DEFAULT_FALLBACK_MODEL : cfg.fallbackModel;
  const plan: { model: string; wait: number }[] = [{ model: cfg.model, wait: 0 }, { model: cfg.model, wait: cfg.retryDelayMs ?? 2000 }];
  if (fallback && fallback !== cfg.model) plan.push({ model: fallback, wait: 0 });

  let res: Response | null = null;
  let lastStatus = 0;
  for (let i = 0; i < plan.length; i++) {
    const step = plan[i];
    if (lastStatus === 429 && step.model === cfg.model) continue; // limite de uso: insistir não adianta
    if (step.wait) await new Promise((r) => setTimeout(r, step.wait));
    try {
      res = await call(step.model);
    } catch {
      res = null; lastStatus = 0; // sem conexão ou demorou demais
      continue;
    }
    if (res.ok) break;
    console.error("Gemini", step.model, res.status, (await res.text().catch(() => "")).slice(0, 300));
    // reserva com nome errado/indisponível (404/400): a mensagem certa é a do modelo principal
    if (step.model !== cfg.model && lastStatus && (res.status === 404 || res.status === 400)) break;
    lastStatus = res.status;
    if (!RETRYABLE.has(res.status)) break; // erro de configuração (chave, modelo): tentar de novo não resolve
  }
  if (!res?.ok) {
    if (lastStatus === 0) throw new ExtractError("Não consegui falar com a IA agora. Tente de novo em instantes.");
    if (lastStatus === 429) throw new ExtractError("A IA atingiu o limite de uso por agora. Tente de novo em alguns minutos.");
    if (lastStatus === 500 || lastStatus === 503 || lastStatus === 504) throw new ExtractError("A IA do Google está sobrecarregada agora. Tente de novo em alguns minutos.");
    throw new ExtractError(`A IA recusou o pedido (erro ${lastStatus}).`);
  }
  const data: any = await res.json();
  const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p?.text ?? "").join("");
  let raw: any;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ExtractError("A IA devolveu uma resposta que não entendi. Tente mandar de novo.");
  }
  const transcript = String(raw?.transcript ?? input.text ?? "").slice(0, 500);
  const updates = sanitizeInvestmentUpdates(raw?.atualizacoesInvestimento, input.state);
  if (updates.length) return { ok: "investimentos", updates, transcript };
  if (!raw?.ehLancamento) return { ok: false, reason: String(raw?.motivo || "Não encontrei um gasto ou recebimento nessa mensagem.").slice(0, 300), transcript };
  return { ok: true, draft: sanitizeDraft(raw, input.state, input.today), transcript };
}

/** Confere as atualizações de investimento contra os cadastros reais (ids existentes, valores plausíveis). */
export function sanitizeInvestmentUpdates(raw: unknown, s: AppState | null): InvestmentUpdate[] {
  if (!Array.isArray(raw) || !s) return [];
  const byId = new Map<string, InvestmentUpdate>();
  for (const u of raw) {
    const inv = (s.investments ?? []).find((i) => i.id === u?.investmentId && !i.archived);
    if (!inv || !Number.isInteger(u?.valueCents) || u.valueCents < 0 || u.valueCents > 100_000_000_00) continue;
    byId.set(inv.id, { investmentId: inv.id, value: u.valueCents });
  }
  return [...byId.values()].slice(0, 20);
}
