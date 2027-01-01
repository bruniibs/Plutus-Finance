// Lembretes pelo Telegram: aviso da manhã e resumo de segunda-feira.
// No plano grátis o servidor dorme quando ninguém usa, então quem dispara todo dia é um agendador
// de fora (GitHub Actions chamando POST /api/cron/reminders). Enquanto o servidor está acordado,
// um relógio interno também tenta — e o registro em reminders_sent garante um envio só por dia.
import type { DB } from "./db";
import type { AppState } from "../src/domain/types";
import { migrate } from "../src/store/migrate";
import { uid } from "../src/store/defaults";
import { syncRecurrences } from "../src/domain/recurrence";
import { DEFAULT_REMINDERS, dailyReminder, dailyText, weeklyText } from "../src/domain/reminders";
import { telegramApi, todayIn, type TelegramConfig } from "./telegram";

/** Hora local a partir da qual o relógio interno manda o aviso do dia. */
export const MORNING_HOUR = 7;

export async function loadUserState(db: DB, userId: string, today: string): Promise<AppState | null> {
  const row = await db.get<{ data: string | null }>("SELECT data FROM states WHERE user_id = ?", [userId]);
  if (!row?.data) return null;
  try {
    // as cobranças fixas do mês viram lançamentos quando o app abre; aqui fazemos o mesmo só para ler
    return syncRecurrences(migrate(JSON.parse(row.data)), today, uid);
  } catch { return null; }
}

/** Marca um envio; false se já tinha sido feito (outra chamada chegou primeiro). */
async function claim(db: DB, userId: string, key: string, now: Date) {
  const r = await db.run("INSERT INTO reminders_sent (user_id, key, sent_at) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO NOTHING", [userId, key, now.toISOString()]);
  return r.changes > 0;
}

export interface ReminderRun { users: number; daily: number; weekly: number }

export async function runReminders(db: DB, cfg: TelegramConfig, now = new Date()): Promise<ReminderRun> {
  const tg = telegramApi(cfg);
  const tz = cfg.timeZone ?? "America/Sao_Paulo";
  const today = todayIn(tz, now);
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay(); // 1 = segunda
  const out: ReminderRun = { users: 0, daily: 0, weekly: 0 };
  const links = await db.all<{ chat_id: string; user_id: string }>("SELECT chat_id, user_id FROM telegram_links");
  for (const link of links) {
    out.users++;
    try {
      const s = await loadUserState(db, link.user_id, today);
      if (!s) continue;
      const prefs = { ...DEFAULT_REMINDERS, ...(s.settings.reminders ?? {}) };
      if (prefs.daily && await claim(db, link.user_id, `daily:${today}`, now)) {
        const r = dailyReminder(s, today);
        const fresh = [];
        for (const b of r.budgets) if (await claim(db, link.user_id, b.key, now)) fresh.push(b);
        const text = dailyText(r, fresh);
        if (text) { await tg.say(link.chat_id, text); out.daily++; }
      }
      if (prefs.weekly && weekday === 1 && await claim(db, link.user_id, `weekly:${today}`, now)) {
        await tg.say(link.chat_id, weeklyText(s, today) + "\n\nPara parar os lembretes: Configurações → Telegram, no Plutus.");
        out.weekly++;
      }
    } catch (e) {
      console.error("lembrete", link.user_id, e);
    }
  }
  // limpeza do registro (o que tem mais de 90 dias não serve para mais nada)
  if (now.getUTCDate() === 1) await db.run("DELETE FROM reminders_sent WHERE sent_at < ?", [new Date(now.getTime() - 90 * 86400_000).toISOString()]);
  return out;
}

/** Relógio interno: enquanto o servidor está acordado, confere a cada 15 min se já é hora do aviso. */
export function startReminderClock(db: DB, cfg: TelegramConfig) {
  const tick = () => {
    const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: cfg.timeZone ?? "America/Sao_Paulo", hour: "numeric", hourCycle: "h23" }).format(new Date()));
    if (hour >= MORNING_HOUR && hour < 22) runReminders(db, cfg).catch((e) => console.error("lembretes", e));
  };
  const t = setInterval(tick, 15 * 60_000);
  t.unref?.();
  setTimeout(tick, 30_000).unref?.();
  return () => clearInterval(t);
}
