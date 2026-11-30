import React, { createContext, useCallback, useContext, useRef, useState } from "react";
import { Button, Modal } from "./components/kit";
import type { InboxDraft } from "../domain/inbox";

export interface TxFormOpts {
  txId?: string; // edição
  kind?: "expense" | "income" | "transfer";
  accountId?: string;
  cardId?: string;
  date?: string; // data inicial do formulário (ex.: dia escolhido no calendário)
  /** revisar um item da caixa de entrada: formulário vem preenchido com o que a IA leu */
  inbox?: { id: string; draft: InboxDraft; onSaved: () => void };
}

export interface ConfirmOpts {
  title: string;
  text: React.ReactNode;
  confirmLabel?: string;
  danger?: boolean;
}

interface UI {
  openTx: (o?: TxFormOpts) => void;
  openPay: (cardId: string, invoice: string) => void;
  confirm: (o: ConfirmOpts) => Promise<boolean>;
  txForm: TxFormOpts | null;
  closeTx: () => void;
  pay: { cardId: string; invoice: string } | null;
  closePay: () => void;
}

const UIContext = createContext<UI | null>(null);

export function UIProvider({ children }: { children: React.ReactNode }) {
  const [txForm, setTxForm] = useState<TxFormOpts | null>(null);
  const [pay, setPay] = useState<{ cardId: string; invoice: string } | null>(null);
  const [dialog, setDialog] = useState<ConfirmOpts | null>(null);
  const resolver = useRef<(v: boolean) => void>(() => {});

  const confirm = useCallback((o: ConfirmOpts) => new Promise<boolean>((res) => {
    resolver.current = res;
    setDialog(o);
  }), []);
  const close = (v: boolean) => { resolver.current(v); setDialog(null); };

  return (
    <UIContext.Provider value={{
      openTx: (o = {}) => setTxForm(o), closeTx: () => setTxForm(null), txForm,
      openPay: (cardId, invoice) => setPay({ cardId, invoice }), closePay: () => setPay(null), pay,
      confirm,
    }}>
      {children}
      {dialog && (
        <Modal title={dialog.title} onClose={() => close(false)} footer={<>
          <Button onClick={() => close(false)}>Cancelar</Button>
          <Button variant={dialog.danger ? "danger" : "primary"} onClick={() => close(true)}>{dialog.confirmLabel ?? "Confirmar"}</Button>
        </>}>
          <div className="confirm-text">{dialog.text}</div>
        </Modal>
      )}
    </UIContext.Provider>
  );
}

export function useUI() {
  const c = useContext(UIContext);
  if (!c) throw new Error("useUI fora do UIProvider");
  return c;
}
