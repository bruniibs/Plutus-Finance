import React from "react";
import { LuPlus, LuSplit, LuX } from "react-icons/lu";
import type { CategoryKind, Split } from "../../domain/types";
import { formatBRL } from "../../domain/money";
import { useStore } from "../../store/store";
import { Button, IconButton, MoneyInput } from "./kit";
import { CategorySelect } from "./pickers";

/** Parte extra da divisão (a categoria principal fica com o que sobrar do total). */
export type SplitRow = { key: number; categoryId: string | null; amount: number | null };

let rowKey = 0;
export const newRow = (): SplitRow => ({ key: ++rowKey, categoryId: null, amount: null });

/** Linhas extras para editar uma divisão salva: tudo menos a parte da categoria principal. */
export function rowsFromSplits(splits: Split[] | null | undefined, main: string | null): SplitRow[] {
  if (!splits || splits.length < 2) return [];
  let skipped = false;
  return splits
    .filter((p) => (!skipped && p.categoryId === main ? ((skipped = true), false) : true))
    .map((p) => ({ key: ++rowKey, categoryId: p.categoryId, amount: p.amount }));
}

/** Quanto sobra para a categoria principal (negativo = as partes passam do total). */
export const splitRemainder = (rows: SplitRow[], total: number | null) => (total ?? 0) - rows.reduce((a, r) => a + (r.amount ?? 0), 0);

/** Divisão para salvar (principal + partes), ou null sem divisão. */
export function splitsFromRows(rows: SplitRow[], main: string | null, total: number | null): Split[] | null {
  if (!rows.length) return null;
  return [{ categoryId: main, amount: splitRemainder(rows, total) }, ...rows.filter((r) => r.amount).map((r) => ({ categoryId: r.categoryId, amount: r.amount! }))];
}

export function SplitEditor({ kind, total, main, rows, onChange, compact, title }: {
  kind: CategoryKind; total: number | null; main: string | null; rows: SplitRow[]; onChange: (rows: SplitRow[]) => void; compact?: boolean; title?: string;
}) {
  const { state } = useStore();
  if (!state) return null;
  const remainder = splitRemainder(rows, total);
  const mainName = state.categories.find((c) => c.id === main)?.name ?? "Sem categoria";
  const setRow = (key: number, patch: Partial<SplitRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  if (!rows.length) {
    return (
      <button type="button" className="split-add" onClick={() => onChange([newRow()])}>
        <LuSplit /> Dividir em categorias {!compact && <small>{kind === "income" ? "ex.: salário com reembolso junto" : "ex.: mercado com besteira e higiene"}</small>}
      </button>
    );
  }
  return (
    <div className="split-box">
      <p className="split-head"><LuSplit /> <span>{title ?? (kind === "income" ? "De onde veio cada parte?" : "O que mais tinha nessa compra?")}</span></p>
      <ul className="split-rows">
        {rows.map((r, i) => (
          <li key={r.key}>
            <CategorySelect id={`split-cat-${r.key}`} ariaLabel={`Categoria da parte ${i + 1}`} kind={kind} value={r.categoryId} onChange={(v) => setRow(r.key, { categoryId: v })} categories={state.categories} />
            <MoneyInput ariaLabel={`Valor da parte ${i + 1}`} value={r.amount} onChange={(v) => setRow(r.key, { amount: v })} />
            <IconButton label={`Remover parte ${i + 1}`} onClick={() => onChange(rows.filter((x) => x.key !== r.key))}><LuX /></IconButton>
          </li>
        ))}
      </ul>
      <div className="split-foot">
        <Button variant="soft" icon={<LuPlus />} onClick={() => onChange([...rows, newRow()])}>Outra categoria</Button>
        {remainder >= 0
          ? <p className="split-rest"><b>{mainName}</b> fica com <b>{formatBRL(remainder)}</b>{!total && " — informe o valor total"}</p>
          : <p className="split-rest bad">Passou <b>{formatBRL(-remainder)}</b> do valor total</p>}
      </div>
    </div>
  );
}
