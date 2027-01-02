// Lembretes do bot do Telegram: o aviso da manhã (o que vence hoje/amanhã, faturas, orçamentos)
// e o resumo semanal. Funções puras: recebem o estado e o "hoje" e devolvem o texto.
import type { AppState, Cents, ISODate } from "./types";
import { addDays, formatDate, monthKey, parseISO } from "./dates";
import { formatBRL } from "./money";
import { effectiveStatus, expenseValue, availableTotal, isCardItem } from "./ledger";
import { currentInvoice, invoiceDates, invoiceKeysForCard, summarizeInvoice } from "./invoices";
import { virtualOccurrences } from "./recurrence";
import { budgetRows, rootOf } from "./budget";
import { categoryParts } from "./splits";
import { projectCashflow } from "./cashflow";
import { portfolio } from "./investments";
import { detectSubscriptions, priceAlerts } from "./subscriptions";

export interface ReminderPrefs { daily: boolean; weekly: boolean }
export const DEFAULT_REMINDERS: ReminderPrefs = { daily: true, weekly: true };

const when = (d: ISODate, today: ISODate) => (d === today ? "hoje" : d === addDays(today, 1) ? "amanhã" : formatDate(d).slice(0, 5));

export interface BudgetAlert { key: string; line: string }

export interface DailyReminder {
  bills: string[]; // contas a pagar/receber hoje e amanhã
  overdue: { count: number; total: Cents };
  invoices: string[]; // faturas fechando ou vencendo
  budgets: BudgetAlert[]; // avisos que saem uma vez só: orçamento em 80%/estourado, assinatura mais cara
}

export function dailyReminder(s: AppState, today: ISODate): DailyReminder {
  const tomorrow = addDays(today, 1);
  const soon = (d: ISODate) => d === today || d === tomorrow;
  const bills: { date: ISODate; line: string }[] = [];
  let overdueCount = 0, overdueTotal = 0;

  for (const t of s.transactions) {
    if (t.cardId || t.status === "paid" || (t.kind !== "expense" && t.kind !== "income")) continue;
    const due = t.dueDate ?? t.date;
    if (effectiveStatus(t, today) === "overdue") {
      if (t.kind === "expense") { overdueCount++; overdueTotal += t.amount; }
      continue;
    }
    if (soon(due)) bills.push({ date: due, line: `${t.kind === "income" ? "💰 Receber" : "🧾 Pagar"} ${when(due, today)}: ${t.description} — ${formatBRL(t.amount)}` });
  }
  for (const v of virtualOccurrences(s, today, tomorrow)) {
    const r = v.recurrence;
    if (r.cardId) continue; // cobrança no cartão sai na fatura
    bills.push({ date: v.date, line: `${r.kind === "income" ? "💰 Receber" : "🧾 Pagar"} ${when(v.date, today)}: ${r.name} — ${formatBRL(r.amount)}` });
  }

  const invoices: string[] = [];
  for (const card of s.cards.filter((c) => !c.archived)) {
    const name = card.nickname || card.name;
    const cur = currentInvoice(card, today);
    const d = invoiceDates(card, cur);
    if (soon(d.closingDate)) {
      const inv = summarizeInvoice(card, cur, s.transactions, today);
      if (inv.total > 0) invoices.push(`💳 Fatura do ${name} fecha ${when(d.closingDate, today)} — ${formatBRL(inv.total)} até agora (vence ${formatDate(d.dueDate).slice(0, 5)})`);
    }
    for (const k of invoiceKeysForCard(card, s.transactions, today)) {
      const inv = summarizeInvoice(card, k, s.transactions, today);
      if (inv.remaining > 0 && soon(inv.dueDate) && today >= inv.closingDate)
        invoices.push(`💳 Fatura do ${name} vence ${when(inv.dueDate, today)} — ${formatBRL(inv.remaining)} em aberto`);
    }
  }

  const month = monthKey(today);
  const budgets: BudgetAlert[] = [];
  for (const b of budgetRows(s, month, today)) {
    if (b.pct >= 1) budgets.push({ key: `budget:${month}:${b.category.id}:over`, line: `🚨 Orçamento de ${b.category.name} estourou: ${formatBRL(b.done)} de ${formatBRL(b.limit)}` });
    else if (b.pct >= 0.8) budgets.push({ key: `budget:${month}:${b.category.id}:warn`, line: `⚠️ Orçamento de ${b.category.name} em ${Math.round(b.pct * 100)}%: restam ${formatBRL(b.remaining)}` });
  }

  // assinatura cobrada mais cara nos últimos 3 dias (cada preço novo avisa uma vez)
  const recent = addDays(today, -3);
  for (const a of priceAlerts(s, today)) if (a.date >= recent)
    budgets.push({ key: a.key, line: `📈 ${a.name} ficou mais cara: ${formatBRL(a.from)} → ${formatBRL(a.to)}. Atualize o valor em Recorrências.` });
  for (const d of detectSubscriptions(s, today)) if (d.priceChange && d.priceChange.date >= recent)
    budgets.push({ key: `price:sub:${d.key}:${d.priceChange.to}`, line: `📈 ${d.name} ficou mais cara: ${formatBRL(d.priceChange.from)} → ${formatBRL(d.priceChange.to)}` });

  bills.sort((a, b) => a.date.localeCompare(b.date));
  return { bills: bills.map((b) => b.line), overdue: { count: overdueCount, total: overdueTotal }, invoices, budgets };
}

/** Texto do aviso da manhã, ou null se não há nada a dizer. `budgets` já vem filtrado (só os que ainda não avisou). */
export function dailyText(r: DailyReminder, budgets: BudgetAlert[] = r.budgets): string | null {
  const parts: string[] = [];
  if (r.bills.length) parts.push(r.bills.join("\n"));
  if (r.overdue.count) parts.push(`⏰ ${r.overdue.count === 1 ? "1 conta atrasada" : `${r.overdue.count} contas atrasadas`} — ${formatBRL(r.overdue.total)}. Se já pagou, marque como paga no Plutus.`);
  if (r.invoices.length) parts.push(r.invoices.join("\n"));
  if (budgets.length) parts.push(budgets.map((b) => b.line).join("\n"));
  if (!parts.length) return null;
  return `☀️ Bom dia! Para hoje:\n\n${parts.join("\n\n")}`;
}

/** Resumo dos 7 dias anteriores + como o mês está indo. */
export function weeklyText(s: AppState, today: ISODate): string {
  const from = addDays(today, -7), to = addDays(today, -1);
  let spent = 0, received = 0;
  const byCat = new Map<string, Cents>();
  for (const t of s.transactions) {
    if (t.date < from || t.date > to) continue;
    if (t.kind === "income" && t.status === "paid") received += t.amount;
    const v = expenseValue(t);
    if (!v || (!isCardItem(t) && t.status !== "paid")) continue;
    spent += v;
    for (const p of categoryParts(t, v)) {
      const name = rootOf(s.categories, p.categoryId)?.name ?? "Sem categoria";
      byCat.set(name, (byCat.get(name) ?? 0) + p.value);
    }
  }
  const top = [...byCat.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const lines = [`📊 Sua semana (${formatDate(from).slice(0, 5)} a ${formatDate(to).slice(0, 5)})`, ""];
  lines.push(`Saiu: ${formatBRL(spent)}${received ? ` · Entrou: ${formatBRL(received)}` : ""}`);
  if (top.length) lines.push(`Onde mais gastou: ${top.map(([n, v]) => `${n} ${formatBRL(v)}`).join(", ")}`);

  const month = monthKey(today);
  const rows = budgetRows(s, month, today);
  const over = rows.filter((b) => b.pct >= 1).length, warn = rows.filter((b) => b.pct >= 0.8 && b.pct < 1).length;
  if (rows.length) lines.push(over || warn ? `Orçamentos: ${[over && `${over} estourado${over > 1 ? "s" : ""}`, warn && `${warn} acima de 80%`].filter(Boolean).join(", ")}` : "Orçamentos: todos dentro do limite ✅");

  const { y, m } = parseISO(today);
  const endOfMonth = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  if (s.accounts.some((a) => a.includeInTotal && !a.archived)) {
    const cf = projectCashflow(s, today, endOfMonth);
    lines.push(`Disponível hoje: ${formatBRL(availableTotal(s))} · previsto no fim do mês: ${formatBRL(cf.end)}`);
  }
  const next7 = projectCashflow(s, today, addDays(today, 7));
  if (next7.committed) lines.push(`A pagar nos próximos 7 dias: ${formatBRL(next7.committed)}`);

  const pf = portfolio(s.investments ?? [], today);
  if (pf.rows.length) {
    lines.push(`Investimentos: ${formatBRL(pf.value)}${pf.stale ? ` (${pf.stale} sem atualizar há mais de 45 dias — mande o valor aqui que eu atualizo)` : ""}`);
  }
  return lines.join("\n");
}
