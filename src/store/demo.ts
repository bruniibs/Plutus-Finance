/**
 * DADOS DE EXEMPLO — fictícios, só para explorar o app.
 * Quando carregados, o estado fica marcado com isDemo = true e a interface
 * mostra um aviso permanente até o usuário apagar ou começar do zero.
 * Tudo é gerado com as MESMAS ações do app, então respeita as mesmas regras.
 */
import type { AppState, Category, ISODate } from "../domain/types";
import { addMonthsToKey, clampDay, monthKey, parseMonth } from "../domain/dates";
import { summarizeInvoice } from "../domain/invoices";
import { emptyState, uid } from "./defaults";
import { syncRecurrences } from "../domain/recurrence";
import { addGoalEntry, addInvestmentEntry, registerDebtPayment, saveDebt, saveGoal, saveInvestment, type DebtInput, type GoalInput, type InvestmentInput, payInvoice, setBudget, saveAccount, saveCard, saveCardPurchase, saveRecurrence, saveTransaction, type RecurrenceInput, type TxInput } from "./actions";

export function buildDemo(today: ISODate): AppState {
  let s = emptyState();
  s.isDemo = true;
  const cat = (name: string): string | null => s.categories.find((c: Category) => c.name === name)?.id ?? null;

  const main = uid(), wallet = uid(), reserve = uid();
  s = saveAccount(s, { id: main, name: "Conta principal", institution: "Banco Aurora", type: "digital", initialBalance: 98000, color: "#5b6cff", icon: "landmark", includeInTotal: true, archived: false });
  s = saveAccount(s, { id: wallet, name: "Carteira", institution: "", type: "carteira", initialBalance: 32000, color: "#f2b84b", icon: "wallet", includeInTotal: true, archived: false });
  s = saveAccount(s, { id: reserve, name: "Reserva de emergência", institution: "Caixinha Aurora", type: "reserva", initialBalance: 150000, color: "#3fbf9f", icon: "shield", includeInTotal: false, archived: false });

  const c1 = uid(), c2 = uid();
  s = saveCard(s, { id: c1, name: "Aurora Platinum", nickname: "Aurora", institution: "Banco Aurora", brand: "Mastercard", limit: 500000, closingDay: 3, dueDay: 10, color: "#8b74f0", paymentAccountId: main, archived: false });
  s = saveCard(s, { id: c2, name: "Lis Card", nickname: "Lis", institution: "Lis", brand: "Visa", limit: 120000, closingDay: 22, dueDay: 2, color: "#2f3a56", paymentAccountId: main, archived: false });

  const base = (over: Partial<TxInput>): TxInput => ({
    kind: "expense", description: "", amount: 0, date: today, dueDate: null, status: "paid",
    accountId: main, toAccountId: null, categoryId: null, paymentMethod: "Pix", notes: "", tags: [], ...over,
  });
  const curKey = monthKey(today);
  const dayIn = (key: string, d: number) => { const { y, m } = parseMonth(key); return clampDay(y, m, d); };
  const first = addMonthsToKey(curKey, -5);
  const rec = (over: Partial<RecurrenceInput>) => {
    s = saveRecurrence(s, {
      name: "", kind: "expense", amount: 0, frequency: "monthly", custom: null, startDate: today, endDate: null, categoryId: null,
      accountId: main, cardId: null, isSubscription: false, active: true, paymentMethod: "Pix", notes: "", tags: [], backfillPaid: true, ...over,
    }, today);
  };
  const d0 = (d: number) => { const { y, m } = parseMonth(first); return clampDay(y, m, d); };
  // Contas fixas e assinaturas viram recorrências (as passadas já entram como pagas)
  rec({ name: "Salário", kind: "income", amount: 260000, startDate: d0(5), categoryId: cat("Salário") });
  rec({ name: "Adiantamento", kind: "income", amount: 80000, startDate: d0(20), categoryId: cat("Adiantamento") });
  rec({ name: "Mensalidade faculdade", amount: 54900, startDate: d0(10), categoryId: cat("Mensalidade"), paymentMethod: "Boleto" });
  rec({ name: "Internet", amount: 9990, startDate: d0(15), categoryId: cat("Internet"), paymentMethod: "Débito automático" });
  rec({ name: "Celular", amount: 4500, startDate: d0(18), categoryId: cat("Celular") });
  rec({ name: "Divisão das contas de casa", amount: 45000, startDate: d0(12), categoryId: cat("Moradia") });
  rec({ name: "Academia", amount: 8990, startDate: d0(7), categoryId: cat("Academia"), isSubscription: true });
  rec({ name: "Streaming de música", amount: 2190, startDate: d0(4), categoryId: cat("Streaming"), accountId: null, cardId: c1, isSubscription: true });
  rec({ name: "Streaming de vídeo", amount: 3990, startDate: d0(4), categoryId: cat("Streaming"), accountId: null, cardId: c1, isSubscription: true });
  rec({ name: "Armazenamento na nuvem", amount: 11990, frequency: "annual", startDate: dayIn(addMonthsToKey(curKey, 1), 8), categoryId: cat("Aplicativos"), accountId: null, cardId: c2, isSubscription: true, backfillPaid: false });

  // 5 meses passados + mês atual + próximo
  // Metas: a reserva usa a conta "Reserva" (aportes viram transferências de verdade);
  // a viagem é só um controle de quanto está separado, sem conta própria.
  const goal = (g: Partial<GoalInput>) => {
    s = saveGoal(s, { name: "", description: "", target: 0, initial: 0, targetDate: null, accountId: null, icon: "star", color: "#5b6cff", image: null, ...g }, dayIn(first, 1));
    return s.goals[s.goals.length - 1].id;
  };
  const goalReserve = goal({ name: "Reserva de emergência", description: "6 meses de gastos essenciais", target: 600000, initial: 150000, accountId: reserve, icon: "shield", color: "#3fbf9f", targetDate: dayIn(addMonthsToKey(curKey, 18), 1) });
  const goalTrip = goal({ name: "Viagem para o Japão", description: "Passagem + 15 dias", target: 1500000, initial: 0, icon: "plane", color: "#ec6b8f", targetDate: dayIn(addMonthsToKey(curKey, 30), 1) });
  goal({ name: "Monitor novo", description: "Para desenho e estudo", target: 120000, initial: 120000, icon: "cpu", color: "#8b74f0" });

  for (let i = -5; i <= 1; i++) {
    const key = addMonthsToKey(curKey, i);
    const st = (d: ISODate) => (d < today ? "paid" : "pending") as TxInput["status"];
    const add = (over: Partial<TxInput>) => { const d = over.date!; s = saveTransaction(s, base({ status: st(d), dueDate: d, ...over })); };

    if (i % 2 === 0) add({ kind: "income", description: "Commission de ilustração", amount: 25000 + (i + 5) * 3000, date: dayIn(key, 14), categoryId: cat("Freelance"), tags: ["freela"] });
    if (i < 1) {
      add({ description: "Mercado", amount: 21000 + ((i + 5) % 3) * 4500, date: dayIn(key, 9), categoryId: cat("Mercado"), paymentMethod: "Débito" });
      add({ description: "Feira", amount: 4200, date: dayIn(key, 23), categoryId: cat("Mercado"), accountId: wallet, paymentMethod: "Dinheiro" });
      add({ description: "Recarga bilhete", amount: 12000, date: dayIn(key, 2), categoryId: cat("Ônibus e metrô") });
      if (dayIn(key, 6) <= today) s = addGoalEntry(s, goalReserve, { kind: "deposit", amount: 20000, date: dayIn(key, 6), note: "", otherAccountId: main });
      if (i % 2 === 0 && dayIn(key, 21) <= today) s = addGoalEntry(s, goalTrip, { kind: "deposit", amount: 15000, date: dayIn(key, 21), note: "", otherAccountId: null });
    }
    const purchase = (d: number, description: string, amount: number, catName: string, card = c1, n = 1) => {
      const date = dayIn(key, d);
      if (date <= today) s = saveCardPurchase(s, { description, amount, date, installments: n, cardId: card, categoryId: cat(catName), notes: "", tags: [], firstInvoice: null });
    };
    purchase(12, "Delivery", 4700 + (i + 5) * 600, "Delivery");
    purchase(16, "Restaurante com amigas", 8900, "Restaurante", c2);
    purchase(19, i % 2 ? "Cinema" : "Show", i % 2 ? 6400 : 18000, "Eventos", c1);
    purchase(21, "Farmácia", 5600 + (i + 5) * 900, "Farmácia", c2);
    purchase(25, "App de transporte", 3200, "App de transporte", c2);
    if (i === -4) purchase(18, "Notebook novo", 360000, "Equipamentos", c1, 10);
    if (i === -2) purchase(8, "Tênis", 42000, "Roupas", c2, 3);
    if (i === -1) purchase(27, "Mesa digitalizadora", 89000, "Equipamentos", c1, 5);
    if (i === 0) purchase(1, "Skincare", 15800, "Cuidados pessoais", c2, 2);
  }

  // Dívidas: as parcelas são recorrências; as já vencidas entram como pagas
  const debt = (d: Partial<DebtInput>) => {
    s = saveDebt(s, {
      name: "", creditor: "", kind: "emprestimo", color: "#b4532f", icon: "landmark", originalAmount: null, balance: 0, balanceDate: today,
      monthlyRate: null, installment: null, dueDay: null, installmentsLeft: null, accountId: main, categoryId: null, notes: "", ...d,
    }, today);
    const created = s.debts[s.debts.length - 1];
    if (created.recurrenceId) {
      const recId = created.recurrenceId;
      s = { ...s, recurrences: s.recurrences.map((r) => (r.id === recId ? { ...r, since: r.startDate } : r)) };
      s = syncRecurrences(s, today, uid);
      s = { ...s, transactions: s.transactions.map((t) => (t.recurrence?.id === recId && t.date < today ? { ...t, status: "paid", paidAt: t.date } : t)) };
    }
    return created.id;
  };
  debt({ name: "Empréstimo pessoal", creditor: "Banco Aurora", originalAmount: 800000, balance: 640000, balanceDate: d0(1), monthlyRate: 3.2, installment: 42000, dueDay: 15, installmentsLeft: 24, color: "#b4532f", icon: "landmark" });
  debt({ name: "Parcelamento da fatura", creditor: "Lis", kind: "cartao", balance: 180000, balanceDate: dayIn(addMonthsToKey(curKey, -2), 1), monthlyRate: 8.9, installment: 30000, dueDay: 2, color: "#2f3a56", icon: "card", notes: "Fatura de agosto parcelada no app" });
  const mom = debt({ name: "Dinheiro da mãe", creditor: "Mãe", kind: "pessoa", originalAmount: 200000, balance: 200000, balanceDate: d0(1), color: "#ec6b8f", icon: "hand-coins", notes: "Sem pressa, sem juros" });
  for (const [k, amount] of [[-3, 30000], [-1, 20000]] as const) s = registerDebtPayment(s, mom, { amount, date: dayIn(addMonthsToKey(curKey, k), 20), accountId: main, note: "" }, today);

  // Investimentos: valor informado todo mês (o de ações está desatualizado de propósito)
  const invest = (input: Omit<InvestmentInput, "notes" | "maturity"> & Partial<InvestmentInput>, monthly: { rate: number; deposit?: number; stopAt?: number }) => {
    s = saveInvestment(s, { notes: "", maturity: null, ...input }, today);
    const inv = s.investments[s.investments.length - 1];
    let value = input.startAmount ?? 0;
    for (let i = 1; i <= 5; i++) {
      if (monthly.stopAt != null && i > monthly.stopAt) break;
      const key = addMonthsToKey(first, i);
      if (monthly.deposit && dayIn(key, 6) <= today) {
        s = addInvestmentEntry(s, inv.id, { kind: "deposit", amount: monthly.deposit, date: dayIn(key, 6), note: "", accountId: i === 5 ? main : null });
        value += monthly.deposit;
      }
      value = Math.round(value * (1 + monthly.rate * (i % 3 === 0 && monthly.rate > 0.02 ? -0.6 : 1)));
      if (dayIn(key, 1) <= today) s = addInvestmentEntry(s, inv.id, { kind: "value", amount: value, date: dayIn(key, 1), note: "", accountId: null });
    }
  };
  invest({ name: "Tesouro Selic 2029", kind: "tesouro", institution: "Tesouro Direto", maturity: `${Number(curKey.slice(0, 4)) + 3}-03-01`, startAmount: 300000, startDate: d0(2) }, { rate: 0.0085, deposit: 15000 });
  invest({ name: "CDB 110% do CDI", kind: "renda_fixa", institution: "Banco Aurora", startAmount: 150000, startDate: d0(3), notes: "Liquidez diária" }, { rate: 0.0095 });
  invest({ name: "Carteira de ações", kind: "acoes", institution: "Corretora Horizonte", startAmount: 80000, startDate: d0(8) }, { rate: 0.035, stopAt: 3 });
  invest({ name: "Carteira de FIIs", kind: "fiis", institution: "Corretora Horizonte", startAmount: 50000, startDate: d0(9) }, { rate: 0.008, deposit: 5000 });

  // Orçamentos de exemplo: valem do primeiro mês até o próximo
  for (const [name, amount] of [["Alimentação", 55000], ["Transporte", 20000], ["Lazer", 25000], ["Compras", 30000], ["Assinaturas", 15000], ["Saúde", 15000], ["Tecnologia", 40000]] as const) {
    const id = cat(name);
    if (id) s = setBudget(s, first, id, amount, 6);
  }

  // Faturas vencidas: pagas integralmente com a conta principal
  for (const card of s.cards) {
    const keys = [...new Set(s.transactions.filter((t) => t.cardId === card.id).map((t) => t.invoice!))].sort();
    for (const key of keys) {
      const inv = summarizeInvoice(card, key, s.transactions, today);
      if (inv.dueDate < today && inv.remaining > 0)
        s = payInvoice(s, { cardId: card.id, invoice: key, amount: inv.remaining, accountId: main, date: inv.dueDate }, today);
    }
  }
  return s;
}
