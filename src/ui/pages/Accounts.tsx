import React, { useState } from "react";
import { LuArchive, LuArrowLeftRight, LuPencil, LuPlus, LuTrash2, LuWallet } from "react-icons/lu";
import type { Account, AccountType } from "../../domain/types";
import { balancesById } from "../../domain/ledger";
import { sum } from "../../domain/money";
import * as A from "../../store/actions";
import { ACCOUNT_TYPE_LABEL } from "../../store/defaults";
import { useApp } from "../../store/store";
import { useUI } from "../ui";
import { BankLogo, LogoPicker } from "../components/BankLogo";
import { Badge, Button, ColorPicker, Empty, Field, IconPicker, Modal, Money, MoneyInput, Panel, Toggle } from "../components/kit";
import { TxRow } from "./Transactions";
import { go, useRoute } from "../router";

type Draft = Omit<Account, "id"> & { id?: string };
const blank = (): Draft => ({ name: "", institution: "", type: "corrente", initialBalance: 0, color: "#5b6cff", icon: "landmark", includeInTotal: true, archived: false });

export function AccountForm({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { run } = useApp();
  const [f, setF] = useState(draft);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setF((p) => ({ ...p, [k]: v }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (run((s) => A.saveAccount(s, f), f.id ? "Conta atualizada." : "Conta criada.")) onClose();
  };
  return (
    <Modal title={f.id ? "Editar conta" : "Nova conta"} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="accform">Salvar</Button></>}>
      <form id="accform" onSubmit={submit} className="stackf">
        <div className="preview-row"><BankLogo logo={f.logo} icon={f.icon} color={f.color} size={44} /><strong>{f.name || "Nova conta"}</strong></div>
        <div className="grid2">
          <Field label="Nome">{(id) => <input id={id} value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="Ex.: Conta principal" required maxLength={40} />}</Field>
          <Field label="Instituição">{(id) => <input id={id} value={f.institution} onChange={(e) => set("institution", e.target.value)} placeholder="Ex.: nome do banco" maxLength={40} />}</Field>
          <Field label="Tipo">{(id) => (
            <select id={id} value={f.type} onChange={(e) => set("type", e.target.value as AccountType)}>
              {Object.entries(ACCOUNT_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          )}</Field>
          <Field label="Saldo inicial" hint={f.id ? "Mudar o saldo inicial recalcula o saldo atual." : "Quanto tem nela hoje."}>{(id) => <MoneyInput id={id} value={f.initialBalance} onChange={(v) => set("initialBalance", v ?? 0)} allowNegative />}</Field>
        </div>
        <Toggle checked={f.includeInTotal} onChange={(v) => set("includeInTotal", v)} label="Somar no saldo disponível (desligue para reservas e investimentos)" />
        <Field label="Logo do banco">{() => <LogoPicker value={f.logo} onChange={(v) => set("logo", v)} hint={`${f.institution} ${f.name}`} icon={f.icon} color={f.color} />}</Field>
        <Field label="Cor">{() => <ColorPicker value={f.color} onChange={(c) => set("color", c)} />}</Field>
        {!f.logo && <Field label="Ícone">{() => <IconPicker value={f.icon} onChange={(i) => set("icon", i)} color={f.color} />}</Field>}
      </form>
    </Modal>
  );
}

export function Accounts() {
  const { state, today, run } = useApp();
  const ui = useUI();
  const route = useRoute();
  const [form, setForm] = useState<Draft | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const bal = balancesById(state);
  const accs = state.accounts.filter((a) => showArchived || !a.archived);
  const selected = state.accounts.find((a) => a.id === route.param) ?? null;
  const inTotal = sum(state.accounts.filter((a) => a.includeInTotal && !a.archived).map((a) => bal[a.id] ?? 0));
  const outTotal = sum(state.accounts.filter((a) => !a.includeInTotal && !a.archived).map((a) => bal[a.id] ?? 0));

  const del = async (a: Account) => {
    const used = state.transactions.some((t) => t.accountId === a.id || t.toAccountId === a.id);
    if (used) {
      const ok = await ui.confirm({ title: "Arquivar conta?", text: <>“{a.name}” tem movimentações, então não pode ser excluída sem apagar o histórico. Ao arquivar, ela some das listas e do total, mas o histórico fica.</>, confirmLabel: "Arquivar" });
      if (ok && run((s) => A.saveAccount(s, { ...a, archived: true }), "Conta arquivada.", { undoable: true })) go("contas");
    } else {
      const ok = await ui.confirm({ title: "Excluir conta?", danger: true, text: <>“{a.name}” será excluída.</>, confirmLabel: "Excluir" });
      if (ok && run((s) => A.deleteAccount(s, a.id), "Conta excluída.", { undoable: true })) go("contas");
    }
  };

  const history = selected ? state.transactions.filter((t) => t.accountId === selected.id || t.toAccountId === selected.id).sort((a, b) => b.date.localeCompare(a.date)) : [];

  return (
    <div className="page">
      <header className="page-h">
        <div><p className="eyebrow">Onde o dinheiro está</p><h1>Contas e carteiras</h1></div>
        <div className="h-actions">
          <Button variant="soft" icon={<LuArrowLeftRight />} onClick={() => ui.openTx({ kind: "transfer" })} disabled={state.accounts.length < 2}>Transferir</Button>
          <Button variant="primary" icon={<LuPlus />} onClick={() => setForm(blank())}>Nova conta</Button>
        </div>
      </header>

      <div className="kpis">
        <div><small>Disponível (soma do total)</small><Money cents={inTotal} className="n2" /></div>
        <div><small>Reservas e investimentos (fora do total)</small><Money cents={outTotal} className="n2" /></div>
        <div><small>Patrimônio em contas</small><Money cents={inTotal + outTotal} className="n2" /></div>
      </div>

      {accs.length === 0 ? <Panel><Empty icon={<LuWallet size={28} />} title="Nenhuma conta ainda" text="Cadastre onde seu dinheiro fica: conta do banco, carteira, poupança." action={<Button variant="primary" onClick={() => setForm(blank())}>Criar conta</Button>} /></Panel> : (
        <div className="acc-grid">
          {accs.map((a) => (
            <button key={a.id} className={`acc-tile ${selected?.id === a.id ? "on" : ""} ${a.archived ? "archived" : ""}`} style={{ ["--c" as string]: a.color }} onClick={() => go("contas", a.id)}>
              <div className="acc-top"><BankLogo logo={a.logo} icon={a.icon} color={a.color} label={a.institution || a.name} /><span><strong>{a.name}</strong><small>{a.institution || ACCOUNT_TYPE_LABEL[a.type]}</small></span></div>
              <Money cents={bal[a.id] ?? 0} tone={(bal[a.id] ?? 0) < 0 ? "out" : undefined} className="n2" />
              <div className="acc-tags">
                <small>{ACCOUNT_TYPE_LABEL[a.type]}</small>
                {!a.includeInTotal && <Badge>Fora do total</Badge>}
                {a.archived && <Badge>Arquivada</Badge>}
              </div>
            </button>
          ))}
        </div>
      )}
      {state.accounts.some((a) => a.archived) && <button className="chip" onClick={() => setShowArchived(!showArchived)}>{showArchived ? "Ocultar arquivadas" : "Mostrar arquivadas"}</button>}

      {selected && (
        <Panel title={<>Histórico · {selected.name}</>} action={
          <div className="h-actions">
            <Button icon={<LuPencil />} onClick={() => setForm(selected)}>Editar</Button>
            {selected.archived
              ? <Button icon={<LuArchive />} onClick={() => run((s) => A.saveAccount(s, { ...selected, archived: false }), "Conta reativada.")}>Reativar</Button>
              : <Button icon={<LuTrash2 />} onClick={() => del(selected)}>Excluir</Button>}
          </div>}>
          <p className="hint">Saldo inicial <Money cents={selected.initialBalance} /> · {history.length} movimentações</p>
          {history.length === 0 ? <Empty title="Sem movimentações" /> : <ul className="rows">{history.slice(0, 60).map((t) => <TxRow key={t.id} t={t} state={state} today={today} compact />)}</ul>}
        </Panel>
      )}
      {form && <AccountForm draft={form} onClose={() => setForm(null)} />}
    </div>
  );
}
