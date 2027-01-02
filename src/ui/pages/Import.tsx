import React, { useEffect, useMemo, useRef, useState } from "react";
import { LuArrowLeft, LuCircleAlert, LuCircleCheck, LuCreditCard, LuFileUp, LuInfo, LuLandmark, LuUpload, LuZap } from "react-icons/lu";
import type { AppState, ImportProfile, MonthKey } from "../../domain/types";
import { addMonthsToKey, formatDate, formatMonth } from "../../domain/dates";
import { formatBRL, sum } from "../../domain/money";
import { invoiceDates, invoiceForPurchase } from "../../domain/invoices";
import { balancesById } from "../../domain/ledger";
import { decodeBytes, isOfx, lastPurchaseDay, parseOfx, type OfxStatement } from "../../domain/importers/ofx";
import { findHeader, guessProfile, headerSignature, parseCsv, rowsFromGrid, type Grid } from "../../domain/importers/csv";
import { buildPlan, normText, summarizePlan, type ImportRow, type ImportTarget, type RowAction, type SourceRow } from "../../domain/importers/plan";
import * as A from "../../store/actions";
import { useApp } from "../../store/store";
import { readXlsx } from "../xlsx";
import { go } from "../router";
import { Badge, Button, Empty, Field, Money, Panel, Segmented, Toggle } from "../components/kit";
import { CategorySelect, SourceSelect } from "../components/pickers";
import { RuleForm, blankRule, type RuleDraft } from "./Rules";

type Loaded =
  | { kind: "ofx"; name: string; statements: OfxStatement[]; index: number }
  | { kind: "grid"; name: string; grid: Grid; header: number; profile: ImportProfile; signature: string; known: boolean };

const ACTION_LABEL: Record<RowAction, string> = {
  expense: "Despesa", income: "Receita", transfer: "Transferência", card_payment: "Pagamento de fatura",
  purchase: "Compra", refund: "Estorno/crédito", match: "Conciliar com lançado", skip: "Ignorar",
};

function guessTargetFromOfx(state: AppState, st: OfxStatement): ImportTarget | null {
  const org = normText(st.org);
  const hit = (s: string) => {
    const n = normText(s);
    return n && (org.includes(n) || n.split(" ").some((w) => w.length > 3 && org.includes(w)) || (/nubank|nu /.test(n + " ") && org.includes("nu pagamentos")));
  };
  if (st.kind === "card") {
    const c = state.cards.find((x) => !x.archived && hit(`${x.institution} ${x.name}`)) ?? state.cards.find((x) => !x.archived);
    if (!c) return null;
    const lp = lastPurchaseDay(st);
    return { kind: "card", cardId: c.id, invoice: lp ? invoiceForPurchase(c, lp) : null };
  }
  const a = state.accounts.find((x) => !x.archived && hit(`${x.institution} ${x.name}`)) ?? state.accounts.find((x) => !x.archived);
  return a ? { kind: "account", accountId: a.id } : null;
}

export function Import() {
  const { state, run, today, notify } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [target, setTarget] = useState<ImportTarget | null>(null);
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [filter, setFilter] = useState<"all" | "new" | "review">("all");
  const [done, setDone] = useState<{ created: number; matched: number; target: ImportTarget; balance: { value: number; date: string } | null } | null>(null);
  const [drag, setDrag] = useState(false);
  const [ruleDraft, setRuleDraft] = useState<RuleDraft | null>(null);
  const [pendingRule, setPendingRule] = useState<string | null>(null);

  const accounts = state.accounts.filter((a) => !a.archived);
  const cards = state.cards.filter((c) => !c.archived);

  const source: SourceRow[] = useMemo(() => {
    if (!loaded) return [];
    if (loaded.kind === "ofx") {
      const st = loaded.statements[loaded.index];
      return st.transactions.map((t, i) => ({ line: i + 1, date: t.date, description: t.memo || t.name || t.type, amount: t.amount, fitid: t.fitid }));
    }
    return rowsFromGrid(loaded.grid, loaded.header, loaded.profile).rows.map((r) => ({ line: r.line, date: r.date, description: r.description, amount: r.amount, origin: r.origin, installments: r.installments }));
  }, [loaded]);

  const plan = (t: ImportTarget | null, src = source) => setRows(t && src.length ? buildPlan(state, t, src) : null);

  // regra criada aqui na revisão: aplica nas linhas que ela pega, sem desfazer o que você já ajustou nas outras
  useEffect(() => {
    if (!pendingRule || !rows || !target || !(state.rules ?? []).some((r) => r.id === pendingRule)) return;
    const fresh = buildPlan(state, target, rows.map((r) => ({ line: r.line, date: r.date, description: r.description, amount: r.amount })));
    setRows(rows.map((r, i) => {
      const f = fresh[i];
      if (f?.rule !== pendingRule || r.state === "imported") return r;
      return { ...r, action: f.action, include: f.include, state: f.state === "ignored" ? "ignored" : r.state, categoryId: f.categoryId, label: f.label, tags: f.tags, toAccountId: f.toAccountId, reason: f.reason, rule: f.rule };
    }));
    setPendingRule(null);
  }, [pendingRule, state.rules]); // eslint-disable-line react-hooks/exhaustive-deps
  const ofxIndex = loaded?.kind === "ofx" ? loaded.index : -1;
  // trocou de extrato dentro do mesmo OFX: refaz a proposta
  useEffect(() => { if (ofxIndex > 0) plan(target); }, [ofxIndex]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = async (file: File) => {
    try {
      setDone(null);
      const name = file.name;
      if (/\.xlsx$/i.test(name)) {
        const grid = await readXlsx(file);
        loadGrid(name, grid);
        return;
      }
      if (/\.pdf$/i.test(name)) throw new Error("PDF ainda não é aceito. No app do banco, procure exportar como OFX ou CSV.");
      if (/\.xls$/i.test(name)) throw new Error("Planilhas .xls antigas não são aceitas. Salve como .xlsx ou CSV.");
      const text = decodeBytes(new Uint8Array(await file.arrayBuffer()));
      if (isOfx(text)) {
        const statements = parseOfx(text);
        const l: Loaded = { kind: "ofx", name, statements, index: 0 };
        setLoaded(l);
        const t = guessTargetFromOfx(state, statements[0]);
        setTarget(t);
        const st = statements[0];
        setRows(t && st.transactions.length ? buildPlan(state, t, st.transactions.map((x, i) => ({ line: i + 1, date: x.date, description: x.memo || x.name || x.type, amount: x.amount, fitid: x.fitid }))) : null);
      } else loadGrid(name, parseCsv(text));
    } catch (e) {
      notify(e instanceof Error ? e.message : "Não consegui ler esse arquivo.", "error");
    }
  };

  const loadGrid = (name: string, grid: Grid) => {
    if (grid.length < 2) throw new Error("A planilha está vazia ou só tem cabeçalho.");
    const header = findHeader(grid);
    const signature = headerSignature(grid, header);
    const saved = state.settings.importProfiles?.[signature];
    const guess = guessProfile(grid, header);
    // formato lembrado de antes desta versão não tinha a coluna de origem: completa com o palpite
    const profile = saved ? { ...saved, origin: saved.origin !== undefined ? saved.origin : guess.origin, installments: saved.installments !== undefined ? saved.installments : guess.installments } : guess;
    setLoaded({ kind: "grid", name, grid, header, profile, signature, known: !!saved });
    const t: ImportTarget | null = accounts[0] ? { kind: "account", accountId: accounts[0].id } : null;
    setTarget(t);
    setRows(null); // primeiro confere as colunas
  };

  const changeTarget = (t: ImportTarget) => { setTarget(t); plan(t); };
  const setRow = (id: string, patch: Partial<ImportRow>) => setRows((rs) => rs!.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const doImport = () => {
    if (!rows || !target) return;
    let result = { created: 0, matched: 0 };
    const ok = run((s) => {
      const r = A.applyImport(s, target, rows, today);
      result = r;
      let next = r.state;
      if (loaded?.kind === "grid") next = { ...next, settings: { ...next.settings, importProfiles: { ...(next.settings.importProfiles ?? {}), [loaded.signature]: loaded.profile } } };
      return next;
    }, undefined, { undoable: true });
    if (ok) {
      const st = loaded?.kind === "ofx" ? loaded.statements[loaded.index] : null;
      setDone({ ...result, target, balance: st && st.kind === "bank" && st.balance != null && st.balanceDate ? { value: st.balance, date: st.balanceDate } : null });
      notify(`${result.created} lançamentos importados${result.matched ? `, ${result.matched} conciliados` : ""}.`);
      setRows(null);
      setLoaded(null);
    }
  };

  // ---------------------------------------------------------------- telas

  if (done) {
    const accId = done.target.kind === "account" ? done.target.accountId : null;
    const appOnDate = accId && done.balance ? A.balanceOn(state, accId, done.balance.date) : null;
    const diff = done.balance && appOnDate != null ? done.balance.value - appOnDate : 0;
    return (
      <div className="page">
        <header className="page-h"><div><p className="eyebrow">Importar extrato</p><h1>Pronto</h1></div></header>
        <Panel>
          <div className="imp-done">
            <LuCircleCheck size={40} />
            <h2>{done.created} lançamentos importados{done.matched ? ` e ${done.matched} conciliados` : ""}</h2>
            <p className="hint">Se algo saiu errado, use “Desfazer” no aviso de baixo ou exclua pela lista de lançamentos.</p>
            {done.balance && accId && (
              <div className={`imp-bal ${diff ? "warn" : "ok"}`}>
                <p>Saldo segundo o banco em {formatDate(done.balance.date)}: <b>{formatBRL(done.balance.value)}</b> · no Plutus: <b>{formatBRL(appOnDate!)}</b></p>
                {diff !== 0 ? (
                  <>
                    <p className="hint">A diferença de {formatBRL(Math.abs(diff))} costuma ser o saldo inicial da conta, que ainda não bate com o banco.</p>
                    <Button variant="primary" onClick={() => run((s) => A.matchBankBalance(s, accId, done.balance!.value, done.balance!.date), "Saldo inicial ajustado — agora bate com o banco.", { undoable: true }) && setDone({ ...done })}>Ajustar saldo inicial para bater</Button>
                  </>
                ) : <p className="hint">Os saldos batem.</p>}
              </div>
            )}
            <div className="btn-row">
              <Button variant="soft" onClick={() => go("lancamentos")}>Ver lançamentos</Button>
              <Button variant="primary" icon={<LuUpload />} onClick={() => setDone(null)}>Importar outro arquivo</Button>
            </div>
          </div>
        </Panel>
      </div>
    );
  }

  if (!loaded) {
    return (
      <div className="page">
        <header className="page-h"><div><p className="eyebrow">Seus dados</p><h1>Importar extrato</h1></div></header>
        <div className={`drop ${drag ? "on" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) open(f); }}>
          <LuFileUp size={34} />
          <strong>Arraste o arquivo aqui</strong>
          <span>ou</span>
          <Button variant="primary" icon={<LuUpload />} onClick={() => fileRef.current?.click()}>Escolher arquivo</Button>
          <small>OFX (recomendado), CSV ou Excel (.xlsx)</small>
          <input ref={fileRef} type="file" hidden accept=".ofx,.qfx,.csv,.txt,.xlsx" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) open(f); }} />
        </div>
        {accounts.length === 0 && cards.length === 0 && <p className="hint"><LuCircleAlert /> Cadastre antes a conta ou o cartão que vai receber os lançamentos.</p>}
        <div className="imp-help">
          <Panel title="Onde baixar o OFX">
            <ul className="mini">
              <li><b>Nubank</b><span>Cartão: fatura → “Exportar fatura” · Conta: extrato → exportar</span></li>
              <li><b>Banco do Brasil</b><span>Extrato → “Salvar/Exportar” → OFX (Money)</span></li>
              <li><b>Inter</b><span>Extrato → exportar → OFX ou CSV</span></li>
              <li><b>Mercado Pago</b><span>Atividade → relatórios → extrato em CSV/Excel</span></li>
            </ul>
            <p className="hint">Os nomes dos menus mudam com as atualizações dos apps — se não achar, procure por “exportar”.</p>
          </Panel>
          <Panel title="O que acontece">
            <ul className="tips">
              <li><LuInfo />Nada é salvo antes de você revisar linha por linha.</li>
              <li><LuInfo />A categoria é sugerida pelo que você já lançou e por palavras-chave.</li>
              <li><LuInfo />Reimportar o mesmo arquivo não duplica; lançamentos parecidos com os que você fez à mão são marcados.</li>
              <li><LuInfo />Pagamento de fatura e saldo de fatura anterior não viram despesa.</li>
            </ul>
          </Panel>
        </div>
      </div>
    );
  }

  const st = loaded.kind === "ofx" ? loaded.statements[loaded.index] : null;
  const summary = rows ? summarizePlan(rows) : null;
  const fileSum = sum(source.map((r) => r.amount));
  const visible = rows?.filter((r) => filter === "all" || (filter === "new" ? r.state === "new" && r.action !== "skip" : r.state !== "new" || r.action === "skip" || r.reason));
  const card = target?.kind === "card" ? state.cards.find((c) => c.id === target.cardId) : undefined;
  const rowActions = (r: ImportRow): RowAction[] => target?.kind === "card"
    ? ["purchase", "refund", "skip"]
    : [...(r.matchTxId ? ["match" as RowAction] : []), ...(r.amount < 0 ? ["expense", "transfer", "card_payment", "skip"] : ["income", "transfer", "skip"]) as RowAction[]];

  return (
    <div className="page imp">
      <header className="page-h">
        <div><p className="eyebrow">Importar · {loaded.name}</p><h1>{rows ? "Revisar" : "Conferir colunas"}</h1></div>
        <div className="h-actions">
          <Button variant="soft" icon={<LuZap />} onClick={() => go("regras")}>Regras automáticas</Button>
          <Button icon={<LuArrowLeft />} onClick={() => { setLoaded(null); setRows(null); }}>Outro arquivo</Button>
        </div>
      </header>

      <Panel title="Para onde vão os lançamentos">
        <div className="grid2">
          <Field label="Destino">{(id) => (
            <SourceSelect id={id} value={target ? (target.kind === "account" ? "acc:" + target.accountId : "card:" + target.cardId) : null}
              accounts={accounts} cards={cards} balances={balancesById(state)}
              onChange={(v) => {
                if (!v) return;
                const [k, x] = v.split(":");
                if (k === "card") {
                  const c = state.cards.find((y) => y.id === x)!;
                  const lp = st?.kind === "card" ? lastPurchaseDay(st) : null;
                  changeTarget({ kind: "card", cardId: x, invoice: lp ? invoiceForPurchase(c, lp) : null });
                } else changeTarget({ kind: "account", accountId: x });
              }} />
          )}</Field>
          {target?.kind === "card" && card && (
            <Field label="Fatura" hint={target.invoice ? `Fecha ${formatDate(invoiceDates(card, target.invoice).closingDate)} · vence ${formatDate(invoiceDates(card, target.invoice).dueDate)}` : "Cada compra vai para a fatura da sua data, pelo dia de fechamento do cartão."}>{(id) => (
              <select id={id} value={target.invoice ?? ""} onChange={(e) => changeTarget({ ...target, invoice: (e.target.value || null) as MonthKey | null })}>
                <option value="">Pela data de cada compra</option>
                {Array.from({ length: 8 }, (_, i) => addMonthsToKey(invoiceForPurchase(card, source[0]?.date ?? today), i - 4)).map((k) => <option key={k} value={k}>Fatura de {formatMonth(k)}</option>)}
              </select>
            )}</Field>
          )}
        </div>
        {st && (
          <p className="hint imp-meta">
            {st.kind === "card" ? <LuCreditCard /> : <LuLandmark />} {st.org || "Banco"} · {st.kind === "card" ? "extrato de cartão" : "extrato de conta"}
            {st.start && st.end && ` · ${formatDate(st.start)} a ${formatDate(st.end)}`} · {st.transactions.length} transações
            {loaded.kind === "ofx" && loaded.statements.length > 1 && (
              <select aria-label="Extrato" value={loaded.index} onChange={(e) => { const index = Number(e.target.value); setLoaded({ ...loaded, index }); const t = guessTargetFromOfx(state, loaded.statements[index]); setTarget(t); }}>
                {loaded.statements.map((s, i) => <option key={i} value={i}>Extrato {i + 1} ({s.kind === "card" ? "cartão" : "conta"})</option>)}
              </select>
            )}
          </p>
        )}
        {st && st.kind === "card" && target?.kind === "account" && <p className="hint warn-text"><LuCircleAlert /> Este arquivo é de cartão de crédito — escolha um cartão como destino.</p>}
        {st && st.kind === "bank" && target?.kind === "card" && <p className="hint warn-text"><LuCircleAlert /> Este arquivo é de conta — escolha uma conta como destino.</p>}
      </Panel>

      {loaded.kind === "grid" && !rows && (
        <ColumnMapper loaded={loaded} onChange={(l) => setLoaded(l)} onDone={() => plan(target)} canContinue={!!target} />
      )}

      {st && st.transactions.length === 0 && (
        <Panel><Empty title="Esse extrato não tem transações" text={st.balance != null ? `O arquivo só traz o saldo: ${formatBRL(st.balance)} em ${formatDate(st.balanceDate)}. Exporte um período com movimentações — ou use esse saldo para acertar a conta.` : "Exporte um período com movimentações."}
          action={st.kind === "bank" && st.balance != null && st.balanceDate && target?.kind === "account" ? (
            <Button variant="soft" onClick={() => run((s) => A.matchBankBalance(s, target.accountId, st.balance!, st.balanceDate!), `Saldo ajustado: ${formatBRL(st.balance!)} em ${formatDate(st.balanceDate)}.`, { undoable: true })}>
              Ajustar “{state.accounts.find((a) => a.id === target.accountId)?.name}” para {formatBRL(st.balance)} em {formatDate(st.balanceDate)}
            </Button>
          ) : undefined} /></Panel>
      )}

      {rows && summary && visible && (
        <>
          <div className="toolbar">
            <Segmented label="Mostrar" value={filter} onChange={setFilter} options={[
              { value: "all", label: `Todas (${rows.length})` },
              { value: "new", label: `Novas (${rows.filter((r) => r.state === "new" && r.action !== "skip").length})` },
              { value: "review", label: `Atenção (${rows.filter((r) => r.state !== "new" || r.action === "skip" || r.reason).length})` },
            ]} />
            <button className="chip" onClick={() => setRows(rows.map((r) => (r.state === "new" && r.action !== "skip" ? { ...r, include: true } : r)))}>Marcar novas</button>
            <button className="chip" onClick={() => setRows(rows.map((r) => ({ ...r, include: false })))}>Desmarcar todas</button>
          </div>
          {st && st.balance != null && st.kind === "card" && (
            <p className="hint imp-check">Conferência: as linhas do arquivo somam <b>{formatBRL(-fileSum)}</b>; o banco informa saldo de <b>{formatBRL(-st.balance)}</b>{Math.abs(fileSum - st.balance) <= 2 ? " — o arquivo está completo." : " — pode faltar alguma linha no arquivo."}</p>
          )}
          <Panel className="imp-table">
            <div className="scroll">
              <table className="ftable">
                <thead><tr><th aria-label="Importar" /><th>Data</th><th>Descrição</th><th className="num">Valor</th><th>Tipo</th><th>Categoria / detalhe</th></tr></thead>
                <tbody>
                  {visible.map((r) => (
                    <tr key={r.id} className={`${r.include && r.action !== "skip" ? "" : "off"} st-${r.state}`}>
                      <td><input type="checkbox" aria-label={`Importar linha ${r.line}`} checked={r.include && r.action !== "skip"} disabled={r.action === "skip"} onChange={(e) => setRow(r.id, { include: e.target.checked })} /></td>
                      <td className="nowrap">{formatDate(r.date).slice(0, 5)}<small className="yr">/{r.date.slice(2, 4)}</small></td>
                      <td className="imp-desc">
                        <input value={r.label} onChange={(e) => setRow(r.id, { label: e.target.value })} aria-label="Descrição" />
                        <small>{r.label !== r.description && r.description}{r.installment && <Badge tone="accent">{r.installmentFromTotal ? `em ${r.installment.total}x (valor total)` : `parcela ${r.installment.number}/${r.installment.total}`}</Badge>}</small>
                        {r.reason && <small className={`imp-reason ${r.state}`}>{r.reason}</small>}
                        {!r.rule && r.state !== "imported" && (
                          <button type="button" className="linkish imp-rule" onClick={() => setRuleDraft(blankRule({
                            terms: r.label.toLowerCase(), name: r.label, direction: r.amount < 0 ? "out" : "in",
                            categoryId: r.action === "income" || r.action === "expense" || r.action === "purchase" || r.action === "refund" ? r.categoryId : null,
                            transferTo: r.action === "transfer" ? r.toAccountId : null, ignore: r.action === "skip",
                          }))}><LuZap /> criar regra</button>
                        )}
                      </td>
                      <td className="num"><Money cents={r.amount} tone={r.amount > 0 ? "in" : "out"} sign /></td>
                      <td>
                        <select aria-label="Tipo" value={r.action} onChange={(e) => {
                          const action = e.target.value as RowAction;
                          setRow(r.id, { action, include: action !== "skip", state: r.state === "ignored" && action !== "skip" ? "new" : r.state });
                        }}>
                          {rowActions(r).map((a) => <option key={a} value={a}>{ACTION_LABEL[a]}</option>)}
                        </select>
                      </td>
                      <td className="imp-cat">
                        {(r.action === "expense" || r.action === "purchase" || r.action === "refund" || r.action === "income") && (
                          <CategorySelect kind={r.action === "income" ? "income" : "expense"} value={r.categoryId} onChange={(v) => setRow(r.id, { categoryId: v })} categories={state.categories} />
                        )}
                        {r.action === "transfer" && (
                          <SourceSelect compact rawAccounts ariaLabel="Outra conta" value={r.toAccountId} accounts={accounts.filter((a) => target?.kind !== "account" || a.id !== target.accountId)} onChange={(v) => setRow(r.id, { toAccountId: v })} emptyLabel={r.amount < 0 ? "Para qual conta?" : "De qual conta?"} />
                        )}
                        {r.action === "card_payment" && (
                          <div className="imp-pay">
                            <select aria-label="Cartão" value={r.cardId ?? ""} onChange={(e) => { const c = state.cards.find((x) => x.id === e.target.value); setRow(r.id, { cardId: c?.id ?? null, invoice: c ? invoiceForPurchase(c, r.date) : null }); }}>
                              <option value="">Cartão…</option>
                              {cards.map((c) => <option key={c.id} value={c.id}>{c.nickname || c.name}</option>)}
                            </select>
                            {r.cardId && (() => {
                              const c = state.cards.find((x) => x.id === r.cardId)!;
                              const base = invoiceForPurchase(c, r.date);
                              return (
                                <select aria-label="Fatura paga" value={r.invoice ?? ""} onChange={(e) => setRow(r.id, { invoice: e.target.value })}>
                                  {[-2, -1, 0, 1].map((n) => addMonthsToKey(base, n)).map((k) => <option key={k} value={k}>Fatura {formatMonth(k)}</option>)}
                                </select>
                              );
                            })()}
                          </div>
                        )}
                        {r.action === "match" && <small className="hint">Marca o lançamento existente como pago</small>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <div className="imp-bar">
            <span><b>{summary.selected}</b> para importar · saídas <Money cents={summary.out} tone="out" /> · entradas <Money cents={summary.in} tone="in" />
              {summary.imported > 0 && <> · {summary.imported} já importadas</>}{summary.duplicates > 0 && <> · {summary.duplicates} possíveis duplicatas</>}</span>
            <Button variant="primary" icon={<LuUpload />} onClick={doImport} disabled={!summary.selected}>Importar {summary.selected}</Button>
          </div>
        </>
      )}
      {ruleDraft && <RuleForm draft={ruleDraft} onClose={() => setRuleDraft(null)} onSaved={(id) => setPendingRule(id)} />}
    </div>
  );
}

function ColumnMapper({ loaded, onChange, onDone, canContinue }: { loaded: Extract<Loaded, { kind: "grid" }>; onChange: (l: Loaded) => void; onDone: () => void; canContinue: boolean }) {
  const { grid, header, profile } = loaded;
  const cols = grid[header].map((h, i) => ({ i, label: h || `Coluna ${i + 1}` }));
  const parsed = rowsFromGrid(grid, header, profile);
  const set = (p: Partial<ImportProfile>) => onChange({ ...loaded, profile: { ...profile, ...p } });
  const sel = (label: string, value: number | null, onSet: (v: number | null) => void, allowNone = false) => (
    <Field label={label}>{(id) => (
      <select id={id} value={value ?? ""} onChange={(e) => onSet(e.target.value === "" ? null : Number(e.target.value))}>
        {allowNone && <option value="">—</option>}
        {cols.map((c) => <option key={c.i} value={c.i}>{c.label}</option>)}
      </select>
    )}</Field>
  );
  const twoCols = profile.amount == null;
  const noValue = parsed.skipped.filter((s) => s.reason === "sem valor").length;
  const firstNoValue = parsed.skipped.find((s) => s.reason === "sem valor");
  const noValueSample = firstNoValue && profile.amount != null ? grid[firstNoValue.line - 1]?.[profile.amount] ?? "" : "";
  const onlyIn = parsed.rows.length >= 5 && parsed.rows.every((r) => r.amount > 0);
  return (
    <Panel title="Quais colunas são o quê?" action={loaded.known ? <Badge tone="ok">Formato reconhecido</Badge> : undefined}>
      <div className="stackf">
        <div className="grid2">
          <Field label="Linha do cabeçalho">{(id) => (
            <select id={id} value={header} onChange={(e) => {
              const h = Number(e.target.value);
              onChange({ ...loaded, header: h, profile: guessProfile(grid, h), signature: headerSignature(grid, h) });
            }}>
              {grid.slice(0, 15).map((r, i) => <option key={i} value={i}>Linha {i + 1}: {r.slice(0, 4).join(" · ").slice(0, 60)}</option>)}
            </select>
          )}</Field>
          {sel("Data", profile.date, (v) => set({ date: v ?? 0 }))}
          {sel("Descrição", profile.description, (v) => set({ description: v ?? 0 }))}
          {sel("Complemento da descrição (opcional)", profile.description2 ?? null, (v) => set({ description2: v }), true)}
          <Field label="Valor está em">{() => (
            <Segmented label="Valor" value={twoCols ? "two" : "one"} onChange={(v) => set(v === "one" ? { amount: profile.debit ?? 0, debit: null, credit: null } : { amount: null, debit: 0, credit: 1 })}
              options={[{ value: "one", label: "Uma coluna" }, { value: "two", label: "Débito e crédito" }]} />
          )}</Field>
          {twoCols ? (
            <>{sel("Débito (saídas)", profile.debit, (v) => set({ debit: v }), true)}{sel("Crédito (entradas)", profile.credit, (v) => set({ credit: v }), true)}</>
          ) : sel("Valor", profile.amount, (v) => set({ amount: v }))}
          {sel("Conta ou cartão (opcional)", profile.origin ?? null, (v) => set({ origin: v }), true)}
          {sel("Quantidade de parcelas (opcional)", profile.installments ?? null, (v) => set({ installments: v }), true)}
          <Field label="Formato da data">{(id) => (
            <select id={id} value={profile.dateFormat} onChange={(e) => set({ dateFormat: e.target.value as ImportProfile["dateFormat"] })}>
              <option value="dmy">DD/MM/AAAA</option><option value="ymd">AAAA-MM-DD</option><option value="mdy">MM/DD/AAAA</option>
            </select>
          )}</Field>
        </div>
        <Toggle checked={profile.positiveIsExpense} onChange={(v) => set({ positiveIsExpense: v })} label="Gastos aparecem como valor positivo (comum em faturas de cartão)" />
        <div className="scroll">
          <table className="ftable compact">
            <thead><tr><th>Linha</th><th>Data</th><th>Descrição</th><th className="num">Valor</th></tr></thead>
            <tbody>{parsed.rows.slice(0, 6).map((r) => (
              <tr key={r.line}><td>{r.line}</td><td>{formatDate(r.date)}</td><td>{r.description}</td><td className="num"><Money cents={r.amount} tone={r.amount > 0 ? "in" : "out"} sign /></td></tr>
            ))}</tbody>
          </table>
        </div>
        <p className="hint">{parsed.rows.length} linhas lidas{parsed.skipped.length ? ` · ${parsed.skipped.length} ignoradas (${[...new Set(parsed.skipped.map((s) => s.reason))].join(", ")})` : ""}. Confira se as saídas estão negativas e as entradas positivas.</p>
        {noValue > 0 && noValue >= Math.max(2, (parsed.rows.length + parsed.skipped.length) * 0.1) && (
          <p className="auth-err" role="alert"><b>{noValue} linhas ficaram de fora porque o valor não foi entendido</b> (ex.: “{noValueSample}”). Confira se a coluna “Valor” está certa antes de continuar — senão esses lançamentos não entram.</p>
        )}
        {onlyIn && <p className="auth-err" role="alert">Todas as linhas lidas são <b>entradas</b> — nenhum gasto. Isso raramente está certo: confira a coluna de valor e o sinal.</p>}
        {profile.origin != null && <p className="hint">Este arquivo junta conta e cartão. Na revisão, só entra o que for do destino escolhido; depois importe de novo escolhendo o outro.</p>}
        <div className="btn-row"><Button variant="primary" onClick={onDone} disabled={!canContinue || parsed.rows.length === 0}>Continuar para a revisão</Button></div>
      </div>
    </Panel>
  );
}
