// Modelo de dados do Plutus.
// Regra de ouro: todo valor monetário é um inteiro em CENTAVOS (R$ 10,50 = 1050).
// Datas são strings ISO "AAAA-MM-DD" (sem fuso horário, para não "pular" de dia).
import type { AttachmentMeta } from "./attachments";
export type { AttachmentMeta };

export type ISODate = string; // "2026-11-25"
export type MonthKey = string; // "2026-11"
export type Cents = number;

export type AccountType =
  | "corrente"
  | "poupanca"
  | "carteira"
  | "digital"
  | "investimento"
  | "reserva"
  | "outra";

export interface Account {
  id: string;
  name: string;
  institution: string;
  type: AccountType;
  initialBalance: Cents; // saldo no momento do cadastro
  color: string;
  icon: string;
  includeInTotal: boolean; // entra no "saldo disponível"?
  archived: boolean;
  /** Imagem do banco (data URL pequena) ou selo pronto ("preset:nubank"). Sem = ícone. */
  logo?: string | null;
}

export interface Card {
  id: string;
  name: string;
  nickname: string;
  institution: string;
  brand: string; // Visa, Mastercard, Elo...
  limit: Cents;
  closingDay: number; // 1..31
  dueDay: number; // 1..31
  color: string;
  paymentAccountId: string | null; // conta padrão para pagar a fatura
  archived: boolean;
  /** Imagem do banco (data URL pequena) ou selo pronto ("preset:nubank"). */
  logo?: string | null;
}

export type CategoryKind = "income" | "expense";

export interface Category {
  id: string;
  name: string;
  kind: CategoryKind;
  color: string;
  icon: string;
  parentId: string | null; // subcategoria aponta para a categoria-mãe
  order: number;
}

/**
 * Tipos de movimentação:
 * - income:       receita em conta
 * - expense:      despesa em conta OU compra no cartão (quando cardId existe)
 * - transfer:     conta -> conta. NÃO é receita nem despesa.
 * - card_payment: pagamento de fatura (conta -> cartão). NÃO é despesa:
 *                 a despesa já foi registrada em cada compra.
 * - refund:       estorno no cartão. Reduz a fatura e devolve limite.
 */
export type TxKind = "income" | "expense" | "transfer" | "card_payment" | "refund";

/** Status guardado. "atrasado" não é guardado: é derivado (pendente + vencido). */
export type TxStatus = "paid" | "pending" | "scheduled";
export type EffectiveStatus = TxStatus | "overdue";

export interface Installment {
  groupId: string; // todas as parcelas de uma compra compartilham o groupId
  number: number; // 1..total
  total: number;
  purchaseTotal: Cents; // valor total da compra
}

export interface Transaction {
  id: string;
  kind: TxKind;
  description: string;
  amount: Cents; // sempre positivo; o sinal vem do kind
  date: ISODate; // data da movimentação / competência
  dueDate: ISODate | null; // vencimento (contas a pagar/receber)
  status: TxStatus; // para itens de cartão é sempre "paid" (quem quita é a fatura)
  paidAt: ISODate | null; // data em que foi efetivamente pago/recebido
  accountId: string | null; // conta afetada (origem na transferência)
  toAccountId: string | null; // destino da transferência
  cardId: string | null;
  invoice: MonthKey | null; // fatura (mês de vencimento) para itens de cartão
  categoryId: string | null;
  paymentMethod: string;
  notes: string;
  tags: string[];
  installment: Installment | null;
  refundOf?: string | null; // estorno: groupId (ou id) da compra original
  recurrence?: { id: string; date: ISODate } | null; // gerado por uma recorrência (id + data da ocorrência)
  importKey?: string | null; // impressão digital da linha importada (evita importar duas vezes)
  debtId?: string | null; // pagamento de uma dívida (abate o saldo devedor quando pago)
  /** Aplicação/resgate de um investimento (transferência com um dos lados sendo o investimento). */
  investmentId?: string | null;
  /** Comprovantes (foto da nota, PDF); o arquivo fica no servidor. */
  attachments?: AttachmentMeta[];
  /** Dividido em categorias (2+ partes que somam `amount`). `categoryId` fica sendo a da maior parte. */
  splits?: Split[] | null;
  /** Ajuste de fatura (acerta o total sem lançar compra por compra). Sem categoria, não conta como gasto. */
  adjustment?: boolean;
  createdAt: string;
}

/** Parte de um lançamento dividido em categorias. */
export interface Split {
  categoryId: string | null;
  amount: Cents;
}

export type Frequency =
  | "weekly"
  | "biweekly"
  | "monthly"
  | "bimonthly"
  | "quarterly"
  | "semiannual"
  | "annual"
  | "custom";

/**
 * Regra de repetição. As ocorrências até o fim do mês atual viram lançamentos de verdade
 * (pendentes, para marcar como pagos). As seguintes são "virtuais": entram na projeção,
 * mas só viram lançamento quando o mês chega — assim mudar o valor não exige editar 50 lançamentos.
 */
export interface Recurrence {
  id: string;
  name: string;
  kind: "income" | "expense";
  amount: Cents;
  frequency: Frequency;
  custom: { every: number; unit: "days" | "months" } | null; // só para "custom"
  startDate: ISODate; // primeira cobrança (define o dia das seguintes)
  endDate: ISODate | null; // última cobrança possível
  since: ISODate; // ocorrências antes desta data não são geradas (ex.: data de criação)
  categoryId: string | null;
  /** Dividida em categorias (cada cobrança sai dividida igual). */
  splits?: Split[] | null;
  accountId: string | null;
  cardId: string | null; // assinatura no cartão
  isSubscription: boolean;
  active: boolean;
  skipped: ISODate[]; // ocorrências que o usuário excluiu (não regerar)
  paymentMethod: string;
  notes: string;
  tags: string[];
  createdAt: string;
}

/** Regra automática: condições (texto, sentido, valor, origem) → o que fazer. */
export interface Rule {
  id: string;
  name: string;
  terms: string[]; // palavras (sem acento, minúsculas); basta uma aparecer na descrição
  direction: "in" | "out" | "any";
  min: Cents | null; // valor absoluto mínimo
  max: Cents | null;
  sourceId: string | null; // "acc:<id>" / "card:<id>"; null = qualquer
  categoryId: string | null;
  rename: string | null;
  tags: string[];
  transferTo: string | null; // conta: vira transferência (só em extrato de conta)
  ignore: boolean; // importação: pular a linha
  active: boolean;
}

/** Plano do mês: quanto espera receber e quanto quer guardar (os limites ficam em Budget). */
export interface MonthPlan {
  month: MonthKey;
  income: Cents;
  save: Cents;
}

/** Limite de gasto de uma categoria-mãe num mês (subcategorias contam junto). */
export interface Budget {
  id: string;
  month: MonthKey;
  categoryId: string;
  amount: Cents;
}

export interface GoalEntry {
  id: string;
  kind: "deposit" | "withdraw";
  amount: Cents;
  date: ISODate;
  note: string;
  txId: string | null; // transferência real entre contas criada junto (se houve)
}

/**
 * Meta financeira. O valor guardado é: inicial + aportes - retiradas.
 * Se a meta tem uma conta associada (ex.: Reserva), um aporte "vindo de outra conta"
 * cria também uma transferência de verdade — assim o saldo das contas continua certo.
 */
export interface Goal {
  id: string;
  name: string;
  description: string;
  target: Cents;
  initial: Cents; // quanto já estava guardado ao criar
  targetDate: ISODate | null;
  accountId: string | null;
  icon: string;
  color: string;
  image: string | null; // data URL pequena (redimensionada no navegador)
  entries: GoalEntry[];
  archived: boolean;
  createdAt: ISODate;
}

export type DebtKind = "emprestimo" | "financiamento" | "cartao" | "cheque_especial" | "pessoa" | "acordo" | "outra";

/** "O banco diz que o saldo devedor em tal data é X": substitui a estimativa a partir dessa data. */
export interface DebtAdjustment {
  id: string;
  date: ISODate;
  balance: Cents;
  note: string;
}

/**
 * Dívida. O saldo devedor parte de `balance` em `balanceDate` (ou do último ajuste),
 * cresce com os juros do mês (se informados) e cai com cada pagamento pago ligado a ela:
 * lançamentos com `debtId` ou gerados pela recorrência da parcela (`recurrenceId`).
 */
export interface Debt {
  id: string;
  name: string;
  creditor: string;
  kind: DebtKind;
  color: string;
  icon: string;
  originalAmount: Cents | null; // valor contratado (para mostrar o progresso)
  balance: Cents; // saldo devedor em balanceDate
  balanceDate: ISODate;
  monthlyRate: number | null; // juros em % ao mês (ex.: 2.5)
  installment: Cents | null; // parcela mensal
  dueDay: number | null; // dia do vencimento da parcela
  installmentsLeft: number | null; // parcelas restantes (null = até quitar)
  accountId: string | null; // conta de onde sai o pagamento
  categoryId: string | null;
  recurrenceId: string | null; // recorrência que gera as parcelas
  adjustments: DebtAdjustment[];
  notes: string;
  archived: boolean;
  createdAt: ISODate;
}

export type InvestmentKind = "renda_fixa" | "tesouro" | "acoes" | "fiis" | "fundos" | "cripto" | "previdencia" | "outro";

/**
 * Movimento de um investimento:
 * - deposit:  aplicação (soma ao valor)
 * - withdraw: resgate (tira do valor)
 * - value:    "hoje vale X" — o valor de mercado informado pela pessoa (substitui a estimativa)
 */
export interface InvestmentEntry {
  id: string;
  kind: "deposit" | "withdraw" | "value";
  amount: Cents;
  date: ISODate;
  note: string;
  txId: string | null; // transferência real criada junto (aplicação saindo de uma conta / resgate voltando)
}

/**
 * Investimento. Valor atual = último valor informado + aplicações − resgates feitos depois dele.
 * Aplicado = aplicações − resgates. Rendimento = valor atual − aplicado.
 */
export interface Investment {
  id: string;
  name: string;
  kind: InvestmentKind;
  institution: string;
  maturity: ISODate | null; // vencimento (CDB, Tesouro…)
  notes: string;
  entries: InvestmentEntry[];
  archived: boolean;
  createdAt: ISODate;
}

/** Como ler um CSV/planilha de um banco (lembrado pelo cabeçalho do arquivo). */
export interface ImportProfile {
  date: number;
  description: number;
  description2?: number | null; // segunda coluna de texto (ex.: Inter: Histórico + Descrição)
  amount: number | null; // coluna única com sinal
  debit: number | null; // ou duas colunas
  credit: number | null;
  dateFormat: "dmy" | "ymd" | "mdy";
  positiveIsExpense: boolean; // ex.: CSV de cartão do Nubank (gasto vem positivo)
  /** Coluna que diz se a linha é da conta ou do cartão (arquivos que juntam os dois, ex.: exportação do BB). */
  origin?: number | null;
  /** Coluna com a quantidade de parcelas de uma compra cujo valor é o TOTAL (ex.: exportação do BB). */
  installments?: number | null;
}

export type WidgetId =
  | "summary"
  | "forecast"
  | "accounts"
  | "cards"
  | "categories"
  | "upcoming"
  | "evolution"
  | "subscriptions"
  | "budgets"
  | "goals"
  | "debts"
  | "investments";

export interface Settings {
  theme: "light" | "dark" | "system";
  /** Tema de cores (chave de THEMES em ui/themes.ts). */
  palette: string;
  accent: string; // chave de ACCENTS
  widgets: { id: WidgetId; visible: boolean }[];
  hideValues: boolean;
  userName: string;
  importProfiles?: Record<string, ImportProfile>; // mapeamento de colunas lembrado por formato de arquivo
  /** Lembretes do bot do Telegram: aviso da manhã e resumo de segunda-feira. */
  reminders?: { daily: boolean; weekly: boolean };
  /** Sugestões descartadas: "sub:<lojista>|<frequência>" (não é assinatura) e "price:<recorrência>:<valor>" (aviso de preço). */
  dismissedDetections?: string[];
  /** Filtros salvos da tela de Lançamentos. */
  savedFilters?: { id: string; name: string; filter: import("./txfilter").TxFilter }[];
}

export interface AppState {
  schemaVersion: number;
  isDemo: boolean; // true = dados de exemplo (sinalizado em toda a interface)
  accounts: Account[];
  cards: Card[];
  categories: Category[];
  transactions: Transaction[];
  recurrences: Recurrence[];
  budgets: Budget[];
  goals: Goal[];
  debts: Debt[];
  investments: Investment[];
  /** Planejamento de cada mês (renda esperada e quanto guardar). */
  plans?: MonthPlan[];
  /** Regras automáticas (categoria, nome, tags, transferência) — a primeira que combina vence. */
  rules?: Rule[];
  settings: Settings;
}
