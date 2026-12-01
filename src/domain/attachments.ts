// Comprovante ligado a um lançamento. O arquivo fica no servidor (/api/attachments/<id>);
// aqui vai só o que a interface precisa para listar.
export interface AttachmentMeta {
  id: string;
  name: string;
  mime: string; // image/jpeg, image/png, image/webp ou application/pdf
  size: number; // bytes
}

export const isImage = (a: Pick<AttachmentMeta, "mime">) => a.mime.startsWith("image/");
export const attachmentUrl = (id: string) => `/api/attachments/${encodeURIComponent(id)}`;

/** Lista válida (descarta o que não tem cara de comprovante). Usada ao carregar dados. */
export function cleanAttachments(raw: unknown): AttachmentMeta[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw
    .filter((a) => a && typeof a.id === "string" && /^[\w-]{1,64}$/.test(a.id) && typeof a.mime === "string" && Number.isFinite(a.size))
    .map((a) => ({ id: a.id, name: String(a.name ?? "comprovante").slice(0, 80), mime: a.mime, size: Number(a.size) }))
    .slice(0, 10);
  return out.length ? out : undefined;
}

export function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}
