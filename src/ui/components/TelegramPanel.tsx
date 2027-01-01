import React, { useEffect, useState } from "react";
import { LuCircleCheck, LuCopy, LuExternalLink, LuLink, LuUnlink } from "react-icons/lu";
import { api, ApiError } from "../../store/api";
import { useStore } from "../../store/store";
import { useUI } from "../ui";
import { refreshInbox } from "../inbox";
import { Button, Panel, Toggle } from "./kit";
import { DEFAULT_REMINDERS } from "../../domain/reminders";

type Status = { enabled: boolean; linked: boolean; botUsername: string | null } | null;
type Link = { code: string; expiresAt: string; botUsername: string | null; url: string | null };

/** Configurações → ligar o bot do Telegram à conta (código de uso único, vale 10 minutos). */
export function TelegramPanel() {
  const { notify, state, run } = useStore();
  const rem = { ...DEFAULT_REMINDERS, ...(state?.settings.reminders ?? {}) };
  const setRem = (p: Partial<typeof rem>) => run((st) => ({ ...st, settings: { ...st.settings, reminders: { ...rem, ...p } } }));
  const ui = useUI();
  const [status, setStatus] = useState<Status>(null);
  const [link, setLink] = useState<Link | null>(null);

  const load = () => api.telegram().then(setStatus, () => setStatus(null));
  useEffect(() => { load(); }, []);
  // enquanto o código está na tela, confere se o vínculo já aconteceu
  useEffect(() => {
    if (!link) return;
    const t = setInterval(async () => {
      const s = await api.telegram().catch(() => null);
      if (s?.linked) { setStatus(s); setLink(null); notify("Telegram vinculado!"); refreshInbox(); }
      else if (Date.parse(link.expiresAt) < Date.now()) setLink(null);
    }, 3000);
    return () => clearInterval(t);
  }, [link, notify]);

  const start = async () => {
    try { setLink(await api.telegramLink()); } catch (e) { notify(e instanceof ApiError ? e.message : "Não foi possível gerar o código.", "error"); }
  };
  const unlink = async () => {
    if (!(await ui.confirm({ title: "Desvincular o Telegram?", confirmLabel: "Desvincular", text: "O bot para de aceitar mensagens desse chat. O que já está na caixa de entrada continua lá." }))) return;
    try { await api.telegramUnlink(); await load(); notify("Telegram desvinculado."); } catch { notify("Sem conexão. Tente de novo.", "error"); }
  };
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); notify("Copiado."); } catch { notify("Não foi possível copiar aqui.", "error"); }
  };

  if (!status) return null;
  return (
    <Panel title="Telegram (lançar por mensagem)">
      <div className="stackf">
        {!status.enabled ? (
          <p className="hint">Com o bot ligado, você manda um texto, uma foto da nota ou um áudio no Telegram e o lançamento chega pronto para conferir. Ele ainda não foi configurado neste servidor — o passo a passo está no README do projeto.</p>
        ) : status.linked ? (
          <>
            <p className="inst-ok"><LuCircleCheck /> Vinculado{status.botUsername ? <> ao <b>@{status.botUsername}</b></> : null}. Mande gastos para o bot e revise na Caixa de entrada.</p>
            <div className="btn-row">
              {status.botUsername && <Button variant="soft" icon={<LuExternalLink />} onClick={() => window.open(`https://t.me/${status.botUsername}`, "_blank", "noopener")}>Abrir o bot</Button>}
              <Button icon={<LuUnlink />} onClick={unlink}>Desvincular</Button>
            </div>
            {state && (
              <div className="stackf tg-rem">
                <strong>Lembretes</strong>
                <Toggle checked={rem.daily} onChange={(v) => setRem({ daily: v })} label="Aviso de manhã: contas que vencem hoje e amanhã, faturas e orçamentos" />
                <Toggle checked={rem.weekly} onChange={(v) => setRem({ weekly: v })} label="Resumo da semana, toda segunda" />
                <p className="hint">Mande <b>/hoje</b> ou <b>/resumo</b> para o bot a qualquer hora para ver na hora.</p>
              </div>
            )}
          </>
        ) : link ? (
          <>
            <p className="hint">{link.url ? "Toque em Abrir no Telegram e depois em Iniciar. Se não abrir, mande a mensagem abaixo para o bot." : "No Telegram, mande esta mensagem para o bot."} O código vale 10 minutos e só funciona uma vez.</p>
            {link.url
              ? <div className="btn-row"><Button variant="primary" icon={<LuExternalLink />} onClick={() => window.open(link.url!, "_blank", "noopener")}>Abrir no Telegram</Button></div>
              : null}
            <p className="tg-code"><code>/start {link.code}</code> <Button variant="soft" icon={<LuCopy />} onClick={() => copy(`/start ${link.code}`)}>Copiar</Button></p>
            <p className="hint">Esperando a confirmação do Telegram…</p>
          </>
        ) : (
          <>
            <p className="hint">Mande um texto (“32,90 mercado no nubank”), a foto da nota ou um áudio para o bot. A IA preenche o lançamento e ele espera você conferir na Caixa de entrada — nada entra nos saldos sozinho.</p>
            <p className="hint">Para atualizar investimentos, mande “o CDB tá em 2.150” ou o print do app da corretora: o bot mostra o antes e depois e só grava quando você tocar em <b>Atualizar</b>.</p>
            <p className="hint">As mensagens e fotos são enviadas para a IA do Google (Gemini) para serem lidas.</p>
            <div className="btn-row"><Button variant="primary" icon={<LuLink />} onClick={start}>Vincular Telegram</Button></div>
          </>
        )}
      </div>
    </Panel>
  );
}
