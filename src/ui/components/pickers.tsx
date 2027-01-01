import React from "react";
import type { Account, Card, Category, CategoryKind } from "../../domain/types";
import { formatBRL } from "../../domain/money";
import * as A from "../../store/actions";
import { uid } from "../../store/defaults";
import { useStore } from "../../store/store";
import { SearchSelect, type SelectOption } from "./SearchSelect";

/** Categorias com busca. Subcategorias aparecem recuadas sob a mãe e com o caminho completo na busca. */
export function CategorySelect({ id, kind, value, onChange, categories, allowNone = true, emptyLabel = "Sem categoria", allowCreate = true, ariaLabel }: {
  id?: string; kind: CategoryKind; value: string | null; onChange: (v: string | null) => void; categories: Category[];
  allowNone?: boolean; emptyLabel?: string; allowCreate?: boolean; ariaLabel?: string;
}) {
  const { run } = useStore();
  const roots = categories.filter((c) => c.kind === kind && !c.parentId).sort((a, b) => a.order - b.order);
  const options: SelectOption[] = roots.flatMap((r) => [
    { value: r.id, label: r.name, path: r.name, icon: { name: r.icon, color: r.color } },
    ...categories.filter((c) => c.parentId === r.id).sort((a, b) => a.order - b.order)
      .map((s) => ({ value: s.id, label: s.name, path: `${r.name} › ${s.name}`, icon: { name: s.icon, color: s.color }, indent: true })),
  ]);
  const create = (name: string) => {
    const newId = uid();
    const ok = run((s) => A.saveCategory(s, { id: newId, name, kind, color: "#6b7a99", icon: "tag", parentId: null }), `Categoria “${name}” criada.`);
    return ok ? newId : null;
  };
  return (
    <SearchSelect id={id} value={value} options={options} onChange={onChange} emptyLabel={allowNone ? emptyLabel : undefined}
      searchPlaceholder="Buscar categoria…" placeholder="Escolher categoria" onCreate={allowCreate ? create : undefined} createLabel="Criar categoria" ariaLabel={ariaLabel} />
  );
}

/**
 * Contas e cartões num seletor só. Valores: "acc:<id>" ou "card:<id>".
 * Com `rawAccounts`, os valores são só o id da conta (para campos que aceitam apenas contas).
 */
export function SourceSelect({ id, value, onChange, accounts, cards = [], balances, emptyLabel, rawAccounts, ariaLabel, compact }: {
  id?: string; value: string | null; onChange: (v: string | null) => void; accounts: Account[]; cards?: Card[];
  balances?: Record<string, number>; emptyLabel?: string; rawAccounts?: boolean; ariaLabel?: string; compact?: boolean;
}) {
  const options: SelectOption[] = [
    ...accounts.map((a) => ({
      value: rawAccounts ? a.id : "acc:" + a.id, label: a.name, group: "Contas", path: a.name,
      hint: balances ? formatBRL(balances[a.id] ?? 0) : a.institution || undefined, icon: { name: a.icon, color: a.color, logo: a.logo },
    })),
    ...cards.map((c) => ({
      value: "card:" + c.id, label: `${c.nickname || c.name}`, group: "Cartões de crédito", path: `${c.nickname || c.name} (crédito)`,
      hint: "crédito", icon: { name: "card", color: c.color, logo: c.logo },
    })),
  ];
  return <SearchSelect id={id} value={value} options={options} onChange={onChange} emptyLabel={emptyLabel} searchPlaceholder="Buscar conta ou cartão…" placeholder="Escolher" ariaLabel={ariaLabel} compact={compact} />;
}
