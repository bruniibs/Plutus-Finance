import React, { useState } from "react";
import { LuChevronDown, LuChevronUp, LuPencil, LuPlus, LuTrash2, LuZap } from "react-icons/lu";
import type { Category, CategoryKind } from "../../domain/types";
import { monthKey } from "../../domain/dates";
import { expensesByCategory, reportMonth } from "../../domain/ledger";
import { categoryParts } from "../../domain/splits";
import { sum } from "../../domain/money";
import * as A from "../../store/actions";
import { useApp } from "../../store/store";
import { IconDot } from "../icons";
import { Button, ColorPicker, Field, IconButton, IconPicker, Modal, Money, Panel, Segmented } from "../components/kit";
import { CategorySelect } from "../components/pickers";
import { go } from "../router";

type Draft = Omit<Category, "id" | "order"> & { id?: string; order?: number };

function CategoryForm({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { state, run } = useApp();
  const [f, setF] = useState(draft);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setF((p) => ({ ...p, [k]: v }));
  const roots = state.categories.filter((c) => !c.parentId && c.kind === f.kind && c.id !== f.id);
  const hasChildren = !!f.id && state.categories.some((c) => c.parentId === f.id);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (run((s) => A.saveCategory(s, f), f.id ? "Categoria atualizada." : "Categoria criada.")) onClose();
  };
  return (
    <Modal title={f.id ? "Editar categoria" : f.parentId ? "Nova subcategoria" : "Nova categoria"} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="catform">Salvar</Button></>}>
      <form id="catform" onSubmit={submit} className="stackf">
        <div className="preview-row"><IconDot name={f.icon} color={f.color} size={44} /><strong>{f.name || "Categoria"}</strong></div>
        <div className="grid2">
          <Field label="Nome">{(id) => <input id={id} value={f.name} onChange={(e) => set("name", e.target.value)} required maxLength={30} />}</Field>
          {!f.parentId && !f.id && <Field label="Tipo">{() => <Segmented label="Tipo" value={f.kind} onChange={(k) => set("kind", k as CategoryKind)} options={[{ value: "expense", label: "Despesa" }, { value: "income", label: "Receita" }]} />}</Field>}
          {!hasChildren && <Field label="Dentro de" hint="Deixe vazio para ser uma categoria principal.">{(id) => (
            <select id={id} value={f.parentId ?? ""} onChange={(e) => set("parentId", e.target.value || null)}>
              <option value="">— Categoria principal —</option>
              {roots.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          )}</Field>}
        </div>
        <Field label="Cor">{() => <ColorPicker value={f.color} onChange={(c) => set("color", c)} />}</Field>
        <Field label="Ícone">{() => <IconPicker value={f.icon} onChange={(i) => set("icon", i)} color={f.color} />}</Field>
      </form>
    </Modal>
  );
}

function DeleteCategory({ cat, onClose }: { cat: Category; onClose: () => void }) {
  const { state, run } = useApp();
  const uses = A.countCategoryUse(state, cat.id);
  const subs = state.categories.filter((c) => c.parentId === cat.id).length;
  const [target, setTarget] = useState<string | null>(cat.parentId);
  return (
    <Modal title={`Excluir “${cat.name}”?`} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="danger" onClick={() => run((s) => A.deleteCategory(s, cat.id, target), "Categoria excluída.", { undoable: true }) && onClose()}>Excluir</Button></>}>
      <div className="stackf">
        <p>{subs > 0 && <>Suas {subs} subcategorias também serão excluídas. </>}{uses > 0 ? <>{uses} lançamentos usam essa categoria. Para onde eles vão?</> : "Nenhum lançamento usa essa categoria."}</p>
        {uses > 0 && <Field label="Mover lançamentos para">{(id) => <CategorySelect id={id} kind={cat.kind} value={target} onChange={setTarget} categories={state.categories.filter((c) => c.id !== cat.id && c.parentId !== cat.id)} allowCreate={false} />}</Field>}
      </div>
    </Modal>
  );
}

export function Categories() {
  const { state, today, run } = useApp();
  const [kind, setKind] = useState<CategoryKind>("expense");
  const [form, setForm] = useState<Draft | null>(null);
  const [del, setDel] = useState<Category | null>(null);
  const cur = monthKey(today);
  const roots = state.categories.filter((c) => c.kind === kind && !c.parentId).sort((a, b) => a.order - b.order);
  const spent = new Map(expensesByCategory(state.transactions, state.categories, cur).map((s) => [s.categoryId, s.value]));
  const own = (id: string) => state.transactions.filter((t) => reportMonth(t) === cur).reduce((a, t) => {
    const v = t.kind === "refund" ? -t.amount : t.kind === "income" || t.kind === "expense" ? t.amount : 0;
    return a + (v ? sum(categoryParts(t, v).filter((p) => p.categoryId === id).map((p) => p.value)) : 0);
  }, 0);
  const incomeOf = (c: Category) => [c, ...state.categories.filter((x) => x.parentId === c.id)].reduce((a, x) => a + own(x.id), 0);

  const Item = ({ c, sub }: { c: Category; sub?: boolean }) => (
    <li className={`row cat-row ${sub ? "sub" : ""}`}>
      <IconDot name={c.icon} color={c.color} size={sub ? 30 : 36} />
      <div className="row-main"><strong>{c.name}</strong>{!sub && <small>{state.categories.filter((x) => x.parentId === c.id).length || "Sem"} subcategorias</small>}</div>
      <Money cents={sub ? own(c.id) : kind === "expense" ? spent.get(c.id) ?? 0 : incomeOf(c)} tone="muted" />
      <div className="row-actions show">
        <IconButton label="Subir" onClick={() => run((s) => A.moveCategory(s, c.id, -1))}><LuChevronUp /></IconButton>
        <IconButton label="Descer" onClick={() => run((s) => A.moveCategory(s, c.id, 1))}><LuChevronDown /></IconButton>
        {!sub && <IconButton label="Nova subcategoria" onClick={() => setForm({ name: "", kind, color: c.color, icon: c.icon, parentId: c.id })}><LuPlus /></IconButton>}
        <IconButton label="Editar" onClick={() => setForm(c)}><LuPencil /></IconButton>
        <IconButton label="Excluir" onClick={() => setDel(c)}><LuTrash2 /></IconButton>
      </div>
    </li>
  );

  return (
    <div className="page">
      <header className="page-h">
        <div><p className="eyebrow">Organização</p><h1>Categorias</h1></div>
        <div className="h-actions">
          <Segmented label="Tipo" value={kind} onChange={setKind} options={[{ value: "expense", label: "Despesas" }, { value: "income", label: "Receitas" }]} />
          <Button variant="soft" icon={<LuZap />} onClick={() => go("regras")}>Regras automáticas{state.rules?.length ? ` (${state.rules.length})` : ""}</Button>
          <Button variant="primary" icon={<LuPlus />} onClick={() => setForm({ name: "", kind, color: "#5b6cff", icon: "tag", parentId: null })}>Nova</Button>
        </div>
      </header>
      <Panel title={`Valores de ${new Intl.DateTimeFormat("pt-BR", { month: "long" }).format(new Date())}`}>
        <ul className="rows">
          {roots.map((r) => (
            <React.Fragment key={r.id}>
              <Item c={r} />
              {state.categories.filter((c) => c.parentId === r.id).sort((a, b) => a.order - b.order).map((s) => <Item key={s.id} c={s} sub />)}
            </React.Fragment>
          ))}
        </ul>
      </Panel>
      {form && <CategoryForm draft={form} onClose={() => setForm(null)} />}
      {del && <DeleteCategory cat={del} onClose={() => setDel(null)} />}
    </div>
  );
}
