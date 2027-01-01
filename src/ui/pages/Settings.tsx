import React, { useMemo, useRef, useState } from "react";
import { LuChevronDown, LuChevronUp, LuCopy, LuDownload, LuEye, LuEyeOff, LuRefreshCw, LuUpload } from "react-icons/lu";
import type { Settings as S } from "../../domain/types";
import { todayISO } from "../../domain/dates";
import { ACCENTS, WIDGET_LABELS } from "../../store/defaults";
import { migrate, useApp } from "../../store/store";
import { useUI } from "../ui";
import { Button, Field, IconButton, Modal, Money, Panel, Segmented, Toggle } from "../components/kit";
import * as A from "../../store/actions";
import { balancesById } from "../../domain/ledger";
import { downloadText, toCSV } from "../export";
import { go } from "../router";
import { AccountPanel } from "../components/AccountPanel";
import { APP_VERSION, BUILD, applyUpdate, checkVersion } from "../pwa";
import { ThemePicker } from "../components/ThemePicker";
import { THEMES } from "../themes";
import { InstallPanel } from "../components/InstallPanel";
import { TelegramPanel } from "../components/TelegramPanel";

export function Settings() {
  const { state, run, replace, notify, startEmpty } = useApp();
  const ui = useUI();
  const [clearing, setClearing] = useState(false);
  const [checking, setChecking] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const s = state.settings;
  const setS = (patch: Partial<S>) => run((st) => ({ ...st, settings: { ...st.settings, ...patch } }));
  const backup = () => JSON.stringify(state, null, 1);

  const importFile = async (f: File) => {
    try {
      const next = migrate(JSON.parse(await f.text()));
      if (await ui.confirm({ title: "Restaurar backup?", danger: true, confirmLabel: "Restaurar", text: <>Os dados atuais serão substituídos pelos do arquivo ({next.transactions.length} lançamentos, {next.accounts.length} contas, {next.cards.length} cartões).</> })) {
        replace(next);
        notify("Backup restaurado.");
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : "Arquivo inválido.", "error");
    }
  };

  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); notify(`${what} copiado.`); } catch { notify("Não foi possível copiar aqui.", "error"); }
  };

  const widgets = s.widgets;
  const moveW = (i: number, d: -1 | 1) => {
    const w = [...widgets]; const j = i + d;
    if (j < 0 || j >= w.length) return;
    [w[i], w[j]] = [w[j], w[i]];
    setS({ widgets: w });
  };

  return (
    <div className="page">
      <header className="page-h"><div><p className="eyebrow">Preferências</p><h1>Configurações</h1></div></header>

      <div className="set-grid">
        <AccountPanel />

        <InstallPanel />

        <TelegramPanel />

        <Panel title="Perfil e região">
          <div className="stackf">
            <Field label="Como quer ser chamada?">{(id) => <input id={id} value={s.userName} onChange={(e) => setS({ userName: e.target.value })} maxLength={30} placeholder="Seu nome" />}</Field>
            <dl className="facts">
              <div><dt>Idioma</dt><dd>Português (Brasil)</dd></div>
              <div><dt>Moeda</dt><dd>Real (R$)</dd></div>
              <div><dt>Datas</dt><dd>DD/MM/AAAA</dd></div>
              <div><dt>Números</dt><dd>1.234,56</dd></div>
              <div className="full"><dt>Versão do app</dt><dd>{APP_VERSION}{BUILD !== "dev" ? ` · publicada em ${new Date(BUILD).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}` : " · desenvolvimento"}</dd></div>
            </dl>
            <div className="btn-row">
              <Button variant="soft" icon={<LuRefreshCw />} disabled={checking} onClick={async () => {
                setChecking(true);
                const r = await checkVersion();
                setChecking(false);
                if (r === true) { notify("Versão nova encontrada — atualizando…"); applyUpdate(); }
                else if (r === false) notify(`Você já está na versão mais nova (${APP_VERSION}).`);
                else notify("Não consegui falar com o servidor agora (ele pode estar acordando). Tente de novo em 1 minuto.", "error");
              }}>{checking ? "Procurando…" : "Procurar atualização"}</Button>
            </div>
          </div>
        </Panel>

        <Panel title="Aparência" className="span2">
          <div className="stackf">
            <Field label="Tema" hint="Muda o fundo, os cartões e os textos. Verde continua sendo entrada e vermelho, saída, em qualquer tema.">{() => (
              <ThemePicker mode={s.theme} value={s.palette} onChange={(k) => setS({ palette: k, accent: THEMES[k].accent })} />
            )}</Field>
            <Field label="Modo">{() => <Segmented label="Modo" value={s.theme} onChange={(t) => setS({ theme: t })} options={[{ value: "system", label: "Automático" }, { value: "light", label: "Claro" }, { value: "dark", label: "Escuro" }]} />}</Field>
            <Field label="Cor de destaque" hint="Cada tema já vem com uma cor combinando; troque se preferir.">{() => (
              <div className="accents" role="radiogroup" aria-label="Cor de destaque">
                {Object.entries(ACCENTS).map(([k, a]) => (
                  <button key={k} type="button" role="radio" aria-checked={s.accent === k} className={s.accent === k ? "on" : ""} onClick={() => setS({ accent: k })}>
                    <i style={{ background: `light-dark(${a.light}, ${a.dark})` }} />{a.name}
                  </button>
                ))}
              </div>
            )}</Field>
            <Toggle checked={s.hideValues} onChange={(v) => setS({ hideValues: v })} label="Ocultar valores (modo discreto)" />
          </div>
        </Panel>

        <Panel title="Painel inicial">
          <ul className="rows">
            {widgets.map((w, i) => (
              <li key={w.id} className="row">
                <div className="row-main"><strong>{WIDGET_LABELS[w.id]}</strong></div>
                <div className="row-actions show">
                  <IconButton label="Subir" onClick={() => moveW(i, -1)} disabled={i === 0}><LuChevronUp /></IconButton>
                  <IconButton label="Descer" onClick={() => moveW(i, 1)} disabled={i === widgets.length - 1}><LuChevronDown /></IconButton>
                  <IconButton label={w.visible ? "Ocultar" : "Mostrar"} onClick={() => setS({ widgets: widgets.map((x, k) => (k === i ? { ...x, visible: !x.visible } : x)) })}>{w.visible ? <LuEye /> : <LuEyeOff />}</IconButton>
                </div>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Seus dados">
          <div className="stackf">
            <p className="hint">Os dados ficam salvos na sua conta, no servidor, e aparecem em qualquer aparelho em que você entrar. O backup é um arquivo com tudo — bom para guardar uma cópia sua ou levar para outra conta.</p>
            <div className="btn-row">
              <Button variant="soft" icon={<LuDownload />} onClick={() => downloadText(`plutus-backup-${todayISO()}.json`, backup(), "application/json")}>Baixar backup</Button>
              <Button variant="soft" icon={<LuCopy />} onClick={() => copy(backup(), "Backup")}>Copiar backup</Button>
              <Button variant="soft" icon={<LuUpload />} onClick={() => file.current?.click()}>Restaurar backup</Button>
              <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ""; }} />
            </div>
            <div className="btn-row">
              <Button variant="primary" icon={<LuUpload />} onClick={() => go("importar")}>Importar extrato do banco (OFX, CSV, Excel)</Button>
            </div>
            <div className="btn-row">
              <Button variant="soft" icon={<LuDownload />} onClick={() => downloadText(`plutus-lancamentos-${todayISO()}.csv`, toCSV(state, [...state.transactions].sort((a, b) => a.date.localeCompare(b.date))))}>Exportar lançamentos (CSV)</Button>
              <Button variant="soft" icon={<LuCopy />} onClick={() => copy(toCSV(state, state.transactions), "CSV")}>Copiar CSV</Button>
            </div>
          </div>
        </Panel>

        <Panel title="Zona de cuidado" className="danger-zone">
          <div className="stackf">
            {(
              <div className="danger-item">
                <div>
                  <strong>Zerar movimentações</strong>
                  <p className="hint">Apaga todos os lançamentos (gastos, receitas, compras no cartão, faturas, transferências) e mantém contas, cartões, categorias, orçamentos, recorrências, metas, dívidas e investimentos. Bom para recomeçar ou refazer uma importação.</p>
                </div>
                <Button variant="danger" onClick={() => setClearing(true)} disabled={state.transactions.length === 0}>Zerar movimentações</Button>
              </div>
            )}
            {state.isDemo && <p>Você está usando <b>dados de exemplo</b>. Quando quiser começar de verdade, apague tudo e comece do zero — suas categorias voltam ao padrão.</p>}
            <div className="btn-row">
              <Button variant="danger" onClick={async () => {
                if (await ui.confirm({ title: "Apagar todos os dados?", danger: true, confirmLabel: "Apagar tudo", text: <>Contas, cartões, lançamentos e categorias da sua conta serão apagados. <b>Não dá para desfazer</b> — baixe um backup antes se quiser guardar algo.</> })) {
                  startEmpty(); notify("Tudo apagado. Comece cadastrando uma conta.");
                }
              }}>{state.isDemo ? "Apagar exemplo e começar do zero" : "Apagar todos os dados"}</Button>
              <Button onClick={async () => {
                if (await ui.confirm({ title: "Voltar à tela inicial?", danger: true, confirmLabel: "Apagar e voltar", text: "Os dados da sua conta serão apagados e você volta para a escolha entre começar do zero ou explorar o exemplo. Você continua conectado." })) replace(null);
              }}>Voltar à tela de boas-vindas</Button>
            </div>
          </div>
        </Panel>
      </div>
      {clearing && <ClearMovementsDialog onClose={() => setClearing(false)} onBackup={() => downloadText(`plutus-backup-${todayISO()}.json`, backup(), "application/json")} />}
    </div>
  );
}

const BALANCE_OPTIONS: { value: A.BalanceChoice; label: string; hint: string }[] = [
  { value: "initial", label: "Voltar ao saldo do cadastro", hint: "O saldo que você informou ao criar cada conta. Bom para refazer uma importação desde o começo." },
  { value: "current", label: "Manter o saldo de hoje", hint: "Cada conta continua com o saldo atual, só sem o histórico. Bom para começar a anotar daqui para frente." },
  { value: "zero", label: "Zerar os saldos", hint: "Todas as contas ficam com R$ 0,00." },
];

function ClearMovementsDialog({ onClose, onBackup }: { onClose: () => void; onBackup: () => void }) {
  const { state, run, today } = useApp();
  const [choice, setChoice] = useState<A.BalanceChoice>("initial");
  const [typed, setTyped] = useState("");
  const now = useMemo(() => balancesById(state), [state]);
  const accounts = state.accounts.filter((a) => !a.archived);
  const next = (id: string, initial: number) => (choice === "zero" ? 0 : choice === "current" ? now[id] ?? 0 : initial);
  const ok = typed.trim().toUpperCase() === "ZERAR";
  const confirm = () => {
    if (!ok) return;
    if (run((s) => A.clearMovements(s, choice, today), `${state.transactions.length} lançamentos apagados. Contas, cartões e categorias continuam.`, { undoable: true })) onClose();
  };
  return (
    <Modal title="Zerar movimentações" onClose={onClose} footer={<>
      <Button onClick={onClose}>Cancelar</Button>
      <Button variant="danger" disabled={!ok} onClick={confirm}>Zerar movimentações</Button>
    </>}>
      <div className="stackf">
        <p>Vão ser apagados <b>{state.transactions.length} lançamentos</b>: gastos, receitas, compras no cartão (e parcelas), pagamentos de fatura, transferências e comprovantes ligados a eles.</p>
        <p className="hint">Continuam: contas, cartões, categorias, orçamentos, recorrências (recomeçam a partir de hoje), metas e investimentos (com o valor guardado de hoje) e dívidas (com o saldo devedor de hoje).</p>
        <Field label="Saldo das contas depois de zerar">{() => (
          <div className="choice-list" role="radiogroup" aria-label="Saldo das contas">
            {BALANCE_OPTIONS.map((o) => (
              <label key={o.value} className={`choice ${choice === o.value ? "on" : ""}`}>
                <input type="radio" name="bal" checked={choice === o.value} onChange={() => setChoice(o.value)} />
                <span><b>{o.label}</b><small>{o.hint}</small></span>
              </label>
            ))}
          </div>
        )}</Field>
        {accounts.length > 0 && (
          <table className="ftable compact">
            <thead><tr><th>Conta</th><th className="num">Hoje</th><th className="num">Depois</th></tr></thead>
            <tbody>{accounts.map((a) => (
              <tr key={a.id}><td>{a.name}</td><td className="num"><Money cents={now[a.id] ?? 0} /></td><td className="num"><Money cents={next(a.id, a.initialBalance)} /></td></tr>
            ))}</tbody>
          </table>
        )}
        <div className="btn-row"><Button variant="soft" icon={<LuDownload />} onClick={onBackup}>Baixar backup antes (recomendado)</Button></div>
        <Field label="Para confirmar, digite ZERAR" hint="Logo depois ainda dá para desfazer pelo aviso que aparece embaixo.">{(id) => (
          <input id={id} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" onKeyDown={(e) => { if (e.key === "Enter") confirm(); }} placeholder="ZERAR" />
        )}</Field>
      </div>
    </Modal>
  );
}
