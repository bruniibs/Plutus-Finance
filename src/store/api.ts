import type { AppState } from "../domain/types";
import type { InboxItem } from "../domain/inbox";
import type { AttachmentMeta } from "../domain/attachments";

export interface User {
  id: string;
  email: string;
  createdAt: string;
}

/** status 0 = sem conexão com o servidor. */
export class ApiError extends Error {
  constructor(public status: number, message: string, public data: any = null) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Sem conexão com o servidor.");
  }
  let data: any = null;
  try { data = await res.json(); } catch { /* resposta sem corpo */ }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Erro ${res.status} no servidor.`, data);
  return data as T;
}

export const api = {
  me: () => call<{ user: User }>("GET", "/api/auth/me"),
  login: (email: string, password: string) => call<{ user: User }>("POST", "/api/auth/login", { email, password }),
  register: (email: string, password: string, invite?: string) => call<{ user: User }>("POST", "/api/auth/register", { email, password, invite }),
  health: () => call<{ ok: boolean; inviteRequired: boolean; telegramReset?: boolean }>("GET", "/api/health"),
  forgotPassword: (email: string) => call<{ ok: true }>("POST", "/api/auth/forgot", { email }),
  resetPassword: (email: string, code: string, next: string) => call<{ user: User }>("POST", "/api/auth/reset", { email, code, next }),
  logout: () => call<{ ok: true }>("POST", "/api/auth/logout", {}),
  changePassword: (current: string, next: string) => call<{ ok: true }>("POST", "/api/auth/password", { current, next }),
  deleteAccount: (password: string) => call<{ ok: true }>("DELETE", "/api/account", { password }),
  getState: () => call<{ state: unknown; version: number }>("GET", "/api/state"),
  putState: (version: number, state: AppState | null) => call<{ version: number }>("PUT", "/api/state", { version, state }),
  uploadAttachment: (name: string, data: string) => call<AttachmentMeta>("POST", "/api/attachments", { name, data }),
  inbox: () => call<{ items: InboxItem[] }>("GET", "/api/inbox"),
  deleteInbox: (id: string) => call<{ ok: true }>("DELETE", `/api/inbox/${encodeURIComponent(id)}`),
  telegram: () => call<{ enabled: boolean; linked: boolean; botUsername: string | null }>("GET", "/api/telegram"),
  telegramLink: () => call<{ code: string; expiresAt: string; botUsername: string | null; url: string | null }>("POST", "/api/telegram/link", {}),
  telegramUnlink: () => call<{ ok: true }>("DELETE", "/api/telegram", {}),
};
