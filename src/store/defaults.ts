import type { AppState, Category, Settings, WidgetId } from "../domain/types";

export const SCHEMA_VERSION = 1;

export const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

/** Cores de destaque disponíveis (personalização). */
export const ACCENTS: Record<string, { name: string; light: string; dark: string }> = {
  azul: { name: "Azul", light: "#3f5bd9", dark: "#8ea2ff" },
  lavanda: { name: "Lavanda", light: "#7457d6", dark: "#b6a4ff" },
  ceu: { name: "Céu", light: "#1b75a9", dark: "#7cc6f0" },
  menta: { name: "Menta", light: "#147d67", dark: "#6fd6bd" },
  rosa: { name: "Rosa", light: "#c2477e", dark: "#f29ac1" },
  grafite: { name: "Grafite", light: "#3d4256", dark: "#c3c8da" },
  terracota: { name: "Terracota", light: "#b4532f", dark: "#f0a07c" },
};

/** Cores para contas, cartões e categorias. */
export const SWATCHES = [
  "#5b6cff", "#8b74f0", "#4aa8e8", "#3fbf9f", "#7bc96f", "#f2b84b",
  "#f08a5d", "#ec6b8f", "#c56cd6", "#6b7a99", "#2f3a56", "#a8b4d6",
];

export const WIDGET_LABELS: Record<WidgetId, string> = {
  summary: "Resumo do mês",
  forecast: "Saldo projetado",
  accounts: "Contas",
  cards: "Cartões",
  categories: "Gastos por categoria",
  upcoming: "Próximos acontecimentos",
  evolution: "Evolução mensal",
  subscriptions: "Assinaturas",
  budgets: "Orçamentos",
  goals: "Metas",
  debts: "Dívidas",
  investments: "Investimentos",
};

export const defaultSettings = (): Settings => ({
  theme: "system",
  palette: "classico",
  accent: "azul",
  widgets: (["summary", "forecast", "upcoming", "budgets", "goals", "cards", "categories", "subscriptions", "accounts", "evolution", "debts", "investments"] as WidgetId[]).map((id) => ({ id, visible: true })),
  hideValues: false,
  userName: "",
  reminders: { daily: true, weekly: true },
});

type Seed = [name: string, icon: string, color: string, subs?: string[]];

const INCOME: Seed[] = [
  ["Salário", "briefcase", "#3fbf9f"],
  ["Adiantamento", "hand-coins", "#7bc96f"],
  ["Freelance", "laptop", "#4aa8e8"],
  ["Investimentos", "trending-up", "#5b6cff"],
  ["Reembolsos", "rotate-ccw", "#8b74f0"],
  ["Outras receitas", "plus", "#6b7a99"],
];

const EXPENSE: Seed[] = [
  ["Alimentação", "utensils", "#f08a5d", ["Mercado", "Restaurante", "Delivery", "Lanches"]],
  ["Moradia", "home", "#8b74f0", ["Aluguel", "Condomínio", "Manutenção"]],
  ["Transporte", "bus", "#4aa8e8", ["Ônibus e metrô", "App de transporte", "Combustível"]],
  ["Saúde", "heart-pulse", "#ec6b8f", ["Farmácia", "Consultas", "Exames"]],
  ["Educação", "book-open", "#5b6cff", ["Cursos", "Livros"]],
  ["Faculdade", "graduation-cap", "#3f5bd9", ["Mensalidade", "Material"]],
  ["Lazer", "gamepad", "#c56cd6", ["Passeios", "Jogos", "Eventos"]],
  ["Compras", "shopping-bag", "#f2b84b", ["Roupas", "Casa", "Presentes"]],
  ["Assinaturas", "repeat", "#7457d6", ["Streaming", "Aplicativos"]],
  ["Tecnologia", "cpu", "#2f3a56", ["Equipamentos", "Software"]],
  ["Cuidados pessoais", "sparkles", "#f29ac1"],
  ["Academia", "dumbbell", "#3fbf9f"],
  ["Pets", "paw", "#a0785a"],
  ["Contas e serviços", "receipt", "#6b7a99", ["Energia", "Água", "Internet", "Celular"]],
  ["Dívidas", "landmark", "#b4532f"],
  ["Outras despesas", "more", "#a8b4d6"],
];

export function defaultCategories(): Category[] {
  const out: Category[] = [];
  const add = (seeds: Seed[], kind: Category["kind"]) =>
    seeds.forEach(([name, icon, color, subs], i) => {
      const id = uid();
      out.push({ id, name, kind, color, icon, parentId: null, order: i });
      subs?.forEach((s, j) => out.push({ id: uid(), name: s, kind, color, icon, parentId: id, order: j }));
    });
  add(INCOME, "income");
  add(EXPENSE, "expense");
  return out;
}

export function emptyState(): AppState {
  return {
    schemaVersion: SCHEMA_VERSION,
    isDemo: false,
    accounts: [],
    cards: [],
    categories: defaultCategories(),
    transactions: [],
    recurrences: [],
    budgets: [],
    goals: [],
    debts: [],
    investments: [],
    settings: defaultSettings(),
  };
}

export const ACCOUNT_TYPE_LABEL: Record<string, string> = {
  corrente: "Conta corrente",
  poupanca: "Poupança",
  carteira: "Carteira física",
  digital: "Conta digital",
  investimento: "Investimentos",
  reserva: "Reserva de emergência",
  outra: "Outra",
};

export const PAYMENT_METHODS = ["Pix", "Débito", "Dinheiro", "Boleto", "Crédito", "Transferência", "Débito automático"];
