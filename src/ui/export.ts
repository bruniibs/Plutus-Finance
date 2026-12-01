import type { AppState, Transaction } from "../domain/types";
import { formatDate } from "../domain/dates";
import { centsToInput } from "../domain/money";

const KIND: Record<Transaction["kind"], string> = {
  income: "Receita", expense: "Despesa", transfer: "Transferência", card_payment: "Pagamento de fatura", refund: "Estorno",
};

/** CSV com ; (padrão do Excel em português) e vírgula decimal. */
export function toCSV(state: AppState, txs: Transaction[]): string {
  const name = (list: { id: string; name: string }[], id: string | null) => list.find((x) => x.id === id)?.name ?? "";
  const esc = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const head = ["Data", "Tipo", "Descrição", "Valor", "Categoria", "Conta", "Conta destino", "Cartão", "Fatura", "Parcela", "Situação", "Vencimento", "Pago em", "Forma de pagamento", "Tags", "Observações"];
  const rows = txs.map((t) => [
    formatDate(t.date), KIND[t.kind], t.description, centsToInput(t.amount),
    t.splits && t.splits.length > 1 ? t.splits.map((p) => `${name(state.categories, p.categoryId) || "Sem categoria"} (${centsToInput(p.amount)})`).join(" + ") : name(state.categories, t.categoryId),
    name(state.accounts, t.accountId), name(state.accounts, t.toAccountId), name(state.cards, t.cardId), t.invoice ?? "",
    t.installment ? `${t.installment.number}/${t.installment.total}` : "", t.status === "paid" ? "Pago" : "Pendente",
    formatDate(t.dueDate), formatDate(t.paidAt), t.paymentMethod, t.tags.join(", "), t.notes,
  ].map((v) => esc(String(v))).join(";"));
  return "﻿" + [head.join(";"), ...rows].join("\n");
}

export function downloadText(filename: string, text: string, type = "text/csv;charset=utf-8") {
  try {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch {
    /* alguns ambientes bloqueiam downloads */
  }
}
