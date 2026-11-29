import type { ISODate, MonthKey } from "./types";

const pad = (n: number) => String(n).padStart(2, "0");

export function parseISO(iso: ISODate): { y: number; m: number; d: number } {
  const [y, m, d] = iso.split("-").map(Number);
  return { y, m, d };
}

export function toISO(y: number, m: number, d: number): ISODate {
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Dia "d" no mês, limitado ao último dia (fechamento 31 em fevereiro vira 28/29). */
export function clampDay(y: number, m: number, d: number): ISODate {
  return toISO(y, m, Math.min(d, daysInMonth(y, m)));
}

export function todayISO(): ISODate {
  const now = new Date();
  return toISO(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function monthKey(iso: ISODate): MonthKey {
  return iso.slice(0, 7);
}

export function monthKeyOf(y: number, m: number): MonthKey {
  return `${y}-${pad(m)}`;
}

export function parseMonth(key: MonthKey): { y: number; m: number } {
  const [y, m] = key.split("-").map(Number);
  return { y, m };
}

export function addMonthsToKey(key: MonthKey, n: number): MonthKey {
  const { y, m } = parseMonth(key);
  const idx = y * 12 + (m - 1) + n;
  return monthKeyOf(Math.floor(idx / 12), (idx % 12) + 1);
}

export function addDays(iso: ISODate, n: number): ISODate {
  const { y, m, d } = parseISO(iso);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return toISO(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/** Soma meses mantendo o dia quando possível (31/01 + 1 mês = 28/02). */
export function addMonths(iso: ISODate, n: number): ISODate {
  const { d } = parseISO(iso);
  const { y, m } = parseMonth(addMonthsToKey(monthKey(iso), n));
  return clampDay(y, m, d);
}

export function diffDays(a: ISODate, b: ISODate): number {
  const pa = parseISO(a), pb = parseISO(b);
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / 86400000);
}

export function endOfMonth(iso: ISODate): ISODate {
  const { y, m } = parseISO(iso);
  return toISO(y, m, daysInMonth(y, m));
}

export function startOfMonth(iso: ISODate): ISODate {
  return iso.slice(0, 8) + "01";
}

export const maxDate = (a: ISODate, b: ISODate) => (a > b ? a : b);

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const MONTHS_SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

/** 25/11/2026 */
export function formatDate(iso: ISODate | null): string {
  if (!iso) return "";
  const { y, m, d } = parseISO(iso);
  return `${pad(d)}/${pad(m)}/${y}`;
}

/** 25 nov */
export function formatDayShort(iso: ISODate): string {
  const { m, d } = parseISO(iso);
  return `${d} ${MONTHS_SHORT[m - 1]}`;
}

export function formatMonth(key: MonthKey, withYear = true): string {
  const { y, m } = parseMonth(key);
  const name = MONTHS[m - 1];
  return withYear ? `${name[0].toUpperCase()}${name.slice(1)} ${y}` : name;
}

export function formatMonthShort(key: MonthKey): string {
  const { y, m } = parseMonth(key);
  return `${MONTHS_SHORT[m - 1]}/${String(y).slice(2)}`;
}

export function weekdayName(iso: ISODate): string {
  const { y, m, d } = parseISO(iso);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/** "Hoje", "Amanhã", "Ontem" ou "quarta, 25 nov" */
export function relativeDay(iso: ISODate, today: ISODate): string {
  const diff = diffDays(today, iso);
  if (diff === 0) return "Hoje";
  if (diff === 1) return "Amanhã";
  if (diff === -1) return "Ontem";
  return `${weekdayName(iso)}, ${formatDayShort(iso)}`;
}
