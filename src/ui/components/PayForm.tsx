import React, { useState } from "react";
import { formatDate, formatMonth } from "../../domain/dates";
import { formatBRL } from "../../domain/money";
import { summarizeInvoice } from "../../domain/invoices";
import { balancesById } from "../../domain/ledger";
import * as A from "../../store/actions";
import { useApp } from "../../store/store";
import { useUI } from "../ui";
import { Button, Field, Modal, MoneyInput, Segmented } from "./kit";
import { SourceSelect } from "./pickers";

export function PayForm() {
  const { state, run, today } = useApp();
  const ui = useUI();
  const { cardId, invoice } = ui.pay!;
  const card = state.cards.find((c) => c.id === cardId)!;
  const inv = summarizeInvoice(card, invoice, state.transactions, today);
  const accounts = state.accounts.filter((a) => !a.archived);
  const bal = balancesById(state);
  const [mode, setMode] = useState<"total" | "partial">("total");
  const [amount, setAmount] = useState<number | null>(inv.remaining);
  const [accountId, setAccountId] = useState(card.paymentAccountId && accounts.some((a) => a.id === card.paymentAccountId) ? card.paymentAccountId : accounts[0]?.id ?? "");
  const [date, setDate] = useState(today);
  const value = mode === "total" ? inv.remaining : amount ?? 0;
  const after = (bal[accountId] ?? 0) - value;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (run((s) => A.payInvoice(s, { cardId, invoice, amount: value, accountId, date }, today), "Pagamento registrado. Limite liberado.", { undoable: true })) ui.closePay();
  };

  return (
    <Modal title={`Pagar fatura de ${formatMonth(invoice)}`} onClose={ui.closePay} footer={<>
      <Button onClick={ui.closePay}>Cancelar</Button>
      <Button variant="primary" type="submit" form="payform">Registrar pagamento</Button>
    </>}>
      <form id="payform" onSubmit={submit} className="stackf">
        <div className="pay-sum">
          <div><small>Total</small><b>{formatBRL(inv.total)}</b></div>
          <div><small>Já pago</small><b>{formatBRL(inv.paid)}</b></div>
          <div><small>Restante</small><b className="t-out">{formatBRL(inv.remaining)}</b></div>
          <div><small>Vence</small><b>{formatDate(inv.dueDate)}</b></div>
        </div>
        <Segmented label="Valor" value={mode} onChange={setMode} options={[{ value: "total", label: "Pagar tudo" }, { value: "partial", label: "Pagar parte" }]} />
        {mode === "partial" && <Field label="Valor do pagamento">{(id) => <MoneyInput id={id} value={amount} onChange={setAmount} />}</Field>}
        <div className="grid2">
          <Field label="Pagar com a conta" hint={accountId ? <>Saldo depois: <b className={after < 0 ? "t-out" : ""}>{formatBRL(after)}</b></> : undefined}>{(id) => (
            <SourceSelect id={id} rawAccounts value={accountId} accounts={accounts} balances={bal} onChange={(v) => v && setAccountId(v)} />
          )}</Field>
          <Field label="Data do pagamento">{(id) => <input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        </div>
        <p className="hint">O pagamento sai da conta e libera o limite do cartão. Ele não entra como despesa nos relatórios — as despesas são as próprias compras.</p>
      </form>
    </Modal>
  );
}
