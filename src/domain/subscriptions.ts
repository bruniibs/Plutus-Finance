// Assinaturas detectadas: gastos que se repetem (mesmo "lojista", valor parecido, todo mês ou todo ano)
// e que ainda não são uma recorrência. Também avisa quando uma recorrência passou a ser cobrada mais cara.
// Funções puras: recebem o estado e o "hoje".
import type { AppState, Cents, ISODate, Recurrence, Transaction } from "./types";
import { addDays, addMonths, diffDays, parseISO } from "./dates";

/** Palavras que não identificam o lojista (prefixos de banco, intermediários, cidades, sufixos de empresa). */
const NOISE = new Set([
  "compra", "compras", "cartao", "credito", "debito", "pix", "enviado", "enviada", "recebido", "pagamento", "pagto", "pgto", "pag", "pg",
  "mp", "pp", "paypal", "ebanx", "dlocal", "pagseguro", "pags", "iugu", "vindi", "stripe", "adyen",
  "br", "com", "www", "net", "online", "app", "sao", "paulo", "rio", "janeiro", "bh", "sp", "rj", "de", "do", "da", "dos", "das", "e", "o", "a",
  "ltda", "sa", "me", "eireli", "epp", "servicos", "servico", "digital", "digitais", "internet", "brasil", "br", "international", "internacional",
  "assinatura", "mensalidade", "mensal", "anual", "plano", "automatico", "aut", "deb", "transf", "transferencia", "ted", "doc", "boleto", "int", "nacional",
  "estabelecimento", "no", "na", "em", "para", "ao", "via",
]);

/** "PAYPAL *NETFLIX.COM SAO PAULO" → "netflix"; "Pix enviado - Smart Fit 123" → "smart fit". Vazio se não sobra nada. */
export function merchantKey(description: string): string {
  const words = description.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").split(" ")
    .filter((w) => w.length > 1 && !/\d/.test(w) && !NOISE.has(w));
  return words.slice(0, 2).join(" ");
}

const title = (key: string) => key.split(" ").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

export interface DetectedSubscription {
  key: string; // merchantKey + frequência (identifica a sugestão, também para "não é assinatura")
  name: string;
  frequency: "monthly" | "annual";
  amount: Cents; // valor da última cobrança
  monthly: Cents; // equivalente por mês
  yearly: Cents;
  day: number; // dia do mês em que costuma cair
  count: number;
  first: ISODate;
  last: ISODate;
  next: ISODate; // próxima cobrança esperada
  categoryId: string | null;
  accountId: string | null;
  cardId: string | null;
  paymentMethod: string;
  txIds: string[];
  priceChange: { from: Cents; to: Cents; date: ISODate } | null; // a última cobrança veio mais cara que a anterior
}

export interface PriceAlert {
  key: string;
  recurrenceId: string;
  name: string;
  from: Cents; // valor cadastrado na recorrência
  to: Cents; // valor da última cobrança
  date: ISODate;
}

/** Subiu de verdade: pelo menos 1% e R$ 0,50 a mais. */
const rose = (from: Cents, to: Cents) => to > from && to - from >= 50 && to >= from * 1.01;

/** Gasto comum, que pode ser uma cobrança de assinatura. */
const candidate = (t: Transaction) =>
  t.kind === "expense" && !t.adjustment && !t.recurrence && !t.installment && !t.debtId && !t.investmentId && !t.refundOf && t.amount > 0 && !/^dinheiro$/i.test(t.paymentMethod.trim());

const median = (xs: number[]) => {
  const a = [...xs].sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

/** A recorrência já cobre este lojista? (nome parecido, ou mesmo valor/categoria perto do mesmo dia) */
function coveredBy(recs: Recurrence[], key: string, amount: Cents, categoryId: string | null, day: number): Recurrence | undefined {
  const words = key.split(" ");
  return recs.find((r) => {
    const rk = merchantKey(r.name).split(" ").filter(Boolean);
    if (rk.length && (rk.every((w) => words.includes(w)) || words.every((w) => rk.includes(w)))) return true;
    const rDay = parseISO(r.startDate).d;
    return categoryId != null && r.categoryId === categoryId && Math.abs(r.amount - amount) <= amount * 0.05 && Math.min(Math.abs(rDay - day), 31 - Math.abs(rDay - day)) <= 4;
  });
}

/** Divide por faixa de valor (um lojista pode ter a assinatura e compras avulsas). Até 25% de diferença fica junto. */
function amountClusters(txs: Transaction[]): Transaction[][] {
  const sorted = [...txs].sort((a, b) => a.amount - b.amount);
  const out: Transaction[][] = [];
  for (const t of sorted) {
    const cur = out[out.length - 1];
    if (cur && t.amount <= cur[cur.length - 1].amount * 1.25) cur.push(t);
    else out.push([t]);
  }
  return out.map((c) => c.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)));
}

/** Assinatura cobra sempre o mesmo valor: aceita no máximo uma mudança de preço (em ordem de data). */
function steadyPrice(list: Transaction[]): boolean {
  let changes = 0;
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1].amount, b = list[i].amount;
    if (Math.abs(b - a) > Math.max(100, a * 0.02)) changes++;
  }
  // com só 2 cobranças (anual), nenhuma mudança: senão é só coincidência de data
  return list.length <= 2 ? changes === 0 : changes <= 1;
}

function cadence(list: Transaction[], today: ISODate): "monthly" | "annual" | null {
  if (!steadyPrice(list)) return null;
  const gaps = list.slice(1).map((t, i) => diffDays(list[i].date, t.date));
  const months = new Set(list.map((t) => t.date.slice(0, 7))).size;
  const last = list[list.length - 1].date;
  if (list.length >= 3 && months >= 3 && list.length <= months + 1) {
    const med = median(gaps);
    const ok = gaps.filter((g) => g >= 20 && g <= 40).length;
    if (med >= 26 && med <= 35 && ok >= gaps.length * 0.7 && diffDays(last, today) <= 50) return "monthly";
  }
  if (list.length >= 2 && gaps.every((g) => g >= 350 && g <= 380) && diffDays(last, today) <= 380) return "annual";
  return null;
}

export function detectSubscriptions(s: AppState, today: ISODate): DetectedSubscription[] {
  const dismissed = new Set(s.settings.dismissedDetections ?? []);
  const active = s.recurrences.filter((r) => r.kind === "expense");
  const groups = new Map<string, Transaction[]>();
  for (const t of s.transactions) {
    if (!candidate(t) || t.date > today) continue;
    const k = merchantKey(t.description);
    if (!k) continue;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(t);
  }

  const out: DetectedSubscription[] = [];
  for (const [mk, txs] of groups) {
    for (const list of amountClusters(txs)) {
      const freq = cadence(list, today);
      if (!freq) continue;
      const key = `${mk}|${freq}`;
      if (dismissed.has(`sub:${key}`)) continue;
      const lastTx = list[list.length - 1];
      const prevTx = list[list.length - 2];
      const day = Math.round(median(list.slice(-4).map((t) => parseISO(t.date).d)));
      const cats = new Map<string | null, number>();
      for (const t of list) cats.set(t.categoryId, (cats.get(t.categoryId) ?? 0) + 1);
      const categoryId = [...cats].sort((a, b) => b[1] - a[1])[0][0];
      if (coveredBy(active, mk, lastTx.amount, categoryId, day)) continue;
      const amount = lastTx.amount;
      const monthly = freq === "monthly" ? amount : Math.round(amount / 12);
      out.push({
        key, name: title(mk), frequency: freq, amount, monthly, yearly: freq === "monthly" ? amount * 12 : amount, day,
        count: list.length, first: list[0].date, last: lastTx.date, next: addMonths(lastTx.date, freq === "monthly" ? 1 : 12),
        categoryId, accountId: lastTx.cardId ? null : lastTx.accountId, cardId: lastTx.cardId, paymentMethod: lastTx.paymentMethod,
        txIds: list.map((t) => t.id),
        priceChange: rose(prevTx.amount, amount) ? { from: prevTx.amount, to: amount, date: lastTx.date } : null,
      });
    }
  }
  return out.sort((a, b) => b.yearly - a.yearly);
}

/** Recorrências ativas cuja última cobrança (dos últimos 60 dias) veio mais cara que o valor cadastrado. */
export function priceAlerts(s: AppState, today: ISODate): PriceAlert[] {
  const dismissed = new Set(s.settings.dismissedDetections ?? []);
  const from = addDays(today, -60);
  const out: PriceAlert[] = [];
  for (const r of s.recurrences) {
    if (!r.active || r.kind !== "expense") continue;
    const rk = merchantKey(r.name).split(" ").filter(Boolean);
    let latest: Transaction | undefined;
    for (const t of s.transactions) {
      if (t.kind !== "expense" || t.date < from || t.date > today) continue;
      const linked = t.recurrence?.id === r.id && (t.status === "paid" || !!t.cardId);
      const sameShop = !t.recurrence && candidate(t) && rk.length > 0 && (() => {
        const w = merchantKey(t.description).split(" ").filter(Boolean);
        return w.length > 0 && (rk.every((x) => w.includes(x)) || w.every((x) => rk.includes(x)));
      })();
      // cobrança avulsa do mesmo lojista só conta se estiver na faixa da assinatura (não é uma compra qualquer)
      if (!linked && !(sameShop && t.amount <= r.amount * 1.5 && t.amount >= r.amount * 0.8)) continue;
      if (!latest || t.date > latest.date) latest = t;
    }
    if (!latest || !rose(r.amount, latest.amount)) continue;
    const key = `price:${r.id}:${latest.amount}`;
    if (dismissed.has(key)) continue;
    out.push({ key, recurrenceId: r.id, name: r.name, from: r.amount, to: latest.amount, date: latest.date });
  }
  return out;
}
