import React, { useCallback, useEffect, useId, useState } from "react";
import {
  LuArrowLeftRight, LuCalendarDays, LuChartColumn, LuChartLine, LuCreditCard, LuEye, LuEyeOff, LuLayoutDashboard,
  LuMenu, LuPiggyBank, LuPlus, LuRepeat, LuSettings, LuSparkles, LuTags, LuTarget, LuWallet, LuX, LuUndo2,
  LuCloud, LuCloudOff, LuLoaderCircle, LuHistory, LuLogOut, LuDownload, LuHandCoins, LuInbox, LuTrendingUp, LuZap,
} from "react-icons/lu";
import { applyLook, rememberedLook, type Look } from "./themes";
import { useStore } from "../store/store";
import { useUI } from "./ui";
import { go, useRoute, type Page } from "./router";
import { Button, IconButton } from "./components/kit";
import { TxForm } from "./components/TxForm";
import { PayForm } from "./components/PayForm";
import { Dashboard } from "./pages/Dashboard";
import { Transactions } from "./pages/Transactions";
import { Accounts } from "./pages/Accounts";
import { Cards } from "./pages/Cards";
import { Cashflow } from "./pages/Cashflow";
import { Categories } from "./pages/Categories";
import { Settings } from "./pages/Settings";
import { Recurrences } from "./pages/Recurrences";
import { Budgets } from "./pages/Budgets";
import { Calendar } from "./pages/Calendar";
import { Goals } from "./pages/Goals";
import { Reports } from "./pages/Reports";
import { Import } from "./pages/Import";
import { Debts } from "./pages/Debts";
import { Investments } from "./pages/Investments";
import { Rules } from "./pages/Rules";
import { Inbox } from "./pages/Inbox";
import { useInbox, useInboxPolling } from "./inbox";
import { Loading, Login, Unreachable } from "./pages/Login";
import { applyUpdate, useAppUpdated, useInstall, useUpdateAvailable } from "./pwa";

const NAV: { page: Page; label: string; icon: React.ReactNode }[] = [
  { page: "inicio", label: "Visão geral", icon: <LuLayoutDashboard /> },
  { page: "lancamentos", label: "Lançamentos", icon: <LuArrowLeftRight /> },
  { page: "entrada", label: "Caixa de entrada", icon: <LuInbox /> },
  { page: "contas", label: "Contas", icon: <LuWallet /> },
  { page: "cartoes", label: "Cartões", icon: <LuCreditCard /> },
  { page: "fluxo", label: "Fluxo de caixa", icon: <LuChartLine /> },
  { page: "calendario", label: "Calendário", icon: <LuCalendarDays /> },
  { page: "orcamentos", label: "Orçamentos", icon: <LuPiggyBank /> },
  { page: "metas", label: "Metas", icon: <LuTarget /> },
  { page: "dividas", label: "Dívidas", icon: <LuHandCoins /> },
  { page: "investimentos", label: "Investimentos", icon: <LuTrendingUp /> },
  { page: "relatorios", label: "Relatórios", icon: <LuChartColumn /> },
  { page: "recorrencias", label: "Recorrências", icon: <LuRepeat /> },
  { page: "categorias", label: "Categorias", icon: <LuTags /> },
  { page: "regras", label: "Regras", icon: <LuZap /> },
];
function Logo() {
  const gid = "logo-toast-" + useId().replace(/[^a-zA-Z0-9_-]/g, ""); // id único: o logo aparece mais de uma vez na página
  return (
    <span className="logo" aria-label="Plutus">
      <svg className="logo-default" viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">
        <rect x="2" y="2" width="28" height="28" rx="9" fill="var(--accent)" />
        <path d="M9 21.5c3.2-1.6 5.2-4.6 6-9.5.8 4.9 2.8 7.9 7 9.5" fill="none" stroke="var(--on-accent)" strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="15" cy="9" r="1.9" fill="var(--on-accent)" />
      </svg>
      {/* tema Toasts: o símbolo tostado numa fatia de pão (o prato vem do CSS) */}
      <svg className="logo-toast" viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">
        <defs>
          <radialGradient id={gid} cx="50%" cy="58%" r="60%">
            <stop offset="0" stopColor="#f0c07c" />
            <stop offset=".7" stopColor="#f6d9a4" />
            <stop offset="1" stopColor="#f3cf94" />
          </radialGradient>
        </defs>
        <path d="M6.2 27.2V14.6C3.7 13.7 2.9 11.2 4 9C5.6 5.8 10.1 4.2 16 4.2S26.4 5.8 28 9c1.1 2.2.3 4.7-2.2 5.6v12.6c0 1.2-1 2.1-2.1 2.1H8.3c-1.2 0-2.1-.9-2.1-2.1Z" fill={`url(#${gid})`} stroke="#a8642c" strokeWidth="2.2" strokeLinejoin="round" />
        <path d="M10.4 23.6c2.6-1.3 4.2-3.8 4.9-7.8.7 4 2.3 6.5 5.7 7.8" fill="none" stroke="#7a4118" strokeWidth="2.1" strokeLinecap="round" />
        <circle cx="15.4" cy="12.4" r="1.6" fill="#7a4118" />
      </svg>
      <b>plutus</b>
    </span>
  );
}

function useTheme(settings: { theme: Look["mode"]; palette: string; accent: string } | undefined) {
  const mode = settings?.theme, palette = settings?.palette, accent = settings?.accent;
  useEffect(() => {
    // antes do login não há configurações: usa o visual lembrado deste aparelho
    if (!mode || !palette || !accent) { const r = rememberedLook(); if (r) applyLook(r); return; }
    applyLook({ mode, palette, accent });
  }, [mode, palette, accent]);
}

function Onboarding() {
  const { startEmpty, startDemo, localData, importLocal, user, logout } = useStore();
  return (
    <div className="onb">
      <div className="onb-in">
        <Logo />
        <h1>Seu dinheiro, claro em poucos segundos.</h1>
        <p>Contas, cartões, faturas e parcelas num lugar só — e uma projeção de quanto você vai ter nos próximos dias, sem confundir dinheiro disponível com dinheiro previsto.</p>
        <div className="onb-choices">
          {localData && (
            <button className="onb-c primary wide" onClick={importLocal}>
              <LuHistory size={22} />
              <strong>Trazer os dados deste navegador</strong>
              <small>Encontrei dados da versão anterior salvos aqui ({localData.transactions.length} lançamentos, {localData.accounts.length} contas, {localData.cards.length} cartões). Eles passam a ficar na sua conta.</small>
            </button>
          )}
          <button className={`onb-c ${localData ? "" : "primary"}`} onClick={startEmpty}>
            <LuSparkles size={22} />
            <strong>Começar do zero</strong>
            <small>Categorias prontas; você cadastra suas contas e cartões.</small>
          </button>
          <button className="onb-c" onClick={startDemo}>
            <LuLayoutDashboard size={22} />
            <strong>Explorar com dados de exemplo</strong>
            <small>Seis meses fictícios para testar tudo. Identificados como exemplo e apagáveis a qualquer momento.</small>
          </button>
        </div>
        <p className="onb-note">Conectado como <b>{user?.email}</b>. Tudo é salvo na sua conta automaticamente. <button className="linkish" onClick={logout}>Sair</button></p>
      </div>
    </div>
  );
}

function SetupGuide() {
  const { state } = useStore();
  const ui = useUI();
  if (!state || state.isDemo) return null;
  const steps = [
    { done: state.accounts.length > 0, label: "Cadastre sua primeira conta", act: () => go("contas") },
    { done: state.cards.length > 0, label: "Adicione um cartão de crédito (opcional)", act: () => go("cartoes") },
    { done: state.transactions.length > 0, label: "Registre o primeiro lançamento — ou importe o extrato do banco (OFX/CSV)", act: () => (state.accounts.length ? go("importar") : go("contas")) },
  ];
  if (steps[0].done && steps[2].done) return null;
  return (
    <div className="setup">
      <strong>Primeiros passos</strong>
      <ol>{steps.map((s, i) => <li key={i} className={s.done ? "done" : ""}><button onClick={s.act} disabled={s.done}>{s.label}</button></li>)}</ol>
    </div>
  );
}

export function App() {
  const store = useStore();
  const install = useInstall();
  const notify = store.notify;
  useAppUpdated(useCallback(() => notify("Uma versão nova do Plutus foi baixada. Ela abre na próxima vez que você entrar."), [notify]));
  const ui = useUI();
  const route = useRoute();
  const [drawer, setDrawer] = useState(false);
  const st = store.state;
  useTheme(st?.settings);
  useInboxPolling(store.user?.id ?? null);
  const inbox = useInbox();
  // a caixa de entrada só aparece no menu quando o bot existe (ou se sobrou algo nela)
  const nav = NAV.filter((n) => n.page !== "entrada" || inbox.botEnabled || inbox.items.length > 0);

  const add = () => {
    if (!st?.accounts.some((a) => !a.archived)) { store.notify("Cadastre uma conta primeiro.", "error"); go("contas"); return; }
    ui.openTx();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector(".modal, .ss-pop")) return; // atalho só vale com a tela livre
      if (e.key === "n" && st && !ui.txForm) { e.preventDefault(); add(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  useEffect(() => setDrawer(false), [route.page, route.param]);

  if (store.session.status === "loading") return <Loading logo={<Logo />} />;
  if (store.session.status === "unreachable") return <Unreachable logo={<Logo />} />;
  if (store.session.status === "anon") return <><Login logo={<Logo />} /><Toasts /></>;
  if (!st) return <><Onboarding /><Toasts /></>;

  const page = {
    inicio: <Dashboard />, lancamentos: <Transactions />, contas: <Accounts />, cartoes: <Cards />,
    fluxo: <Cashflow />, recorrencias: <Recurrences />, orcamentos: <Budgets />, calendario: <Calendar />, metas: <Goals />, dividas: <Debts />, investimentos: <Investments />, entrada: <Inbox />, relatorios: <Reports />, importar: <Import />, categorias: <Categories />, regras: <Rules />, config: <Settings />,
  }[route.page];

  const hide = st.settings.hideValues;
  return (
    <div className="shell">
      <aside className={`side ${drawer ? "open" : ""}`}>
        <div className="side-top">
          <Logo />
          <IconButton label="Fechar menu" className="only-m" onClick={() => setDrawer(false)}><LuX /></IconButton>
        </div>
        <Button variant="primary" className="side-add" icon={<LuPlus />} onClick={add}>Novo lançamento</Button>
        <nav aria-label="Principal">
          {nav.map((n) => (
            <button key={n.page} className={`nav ${route.page === n.page ? "on" : ""}`} onClick={() => go(n.page)} aria-current={route.page === n.page ? "page" : undefined}>
              {n.icon}<span>{n.label}</span>
              {n.page === "entrada" && inbox.items.length > 0 && <em className="nav-count" aria-label={`${inbox.items.length} para revisar`}>{inbox.items.length}</em>}
            </button>
          ))}
        </nav>

        <div className="side-bottom">
          <SyncBadge />
          {(install.canPrompt || install.iosManual) && (
            <button className="nav nav-install" onClick={() => (install.canPrompt ? install.install() : go("config"))}><LuDownload /><span>Instalar o app</span></button>
          )}
          <button className="nav" onClick={() => store.run((s) => ({ ...s, settings: { ...s.settings, hideValues: !hide } }))}>
            {hide ? <LuEyeOff /> : <LuEye />}<span>{hide ? "Mostrar valores" : "Ocultar valores"}</span>
          </button>
          <button className={`nav ${route.page === "config" ? "on" : ""}`} onClick={() => go("config")}><LuSettings /><span>Configurações</span></button>
        </div>
      </aside>
      {drawer && <div className="scrim" onClick={() => setDrawer(false)} />}

      <main className="main">
        <div className="topbar only-m">
          <IconButton label="Menu" onClick={() => setDrawer(true)}><LuMenu /></IconButton>
          <Logo />
          {(store.sync === "retrying" || store.sync === "error") && <span className="sync-dot" role="status" aria-label="Mudanças ainda não salvas" title="Mudanças ainda não salvas"><LuCloudOff /></span>}
          <IconButton label={hide ? "Mostrar valores" : "Ocultar valores"} onClick={() => store.run((s) => ({ ...s, settings: { ...s.settings, hideValues: !hide } }))}>{hide ? <LuEyeOff /> : <LuEye />}</IconButton>
        </div>
        {st.isDemo && (
          <div className="demo-banner" role="status">
            <span><b>Dados de exemplo.</b> Nada aqui é real — é só para explorar.</span>
            <button onClick={() => go("config")}>Começar do zero</button>
          </div>
        )}
        <SetupGuide />
        {inbox.items.length > 0 && route.page !== "entrada" && (
          <button className="inbox-banner" onClick={() => go("entrada")}>
            <LuInbox /><span><b>{inbox.items.length === 1 ? "1 lançamento" : `${inbox.items.length} lançamentos`}</b> do Telegram para revisar</span><u>Revisar</u>
          </button>
        )}
        {page}
      </main>

      <nav className="bottom only-m" aria-label="Atalhos">
        {NAV.slice(0, 2).map((n) => <button key={n.page} className={route.page === n.page ? "on" : ""} onClick={() => go(n.page)}>{n.icon}<span>{n.page === "inicio" ? "Início" : n.label}</span></button>)}
        <button className="fab" aria-label="Novo lançamento" onClick={add}><LuPlus size={26} /></button>
        {NAV.slice(4, 6).map((n) => <button key={n.page} className={route.page === n.page ? "on" : ""} onClick={() => go(n.page)}>{n.icon}<span>{n.page === "fluxo" ? "Fluxo" : n.label}</span></button>)}
      </nav>
      {route.page !== "importar" && <button className="fab-d" aria-label="Novo lançamento (atalho: N)" title="Novo lançamento (N)" onClick={add}><LuPlus size={26} /></button>}

      {ui.txForm && <TxForm key={ui.txForm.txId ?? ui.txForm.inbox?.id ?? "new"} />}
      {ui.pay && <PayForm />}
      <Toasts />
    </div>
  );
}

function SyncBadge() {
  const { sync, user, logout } = useStore();
  const info = {
    saved: { icon: <LuCloud />, text: "Salvo na sua conta" },
    saving: { icon: <LuLoaderCircle className="spin" />, text: "Salvando…" },
    retrying: { icon: <LuCloudOff />, text: "Sem conexão — tentando salvar" },
    error: { icon: <LuCloudOff />, text: "Não foi possível salvar" },
  }[sync];
  return (
    <div className={`sync sync-${sync}`} role="status" title={user?.email}>
      {info.icon}<span>{info.text}</span>
      <button className="sync-out" aria-label="Sair da conta" title="Sair" onClick={logout}><LuLogOut /></button>
    </div>
  );
}

/** Aviso de versão nova no servidor (o app aberto ficou para trás). */
function UpdateBar() {
  const available = useUpdateAvailable();
  if (!available) return null;
  return (
    <div className="update-bar" role="status">
      <span>Há uma versão nova do Plutus.</span>
      <button onClick={applyUpdate}>Atualizar agora</button>
    </div>
  );
}

function Toasts() {
  const { toasts, dismiss, undo } = useStore();
  return (
    <div className="toasts" aria-live="polite">
      <UpdateBar />
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`}>
          <span>{t.text}</span>
          {t.undo && <button onClick={() => undo(t)}><LuUndo2 /> Desfazer</button>}
          <IconButton label="Fechar aviso" onClick={() => dismiss(t.id)}><LuX /></IconButton>
        </div>
      ))}
    </div>
  );
}
