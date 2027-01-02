import React, { useMemo, useState } from "react";
import { LuChevronDown, LuChevronUp, LuPencil, LuPlus, LuTrash2, LuWandSparkles, LuZap } from "react-icons/lu";
import type { Rule } from "../../domain/types";
import { describeRule, parseTerms } from "../../domain/rules";
import * as A from "../../store/actions";
import { useApp } from "../../store/store";
import { useUI } from "../ui";
import { Badge, Button, Empty, Field, IconButton, Modal, MoneyInput, Panel, Segmented, Toggle } from "../components/kit";
import { CategorySelect, SourceSelect } from "../components/pickers";
import { balancesById } from "../../domain/ledger";

export type RuleDraft = A.RuleInput;
export const blankRule = (over: Partial<RuleDraft> = {}): RuleDraft => ({ name: "", terms: "", direction: "any", min: null, max: null, sourceId: null, categoryId: null, rename: null, tags: [], transferTo: null, ignore: false, active: true, ...over });

/** Formulário da regra. Ao criar, oferece aplicar nos lançamentos que já existem. */
export function RuleForm({ draft, onClose, onSaved }: { draft: RuleDraft; onClose: () => void; onSaved?: (ruleId: string) => void }) {
  const { state, run } = useApp();
  const ui = useUI();
  const [f, setF] = useState({ ...draft, terms: Array.isArray(draft.terms) ? draft.terms.join(", ") : draft.terms, tagsText: draft.tags.join(", ") });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const accounts = state.accounts.filter((a) => !a.archived);
  const catKind = f.direction === "in" ? "income" : "expense";
  const preview = useMemo(() => {
    const terms = parseTerms(f.terms);
    if (!terms.length) return 0;
    const r = { ...f, id: "preview", terms, tags: f.tagsText.split(",").map((t) => t.trim()).filter(Boolean), name: f.name || "preview" } as Rule;
    try { return A.ruleTargets(state, r).length; } catch { return 0; }
  }, [f, state]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const input: A.RuleInput = { ...f, tags: f.tagsText.split(",").map((t) => t.trim()).filter(Boolean) };
    delete (input as { tagsText?: string }).tagsText;
    let savedId: string | null = null;
    const ok = run((s) => {
      const n = A.saveRule(s, input);
      savedId = input.id ?? n.rules![n.rules!.length - 1].id;
      return n;
    }, f.id ? "Regra atualizada." : "Regra criada.");
    if (!ok) return;
    onClose();
    if (savedId) onSaved?.(savedId);
    if (preview > 0 && savedId && await ui.confirm({ title: "Aplicar nos lançamentos que já existem?", confirmLabel: `Aplicar em ${preview}`,
      text: <>A regra combina com <b>{preview} {preview === 1 ? "lançamento" : "lançamentos"}</b> que já estão no Plutus. Quer mudar eles também? Dá para desfazer logo em seguida.</> })) {
      const id = savedId;
      run((s) => A.applyRuleToExisting(s, id).state, `${preview} ${preview === 1 ? "lançamento atualizado" : "lançamentos atualizados"}.`, { undoable: true });
    }
  };

  return (
    <Modal title={f.id ? "Editar regra" : "Nova regra"} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="ruleform">Salvar</Button></>}>
      <form id="ruleform" onSubmit={submit} className="stackf">
        <p className="rule-sec">Quando…</p>
        <Field label="A descrição tiver" hint="Separe por vírgula para valer qualquer uma: uber, 99 app. Maiúsculas e acentos não importam.">{(id) => (
          <input id={id} value={f.terms} onChange={(e) => set("terms", e.target.value)} placeholder="Ex.: uber, 99 app" required autoFocus />
        )}</Field>
        <div className="grid2">
          <Field label="Sentido">{() => (
            <Segmented label="Sentido" value={f.direction} onChange={(v) => setF((p) => ({ ...p, direction: v, categoryId: null }))} options={[{ value: "any", label: "Qualquer" }, { value: "out", label: "Saída" }, { value: "in", label: "Entrada" }]} />
          )}</Field>
          <Field label="Em qual conta ou cartão">{(id) => (
            <SourceSelect id={id} value={f.sourceId} accounts={accounts} cards={state.cards.filter((c) => !c.archived)} emptyLabel="Qualquer um" onChange={(v) => set("sourceId", v)} />
          )}</Field>
          <Field label="Valor a partir de (opcional)">{(id) => <MoneyInput id={id} value={f.min} onChange={(v) => set("min", v)} />}</Field>
          <Field label="Valor até (opcional)">{(id) => <MoneyInput id={id} value={f.max} onChange={(v) => set("max", v)} />}</Field>
        </div>
        <p className="rule-sec">Então…</p>
        <div className="grid2">
          <Field label="Categoria">{(id) => <CategorySelect id={id} kind={catKind} value={f.categoryId} onChange={(v) => set("categoryId", v)} categories={state.categories} emptyLabel="Não mudar" />}</Field>
          <Field label="Trocar o nome para (opcional)">{(id) => <input id={id} value={f.rename ?? ""} onChange={(e) => set("rename", e.target.value || null)} maxLength={80} placeholder="Ex.: Uber" />}</Field>
          <Field label="Tags (opcional)" hint="Separe por vírgula">{(id) => <input id={id} value={f.tagsText} onChange={(e) => set("tagsText", e.target.value)} placeholder="trabalho, viagem" />}</Field>
          <Field label="É transferência com a conta" hint="Ex.: Pix para você mesma → sua poupança. Não conta como gasto.">{(id) => (
            <SourceSelect id={id} rawAccounts value={f.transferTo} accounts={accounts.filter((a) => "acc:" + a.id !== f.sourceId)} balances={balancesById(state)} emptyLabel="Não é transferência" onChange={(v) => set("transferTo", v)} />
          )}</Field>
        </div>
        <Toggle checked={f.ignore} onChange={(v) => set("ignore", v)} label="Ignorar essas linhas na importação de extratos" />
        <Field label="Nome da regra (opcional)">{(id) => <input id={id} value={f.name} onChange={(e) => set("name", e.target.value)} maxLength={60} placeholder="Ex.: Corridas de app" />}</Field>
        <p className="hint">{preview ? <>Combina com <b>{preview}</b> {preview === 1 ? "lançamento que já existe" : "lançamentos que já existem"} — depois de salvar, dá para aplicar neles também.</> : "Vale daqui para frente: importação de extratos, bot do Telegram e lançamentos novos."}</p>
      </form>
    </Modal>
  );
}

export function Rules() {
  const { state, run } = useApp();
  const ui = useUI();
  const [form, setForm] = useState<RuleDraft | null>(null);
  const rules = state.rules ?? [];
  const names = {
    category: (id: string) => state.categories.find((c) => c.id === id)?.name,
    account: (id: string) => state.accounts.find((a) => a.id === id)?.name,
    source: (id: string) => { const [t, x] = id.split(":"); return t === "card" ? state.cards.find((c) => c.id === x)?.name : state.accounts.find((a) => a.id === x)?.name; },
  };
  const cat = (n: string) => state.categories.find((c) => c.kind === "expense" && c.name === n)?.id ?? null;
  const reserve = state.accounts.find((a) => !a.includeInTotal && !a.archived)?.id ?? null;

  return (
    <div className="page">
      <header className="page-h">
        <div><p className="eyebrow">Categorias</p><h1>Regras automáticas</h1></div>
        <Button variant="primary" icon={<LuPlus />} onClick={() => setForm(blankRule())}>Nova regra</Button>
      </header>
      {rules.length === 0 ? (
        <Panel><Empty icon={<LuWandSparkles size={28} />} title="Nenhuma regra ainda"
          text="Regras arrumam os lançamentos sozinhas: “tudo com Uber vai para Transporte”, “Pix para mim mesma é transferência para a poupança”. Valem na importação de extratos, no bot do Telegram e ao lançar à mão."
          action={<div className="btn-row" style={{ justifyContent: "center" }}>
            <Button variant="soft" onClick={() => setForm(blankRule({ name: "Corridas de app", terms: "uber, 99", direction: "out", categoryId: cat("Transporte") }))}>Exemplo: Uber → Transporte</Button>
            <Button variant="soft" onClick={() => setForm(blankRule({ name: "Guardar dinheiro", terms: "", direction: "out", transferTo: reserve }))}>Exemplo: Pix para mim → transferência</Button>
            <Button variant="primary" onClick={() => setForm(blankRule())}>Criar regra</Button>
          </div>} /></Panel>
      ) : (
        <Panel>
          <p className="hint">A primeira regra da lista que combinar é a que vale. Use as setas para mudar a ordem.</p>
          <ul className="rows">
            {rules.map((r, i) => {
              const n = A.ruleTargets(state, r).length;
              return (
                <li key={r.id} className={`row rule-row ${r.active ? "" : "paused"}`}>
                  <span className="rule-ic"><LuZap /></span>
                  <button className="row-main as-btn" onClick={() => setForm({ ...r })}>
                    <strong>{r.name}{!r.active && <Badge tone="muted">pausada</Badge>}</strong>
                    <small>{describeRule(r, names)}</small>
                  </button>
                  <div className="row-actions show">
                    {n > 0 && r.active && <Button variant="soft" onClick={() => run((s) => A.applyRuleToExisting(s, r.id).state, `${n} ${n === 1 ? "lançamento atualizado" : "lançamentos atualizados"}.`, { undoable: true })}>Aplicar em {n}</Button>}
                    <Toggle checked={r.active} onChange={(v) => run((s) => A.saveRule(s, { ...r, active: v }))} label="" />
                    <IconButton label="Subir" disabled={i === 0} onClick={() => run((s) => A.moveRule(s, r.id, -1))}><LuChevronUp /></IconButton>
                    <IconButton label="Descer" disabled={i === rules.length - 1} onClick={() => run((s) => A.moveRule(s, r.id, 1))}><LuChevronDown /></IconButton>
                    <IconButton label="Editar" onClick={() => setForm({ ...r })}><LuPencil /></IconButton>
                    <IconButton label="Excluir" onClick={async () => {
                      if (await ui.confirm({ title: "Excluir regra?", danger: true, confirmLabel: "Excluir", text: "Os lançamentos que ela já arrumou continuam como estão." }))
                        run((s) => A.deleteRule(s, r.id), "Regra excluída.", { undoable: true });
                    }}><LuTrash2 /></IconButton>
                  </div>
                </li>
              );
            })}
          </ul>
        </Panel>
      )}
      {form && <RuleForm draft={form} onClose={() => setForm(null)} />}
    </div>
  );
}
