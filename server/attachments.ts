// Comprovantes: foto da nota/recibo ou PDF ligados a um lançamento.
// Ficam numa tabela própria (o lançamento guarda só id, nome, tipo e tamanho) para o documento
// de estado continuar pequeno — ele é enviado inteiro a cada salvamento.
import { randomUUID } from "node:crypto";
import type { DB } from "./db";
import type { AppState } from "../src/domain/types";
import type { AttachmentMeta } from "../src/domain/attachments";

export const MAX_ATTACHMENT = 5 * 1024 * 1024; // por arquivo (fotos chegam já comprimidas pelo app)
export const USER_QUOTA = 250 * 1024 * 1024; // por conta — cabe folgado no plano grátis do Turso
const GRACE_DAYS = 7; // arquivo sem lançamento é apagado depois disso (dá tempo de "desfazer")

export class AttachmentError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Descobre o tipo pelos primeiros bytes — não confia no que o navegador diz. */
export function sniffMime(b: Uint8Array): string | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 12 && String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP") return "image/webp";
  if (b.length >= 5 && String.fromCharCode(...b.subarray(0, 5)) === "%PDF-") return "application/pdf";
  return null;
}

const cleanName = (name: unknown, mime: string) => {
  const n = String(name ?? "").replace(/[\u0000-\u001f"\\/]/g, "").trim().slice(0, 80);
  return n || (mime === "application/pdf" ? "comprovante.pdf" : "comprovante.jpg");
};

export async function saveAttachment(db: DB, userId: string, data: Uint8Array, name: unknown, now = new Date()): Promise<AttachmentMeta> {
  if (!data.length) throw new AttachmentError(400, "Arquivo vazio.");
  if (data.length > MAX_ATTACHMENT) throw new AttachmentError(413, "Arquivo grande demais (máximo 5 MB).");
  const mime = sniffMime(data);
  if (!mime) throw new AttachmentError(415, "Envie uma foto (JPG, PNG, WEBP) ou um PDF.");
  const used = await db.get<{ total: number | null }>("SELECT SUM(size) AS total FROM attachments WHERE user_id = ?", [userId]);
  if ((used?.total ?? 0) + data.length > USER_QUOTA) throw new AttachmentError(413, "Seu espaço para comprovantes acabou (250 MB). Exclua alguns antigos.");
  const meta: AttachmentMeta = { id: randomUUID(), name: cleanName(name, mime), mime, size: data.length };
  await db.run("INSERT INTO attachments (id, user_id, mime, name, size, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [meta.id, userId, mime, meta.name, meta.size, data, now.toISOString()]);
  return meta;
}

export async function getAttachment(db: DB, userId: string, id: string) {
  const row = await db.get<{ mime: string; name: string; data: ArrayBuffer | Uint8Array }>("SELECT mime, name, data FROM attachments WHERE id = ? AND user_id = ?", [id, userId]);
  if (!row) return null;
  return { mime: row.mime, name: row.name, data: Buffer.from(row.data instanceof Uint8Array ? row.data : new Uint8Array(row.data)) };
}

/** Ids de comprovantes que o estado ainda usa (lançamentos). */
export function referencedIds(state: AppState | null): Set<string> {
  const ids = new Set<string>();
  for (const t of state?.transactions ?? []) for (const a of t.attachments ?? []) ids.add(a.id);
  return ids;
}

/**
 * Apaga comprovantes que nenhum lançamento nem item da caixa de entrada usa há mais de 7 dias
 * (ex.: anexou e cancelou o formulário, ou excluiu o lançamento e não desfez).
 */
export async function collectGarbage(db: DB, userId: string, state: AppState | null, now = new Date()) {
  const cutoff = new Date(now.getTime() - GRACE_DAYS * 86400_000).toISOString();
  const old = await db.all<{ id: string }>("SELECT id FROM attachments WHERE user_id = ? AND created_at < ?", [userId, cutoff]);
  if (!old.length) return 0;
  const used = referencedIds(state);
  const inbox = await db.all<{ draft: string }>("SELECT draft FROM inbox WHERE user_id = ?", [userId]);
  for (const r of inbox) { try { for (const a of JSON.parse(r.draft).attachments ?? []) used.add(a.id); } catch { /* ignora */ } }
  const gone = old.filter((r) => !used.has(r.id)).map((r) => r.id);
  if (gone.length) await db.batch(gone.map((id) => ({ sql: "DELETE FROM attachments WHERE id = ? AND user_id = ?", args: [id, userId] })));
  return gone.length;
}
