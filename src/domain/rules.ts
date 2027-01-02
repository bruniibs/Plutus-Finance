// Regras automáticas: "quando a descrição tiver X (e for saída, de tal conta, nessa faixa de valor),
// então ponha na categoria Y / troque o nome / marque tags / é transferência / ignore".
// Valem na importação de extratos, no bot do Telegram e ao digitar um lançamento novo.
// A primeira regra ativa que combinar vence (a ordem da lista importa).
import type { Cents, Rule } from "./types";

export type { Rule };

export const normRuleText = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** "uber, 99 app ,  " → ["uber", "99 app"] */
export const parseTerms = (raw: string) => [...new Set(raw.split(/[,;\n]/).map(normRuleText).filter(Boolean))];

export interface RuleInput {
  description: string;
  amount: Cents; // com sinal: negativo = saída
  source: string | null; // "acc:<id>" / "card:<id>"
}

export function ruleMatches(r: Rule, x: RuleInput): boolean {
  if (!r.active || !r.terms.length) return false;
  const d = normRuleText(x.description);
  if (!r.terms.some((t) => d.includes(t))) return false;
  if (r.direction === "in" && x.amount < 0) return false;
  if (r.direction === "out" && x.amount > 0) return false;
  const abs = Math.abs(x.amount);
  if (r.min != null && abs < r.min) return false;
  if (r.max != null && abs > r.max) return false;
  if (r.sourceId && r.sourceId !== x.source) return false;
  return true;
}

export const firstRule = (rules: Rule[] | undefined, x: RuleInput) => (rules ?? []).find((r) => ruleMatches(r, x));

/** Resumo em português para a lista: "Contém “uber” ou “99” · saída → Transporte". */
export function describeRule(r: Rule, names: { category: (id: string) => string | undefined; source: (id: string) => string | undefined; account: (id: string) => string | undefined }): string {
  const when = [`contém ${r.terms.map((t) => `“${t}”`).join(" ou ")}`];
  if (r.direction !== "any") when.push(r.direction === "out" ? "saída" : "entrada");
  if (r.min != null || r.max != null) when.push(r.min != null && r.max != null ? `entre ${money(r.min)} e ${money(r.max)}` : r.min != null ? `a partir de ${money(r.min)}` : `até ${money(r.max!)}`);
  if (r.sourceId) when.push(`em ${names.source(r.sourceId) ?? "conta removida"}`);
  const then: string[] = [];
  if (r.ignore) then.push("ignorar na importação");
  if (r.transferTo) then.push(`transferência com ${names.account(r.transferTo) ?? "conta removida"}`);
  if (r.categoryId) then.push(names.category(r.categoryId) ?? "categoria removida");
  if (r.rename) then.push(`nome “${r.rename}”`);
  if (r.tags.length) then.push(r.tags.map((t) => `#${t}`).join(" "));
  return `${when.join(" · ")} → ${then.join(", ") || "nada"}`;
}

const money = (c: Cents) => `R$ ${(c / 100).toFixed(2).replace(".", ",")}`;
