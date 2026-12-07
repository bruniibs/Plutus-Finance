import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { emptyState } from "./defaults";
import * as A from "./actions";
import { parseOfx, lastPurchaseDay } from "../domain/importers/ofx";
import { buildPlan, cleanDescription, parseInstallment, suggestCategory } from "../domain/importers/plan";
import { findHeader, guessProfile, parseCsv, parseMoneyCell, rowsFromGrid } from "../domain/importers/csv";
import { invoiceForPurchase, summarizeInvoice } from "../domain/invoices";
import { balancesById, monthTotals } from "../domain/ledger";
import type { AppState } from "../domain/types";

const fx = (n: string) => readFileSync(new URL(`../domain/importers/fixtures/${n}`, import.meta.url), "utf8");
const TODAY = "2026-11-26";

function base(): AppState {
  let s = emptyState();
  s = A.saveAccount(s, { id: "bb", name: "Banco do Brasil", institution: "Banco do Brasil", type: "corrente", initialBalance: 100000, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveAccount(s, { id: "nuconta", name: "NuConta", institution: "Nubank", type: "digital", initialBalance: 0, color: "", icon: "", includeInTotal: true, archived: false });
  s = A.saveCard(s, { id: "nu", name: "Nubank", nickname: "Roxinho", institution: "Nubank", brand: "Mastercard", limit: 300000, closingDay: 21, dueDay: 28, color: "", paymentAccountId: "bb", archived: false });
  return s;
}

test("OFX 1.x (SGML) de cartão: lê tudo, inclusive FITID repetido", () => {
  const [st] = parseOfx(fx("cartao.ofx"));
  assert.equal(st.kind, "card");
  assert.equal(st.org, "BANCO EXEMPLO S.A.");
  assert.equal(st.transactions.length, 10);
  assert.equal(st.transactions[0].amount, -7779);
  assert.equal(st.transactions[0].date, "2026-09-20");
  assert.equal(st.end, "2026-09-21");
  assert.equal(lastPurchaseDay(st), "2026-09-20");
  assert.equal(st.balance, -157050);
});

test("OFX 2.x (XML) de conta, com vírgula decimal", () => {
  const [st] = parseOfx(fx("conta.ofx"));
  assert.equal(st.kind, "bank");
  assert.equal(st.accountType, "CHECKING");
  assert.equal(st.transactions[3].amount, -120409);
  assert.equal(st.balance, 266);
});

test("descrição, parcelas e categoria sugerida", () => {
  assert.equal(cleanDescription("Ifd*Nui Restaurante"), "Nui Restaurante");
  assert.equal(cleanDescription("EBW*HBO MAX I - NuPay"), "HBO MAX I");
  assert.equal(cleanDescription("Universo Toner - Parcela 1/6"), "Universo Toner");
  assert.deepEqual(parseInstallment("Universo Toner - Parcela 1/6"), { number: 1, total: 6 });
  assert.equal(parseInstallment("Pagamento recebido"), null);
  const s = base();
  const name = (id: string | null) => s.categories.find((c) => c.id === id)?.name;
  assert.equal(name(suggestCategory(s, "Ifd*Nui Restaurante", "expense")), "Delivery");
  assert.equal(name(suggestCategory(s, "Supermercado Bom X", "expense")), "Mercado");
  assert.equal(name(suggestCategory(s, "Google Youtubepremium", "expense")), "Streaming");
  assert.equal(name(suggestCategory(s, "Juros por fatura atrasada", "expense")), "Outras despesas");
  assert.equal(name(suggestCategory(s, "Pagamento de salario", "income")), "Salário");
});

test("aprende a categoria com o que você já lançou", () => {
  let s = base();
  const lazer = s.categories.find((c) => c.name === "Lazer")!.id;
  s = A.saveTransaction(s, { kind: "expense", description: "Xanadu Roller", amount: 5000, date: "2026-08-01", dueDate: null, status: "paid", accountId: "bb", toAccountId: null, categoryId: lazer, paymentMethod: "", notes: "", tags: [] });
  assert.equal(suggestCategory(s, "Xanadu Roller Esportes", "expense"), lazer);
});

test("plano do cartão: ignora pagamento e saldo anterior; FITID repetido não confunde; reimportar não duplica", () => {
  let s = base();
  const [st] = parseOfx(fx("cartao.ofx"));
  const invoice = invoiceForPurchase(s.cards[0], lastPurchaseDay(st)!);
  assert.equal(invoice, "2026-09");
  const target = { kind: "card" as const, cardId: "nu", invoice };
  const src = st.transactions.map((t, i) => ({ line: i + 1, date: t.date, description: t.memo, amount: t.amount, fitid: t.fitid }));
  const plan = buildPlan(s, target, src);
  const by = (memo: string) => plan.find((r) => r.description === memo)!;
  assert.equal(by("Pagamento recebido").action, "skip");
  assert.equal(by("Valor pendente do mês anterior").action, "skip");
  assert.equal(by("Multa por fatura atrasada").action, "purchase");
  assert.notEqual(by("Multa por fatura atrasada").key, by("Juros por fatura atrasada").key);
  const subways = plan.filter((r) => r.description === "Subway Gru");
  assert.notEqual(subways[0].key, subways[1].key); // duas compras iguais no mesmo dia: as duas entram
  assert.ok(subways.every((r) => r.include));

  const res = A.applyImport(s, target, plan, TODAY);
  s = res.state;
  assert.equal(res.created, 8); // 10 linhas - pagamento - pendente
  const inv = summarizeInvoice(s.cards[0], "2026-09", s.transactions, TODAY);
  assert.equal(inv.total, 7779 + 5390 + 5809 + 2500 + 2500 + 2417 + 1237 + 2790);
  // parcelado: 1/3 nesta fatura e 2/3, 3/3 nas próximas
  const parc = s.transactions.filter((t) => t.installment);
  assert.deepEqual(parc.map((t) => [t.installment!.number, t.invoice]), [[1, "2026-09"], [2, "2026-10"], [3, "2026-11"]]);

  // reimportar o mesmo arquivo: nada novo
  const again = buildPlan(s, target, src);
  assert.equal(again.filter((r) => r.include).length, 0);
  assert.ok(again.filter((r) => r.state === "imported").length >= 8);
});

test("parcela 2/3 do extrato seguinte encontra a compra e não duplica", () => {
  let s = base();
  const t1 = { kind: "card" as const, cardId: "nu", invoice: "2026-09" };
  s = A.applyImport(s, t1, buildPlan(s, t1, [{ line: 1, date: "2026-09-20", description: "Loja X - Parcela 1/3", amount: -7779 }]), TODAY).state;
  const t2 = { kind: "card" as const, cardId: "nu", invoice: "2026-10" };
  const p2 = buildPlan(s, t2, [{ line: 1, date: "2026-10-20", description: "Loja X - Parcela 2/3", amount: -7779 }]);
  assert.equal(p2[0].state, "imported");
  // e uma parcela antiga importada depois completa o grupo
  let s2 = base();
  const t3 = { kind: "card" as const, cardId: "nu", invoice: "2026-10" };
  s2 = A.applyImport(s2, t3, buildPlan(s2, t3, [{ line: 1, date: "2026-10-20", description: "Loja X - Parcela 2/3", amount: -7779 }]), TODAY).state;
  assert.deepEqual(s2.transactions.map((t) => t.installment!.number), [2, 3]);
  const p1 = buildPlan(s2, t1, [{ line: 1, date: "2026-09-20", description: "Loja X - Parcela 1/3", amount: -7779 }]);
  s2 = A.applyImport(s2, t1, p1, TODAY).state;
  assert.deepEqual(s2.transactions.map((t) => t.installment!.number).sort(), [1, 2, 3]);
  assert.equal(new Set(s2.transactions.map((t) => t.installment!.groupId)).size, 1);
});

test("extrato de conta: salário, pagamento de fatura, transferência para conta própria e conciliação", () => {
  let s = base();
  s = A.saveTransaction(s, { kind: "expense", description: "Internet", amount: 9990, date: "2026-10-10", dueDate: "2026-10-10", status: "pending", accountId: "bb", toAccountId: null, categoryId: null, paymentMethod: "", notes: "", tags: [] });
  const [st] = parseOfx(fx("conta.ofx"));
  const target = { kind: "account" as const, accountId: "bb" };
  const plan = buildPlan(s, target, st.transactions.map((t, i) => ({ line: i + 1, date: t.date, description: t.memo, amount: t.amount, fitid: t.fitid })));
  assert.equal(plan[0].action, "income");
  assert.equal(plan[1].action, "match"); // internet pendente já lançada
  assert.equal(plan[2].action, "transfer");
  assert.equal(plan[2].toAccountId, "nuconta");
  assert.equal(plan[3].action, "card_payment");
  assert.equal(plan[3].cardId, "nu");
  assert.equal(plan[3].invoice, "2026-09"); // sem fatura em aberto no Plutus: a de vencimento mais próximo (28/09)
  // com a fatura de outubro... ainda aberta e a de setembro com saldo, escolhe a de setembro (fechada e em aberto)
  const withDebt = A.saveCardPurchase(s, { description: "x", amount: 120409, date: "2026-09-01", installments: 1, cardId: "nu", categoryId: null, notes: "", tags: [], firstInvoice: null });
  assert.equal(buildPlan(withDebt, target, [{ line: 1, date: "2026-10-12", description: "Pagamento de fatura cartao Nubank", amount: -120409 }])[0].invoice, "2026-09");
  const r = A.applyImport(s, target, plan, TODAY);
  s = r.state;
  assert.equal(r.matched, 1);
  const b = balancesById(s);
  assert.equal(b.bb, 100000 + 180000 - 9990 - 50000 - 120409);
  assert.equal(b.nuconta, 50000);
  assert.equal(monthTotals(s.transactions, "2026-10").expenseDone, 9990); // pagamento de fatura e transferência não são despesa
  // saldo do banco
  const adj = A.matchBankBalance(s, "bb", 266, "2026-10-31");
  assert.equal(balancesById(adj).bb, 266);
});

test("CSV: separador, cabeçalho depois de resumo, débito/crédito, sinal invertido", () => {
  const inter = "Extrato Conta Corrente\nConta;123\nPeríodo;01/10/2026 a 31/10/2026\n\nData Lançamento;Histórico;Descrição;Valor;Saldo\n05/10/2026;Pix recebido;Fulano;1.800,00;1.802,66\n06/10/2026;Compra no débito;Padaria;-12,50;1.790,16\n";
  const g = parseCsv(inter);
  const h = findHeader(g);
  assert.equal(g[h][0], "Data Lançamento");
  const p = guessProfile(g, h);
  const { rows } = rowsFromGrid(g, h, p);
  assert.deepEqual(rows.map((r) => r.amount), [180000, -1250]);
  assert.equal(rows[1].description, "Compra no débito - Padaria"); // Histórico + Descrição
  const nubankCard = "date,title,amount\n2026-09-20,Loja X - Parcela 1/3,77.79\n2026-09-19,Pagamento recebido,-220.00\n";
  const g2 = parseCsv(nubankCard);
  const p2 = guessProfile(g2, findHeader(g2));
  assert.equal(p2.positiveIsExpense, true);
  assert.deepEqual(rowsFromGrid(g2, 0, p2).rows.map((r) => r.amount), [-7779, 22000]);
  const dc = "Data;Descrição;Débito;Crédito\n01/10/2026;Mercado;50,00;\n02/10/2026;Salário;;1500,00\n";
  const g3 = parseCsv(dc);
  assert.deepEqual(rowsFromGrid(g3, 0, guessProfile(g3, 0)).rows.map((r) => r.amount), [-5000, 150000]);
  assert.equal(parseMoneyCell("R$ 1.234,56"), 123456);
  assert.equal(parseMoneyCell("(12,00)"), -1200);
  assert.equal(parseMoneyCell("1234.5"), 123450);
});

test("CSV do Banco do Brasil (conta + cartão juntos, sinal duplicado): nada fica de fora e cada linha vai para o destino certo", () => {
  // mesmo formato da exportação real; dados inventados
  const bb = [
    "Descrição,Valor,Data,Quantidade de Parcelas,Número da Parcela,Descrição Complementar,Categoria,Sub-Categoria,Origem,Instituição",
    "Loja Online,--300.00,27/10/2026,0,0,Visa 1234,Despesas Pessoais,Compras Diversas,Cartão,Banco do Brasil",
    "Assinatura App,--27.00,06/10/2026,0,0,Visa 1234,Despesas Pessoais,Compras Diversas,Cartão,Banco do Brasil",
    "Pagamento de Fatura,--250.00,08/10/2026,0,0,,Fatura,Cartão de Crédito,Conta,Banco do Brasil",
    "Pix Recebido,1000.00,05/10/2026,0,0,Empresa X,Receitas,Outros Rendimentos,Conta,Banco do Brasil",
    "Pagamento Conta Telefone,--60.00,12/10/2026,0,0,Operadora,Comunicação,Telefonia e Internet,Conta,Banco do Brasil",
    "Cobrança de IOF,--0.40,01/10/2026,0,0,IOF Saldo Devedor Conta,Tarifas e impostos,IOF,Conta,Banco do Brasil",
  ].join("\r\n");
  assert.equal(parseMoneyCell("--1241.94"), -124194);
  assert.equal(parseMoneyCell("-0.40"), -40);
  const g = parseCsv(bb);
  const p = guessProfile(g, findHeader(g));
  assert.equal(p.origin, 8);
  const parsed = rowsFromGrid(g, 0, p);
  assert.equal(parsed.skipped.length, 0);
  assert.deepEqual(parsed.rows.map((r) => [r.amount, r.origin]), [[-30000, "card"], [-2700, "card"], [-25000, "account"], [100000, "account"], [-6000, "account"], [-40, "account"]]);

  let s = base();
  s = A.saveCard(s, { id: "ouro", name: "Ourocard", nickname: "", institution: "Banco do Brasil", brand: "Visa", limit: 200000, closingDay: 28, dueDay: 8, color: "", paymentAccountId: "bb", archived: false });
  const src = parsed.rows.map((r) => ({ line: r.line, date: r.date, description: r.description, amount: r.amount, origin: r.origin }));
  const acc = buildPlan(s, { kind: "account", accountId: "bb" }, src);
  assert.deepEqual(acc.map((r) => r.include ? r.action : "fora"), ["fora", "fora", "card_payment", "income", "expense", "expense"]);
  assert.match(acc[0].reason!, /É do cartão/);
  assert.equal(acc[2].cardId, "ouro"); // pagamento de fatura acha o cartão do BB
  s = A.applyImport(s, { kind: "account", accountId: "bb" }, acc, TODAY).state;
  assert.equal(balancesById(s).bb, 100000 - 25000 + 100000 - 6000 - 40);

  const card = buildPlan(s, { kind: "card", cardId: "ouro", invoice: null }, src);
  assert.deepEqual(card.map((r) => r.include ? r.action : "fora"), ["purchase", "purchase", "fora", "fora", "fora", "fora"]);
  s = A.applyImport(s, { kind: "card", cardId: "ouro", invoice: null }, card, TODAY).state;
  assert.equal(balancesById(s).bb, 168960); // compras no cartão não mexem na conta
  // importar de novo não duplica nada
  assert.equal(buildPlan(s, { kind: "account", accountId: "bb" }, src).filter((r) => r.include).length, 0);
  assert.equal(buildPlan(s, { kind: "card", cardId: "ouro", invoice: null }, src).filter((r) => r.include).length, 0);
});

test("CSV com quantidade de parcelas e valor total: cria as parcelas somando o total exato", () => {
  const csv = [
    "Descrição,Valor,Data,Quantidade de Parcelas,Número da Parcela,Descrição Complementar,Categoria,Sub-Categoria,Origem,Instituição",
    "Loja Grande,--1000.01,05/10/2026,10,0,Visa 1234,Despesas Pessoais,Compras Diversas,Cartão,Banco do Brasil",
    "Loja Pequena,--27.00,06/10/2026,0,0,Visa 1234,Despesas Pessoais,Compras Diversas,Cartão,Banco do Brasil",
  ].join("\n");
  const g = parseCsv(csv);
  const p = guessProfile(g, 0);
  assert.equal(p.installments, 3); // "Quantidade de Parcelas", não "Número da Parcela"
  const src = rowsFromGrid(g, 0, p).rows.map((r) => ({ line: r.line, date: r.date, description: r.description, amount: r.amount, origin: r.origin, installments: r.installments }));
  let s = base();
  const plan = buildPlan(s, { kind: "card", cardId: "nu", invoice: null }, src);
  assert.deepEqual(plan[0].installment, { number: 1, total: 10 });
  assert.equal(plan[0].installmentFromTotal, true);
  assert.equal(plan[1].installment, null);
  const r = A.applyImport(s, { kind: "card", cardId: "nu", invoice: null }, plan, TODAY);
  s = r.state;
  assert.equal(r.created, 2); // duas compras
  const parts = s.transactions.filter((t) => t.installment);
  assert.equal(parts.length, 10);
  assert.equal(parts.reduce((a, t) => a + t.amount, 0), 100001);
  assert.deepEqual(parts.slice(0, 2).map((t) => t.amount), [10001, 10000]); // centavo extra na 1ª
  assert.equal(new Set(parts.map((t) => t.invoice)).size, 10); // uma por fatura
  assert.ok(parts.every((t) => t.installment!.purchaseTotal === 100001));
  // reimportar não cria as parcelas de novo
  assert.equal(buildPlan(s, { kind: "card", cardId: "nu", invoice: null }, src).filter((x) => x.include).length, 0);
});
