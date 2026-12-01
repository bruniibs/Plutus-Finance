import React, { useRef, useState } from "react";
import { LuCamera, LuExternalLink, LuFileText, LuLoaderCircle, LuPaperclip, LuX } from "react-icons/lu";
import { attachmentUrl, formatSize, isImage, type AttachmentMeta } from "../../domain/attachments";
import { api, ApiError } from "../../store/api";
import { useStore } from "../../store/store";
import { Modal } from "./kit";

const MAX_SIDE = 1600; // dá para ler a nota inteira e fica com ~150–300 KB
const MAX_PDF = 5 * 1024 * 1024;

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(new Error("Não consegui ler o arquivo."));
    r.readAsDataURL(blob);
  });
}

/** Foto: reduz para no máximo 1600 px e JPEG. PDF: vai como está (até 5 MB). */
async function prepare(file: File): Promise<{ name: string; data: string }> {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
    if (file.size > MAX_PDF) throw new Error("PDF grande demais (máximo 5 MB).");
    return { name: file.name, data: await toBase64(file) };
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Não consegui abrir essa imagem. Envie uma foto em JPG/PNG ou um PDF."));
      i.src = url;
    });
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * scale));
    c.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff"; // PNG transparente não vira fundo preto
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.72));
    if (!blob) throw new Error("Não consegui preparar a imagem.");
    return { name: file.name.replace(/\.[^.]+$/, "") + ".jpg", data: await toBase64(blob) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Miniatura que abre o comprovante em tela cheia (imagem) ou numa aba nova (PDF). */
export function AttachmentThumb({ a, onRemove }: { a: AttachmentMeta; onRemove?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="att">
      {isImage(a) ? (
        <button type="button" className="att-img" onClick={() => setOpen(true)} aria-label={`Ver ${a.name}`}>
          <img src={attachmentUrl(a.id)} alt="" loading="lazy" />
        </button>
      ) : (
        <a className="att-pdf" href={attachmentUrl(a.id)} target="_blank" rel="noopener" aria-label={`Abrir ${a.name}`}>
          <LuFileText size={22} /><span>PDF</span>
        </a>
      )}
      <small className="att-meta" title={a.name}>{formatSize(a.size)}</small>
      {onRemove && <button type="button" className="att-x" aria-label={`Remover ${a.name}`} onClick={onRemove}><LuX size={14} /></button>}
      {open && (
        <Modal wide title={a.name} onClose={() => setOpen(false)} footer={
          <a className="btn btn-ghost" href={attachmentUrl(a.id)} target="_blank" rel="noopener"><LuExternalLink /><span>Abrir em nova aba</span></a>
        }>
          <img className="att-full" src={attachmentUrl(a.id)} alt={a.name} />
        </Modal>
      )}
    </div>
  );
}

/** Campo de comprovantes do formulário: tirar foto, escolher foto/PDF e ver o que já está anexado. */
export function AttachmentsField({ value, onChange }: { value: AttachmentMeta[]; onChange: (v: AttachmentMeta[]) => void }) {
  const { notify } = useStore();
  const file = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  const full = value.length >= 10;

  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = [...files].slice(0, 10 - value.length);
    setBusy((n) => n + list.length);
    const added: AttachmentMeta[] = [];
    for (const f of list) {
      try {
        const p = await prepare(f);
        added.push(await api.uploadAttachment(p.name, p.data));
      } catch (e) {
        notify(e instanceof ApiError && e.status === 0 ? "Sem conexão: o comprovante não foi enviado." : (e as Error).message, "error");
      } finally {
        setBusy((n) => n - 1);
      }
    }
    if (added.length) onChange([...value, ...added]);
  };

  return (
    <div className="att-field">
      {(value.length > 0 || busy > 0) && (
        <div className="att-list">
          {value.map((a) => <AttachmentThumb key={a.id} a={a} onRemove={() => onChange(value.filter((x) => x.id !== a.id))} />)}
          {Array.from({ length: busy }, (_, i) => <div key={i} className="att att-busy" aria-label="Enviando"><LuLoaderCircle className="spin" /></div>)}
        </div>
      )}
      {!full && (
        <div className="att-actions">
          <button type="button" className="split-add" onClick={() => camera.current?.click()}><LuCamera /> Tirar foto</button>
          <button type="button" className="split-add" onClick={() => file.current?.click()}><LuPaperclip /> Anexar foto ou PDF</button>
        </div>
      )}
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
      <input ref={file} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
    </div>
  );
}

/** Ícone de clipe para listas (o lançamento tem comprovante). */
export const AttachmentMark = ({ n }: { n: number }) => <LuPaperclip className="rec-ic" aria-label={n > 1 ? `${n} comprovantes` : "com comprovante"} />;

