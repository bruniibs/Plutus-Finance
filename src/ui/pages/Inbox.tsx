import React, { useEffect } from "react";
import { LuCamera, LuCheck, LuFileText, LuInbox, LuMessageSquare, LuMic, LuPencil, LuSend, LuTrash2 } from "react-icons/lu";
import { describeDraft, type InboxItem } from "../../domain/inbox";
import { relativeDay } from "../../domain/dates";
import * as A from "../../store/actions";
import { useApp } from "../../store/store";
import { useUI } from "../ui";
import { refreshInbox, resolveInboxItem, useInbox } from "../inbox";
import { Badge, Button, Empty, IconButton, Panel } from "../components/kit";
import { go } from "../router";
import { AttachmentThumb } from "../components/Attachments";

const ORIGIN = {
  texto: { icon: <LuMessageSquare />, label: "Mensagem" },
  foto: { icon: <LuCamera />, label: "Foto" },
  audio: { icon: <LuMic />, label: "Áudio" },
  arquivo: { icon: <LuFileText />, label: "Arquivo" },
} as const;

function Item({ item }: { item: InboxItem }) {
  const { state, run, today } = useApp();
  const ui = useUI();
  const d = item.draft;
  const ready = d.amount != null && !!d.source;

  const add = () => {
    if (run((s) => A.applyInboxItem(s, item), d.kind === "income" ? "Receita adicionada." : "Lançamento adicionado.", { undoable: true })) resolveInboxItem(item.id);
  };
  const review = () => {
    if (!state.accounts.some((a) => !a.archived)) { go("contas"); return; }
    ui.openTx({ inbox: { id: item.id, draft: d, onSaved: () => resolveInboxItem(item.id) } });
  };
  const discard = async () => {
    if (await ui.confirm({ title: "Descartar?", danger: true, confirmLabel: "Descartar", text: <>“{d.description || "Item"}” sai da caixa de entrada e não vira lançamento.</> }))
      resolveInboxItem(item.id);
  };

  return (
    <li className="inbox-item">
      <div className="inbox-head">
        <Badge tone="muted">{ORIGIN[item.origin].icon} {ORIGIN[item.origin].label}</Badge>
        <small>{relativeDay(new Date(item.createdAt).toLocaleDateString("en-CA"), today)}</small>
      </div>
      <strong className={`inbox-sum k-${d.kind}`}>{describeDraft(d, state)}</strong>
      {item.text && <p className="inbox-quote">“{item.text}”</p>}
      {d.notes && <p className="hint">{d.notes}</p>}
      {d.attachments?.length ? <div className="att-list">{d.attachments.map((x) => <AttachmentThumb key={x.id} a={x} />)}</div> : null}
      {!ready && <p className="inbox-warn">Faltou {[d.amount == null && "o valor", !d.source && "a conta ou cartão"].filter(Boolean).join(" e ")} — complete em Revisar.</p>}
      <div className="btn-row">
        {ready && <Button variant="primary" icon={<LuCheck />} onClick={add}>Adicionar</Button>}
        <Button variant={ready ? "soft" : "primary"} icon={<LuPencil />} onClick={review}>Revisar</Button>
        <IconButton label="Descartar" onClick={discard}><LuTrash2 /></IconButton>
      </div>
    </li>
  );
}

export function Inbox() {
  const { state } = useApp();
  const { items, loaded, botEnabled } = useInbox();

  useEffect(() => { refreshInbox(); }, []);
  // confirmado em outro aparelho (ou o apagar não chegou ao servidor): some daqui sozinho
  useEffect(() => {
    for (const i of items) if (A.inboxAlreadyApplied(state, i.id)) resolveInboxItem(i.id);
  }, [items, state]);

  return (
    <div className="page">
      <header className="page-h"><div><p className="eyebrow">Telegram</p><h1>Caixa de entrada</h1></div></header>
      <p className="hint page-intro">O que você manda para o bot (texto, foto de nota ou áudio) chega aqui. Só entra nos saldos depois que você confere.</p>
      <Panel>
        {!loaded ? <p className="hint">Carregando…</p>
          : items.length ? <ul className="inbox-list">{items.map((i) => <Item key={i.id} item={i} />)}</ul>
          : <Empty icon={<LuInbox />} title="Nada para revisar"
              text={botEnabled ? "Mande um gasto para o seu bot no Telegram e ele aparece aqui." : "O bot do Telegram ainda não está configurado neste servidor (veja o README)."}
              action={botEnabled ? <Button variant="soft" icon={<LuSend />} onClick={() => go("config")}>Configurar Telegram</Button> : undefined} />}
      </Panel>
    </div>
  );
}
