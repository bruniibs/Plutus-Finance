/**
 * Leitor de OFX (versões 1.x em SGML e 2.x em XML).
 * O SGML do OFX 1.x não fecha todas as tags (<TRNAMT>-77.79 sem </TRNAMT>),
 * então lemos tag por tag em vez de usar um parser de XML.
 */
import type { Cents, ISODate } from "../types";
import { addDays } from "../dates";

export interface OfxTransaction {
  fitid: string;
  type: string; // DEBIT, CREDIT, PAYMENT, XFER...
  date: ISODate;
  amount: Cents; // com sinal, como veio do banco
  memo: string;
  name: string;
  checknum: string;
}

export interface OfxStatement {
  kind: "bank" | "card";
  org: string; // nome da instituição
  fid: string;
  accountId: string; // ACCTID (pode ser um uuid, no Nubank)
  accountType: string; // CHECKING, SAVINGS, ... (conta)
  currency: string;
  start: ISODate | null;
  end: ISODate | null;
  balance: Cents | null;
  balanceDate: ISODate | null;
  transactions: OfxTransaction[];
}

const decodeEntities = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");

/** "20260920000000[-3:BRT]" -> "2026-09-20". Ignora o horário: a data local do banco é o que importa. */
export function ofxDate(v: string | undefined): ISODate | null {
  const m = v?.trim().match(/^(\d{4})(\d{2})(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** "-1.234,56", "-1234.56", "1,5" -> centavos. OFX deveria usar ponto, mas alguns bancos usam vírgula. */
export function ofxAmount(v: string | undefined): Cents | null {
  if (!v) return null;
  let s = v.trim().replace(/\s/g, "");
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

/** Valor da primeira ocorrência de <TAG> dentro de `block`. */
function tag(block: string, name: string): string | undefined {
  const m = block.match(new RegExp(`<${name}>([^<\\r\\n]*)`, "i"));
  return m ? decodeEntities(m[1].trim()) : undefined;
}

function blocks(text: string, name: string): string[] {
  // com fechamento explícito (padrão), ou até a próxima abertura (SGML sem fechamento)
  const closed = [...text.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "gi"))].map((m) => m[1]);
  if (closed.length) return closed;
  return text.split(new RegExp(`<${name}>`, "i")).slice(1);
}

export function isOfx(text: string): boolean {
  return /OFXHEADER|<OFX>/i.test(text.slice(0, 2000));
}

export function parseOfx(text: string): OfxStatement[] {
  if (!isOfx(text)) throw new Error("Esse arquivo não parece um OFX.");
  const body = text.slice(text.search(/<OFX>/i));
  const org = tag(body, "ORG") ?? "";
  const fid = tag(body, "FID") ?? "";
  const statements: OfxStatement[] = [];
  const read = (kind: "bank" | "card", stmt: string) => {
    const trs = blocks(stmt, "STMTTRN").map((b): OfxTransaction | null => {
      const date = ofxDate(tag(b, "DTPOSTED") ?? tag(b, "DTUSER"));
      const amount = ofxAmount(tag(b, "TRNAMT"));
      if (!date || amount == null) return null;
      return {
        fitid: tag(b, "FITID") ?? "",
        type: (tag(b, "TRNTYPE") ?? "").toUpperCase(),
        date, amount,
        memo: (tag(b, "MEMO") ?? "").replace(/\s+/g, " "),
        name: (tag(b, "NAME") ?? "").replace(/\s+/g, " "),
        checknum: tag(b, "CHECKNUM") ?? "",
      };
    }).filter((t): t is OfxTransaction => !!t);
    const bal = blocks(stmt, "LEDGERBAL")[0] ?? "";
    statements.push({
      kind, org, fid,
      accountId: tag(stmt, "ACCTID") ?? "",
      accountType: (tag(stmt, "ACCTTYPE") ?? "").toUpperCase(),
      currency: tag(stmt, "CURDEF") ?? "BRL",
      start: ofxDate(tag(stmt, "DTSTART")),
      end: ofxDate(tag(stmt, "DTEND")),
      balance: ofxAmount(tag(bal, "BALAMT")),
      balanceDate: ofxDate(tag(bal, "DTASOF")),
      transactions: trs,
    });
  };
  for (const b of blocks(body, "CCSTMTRS")) read("card", b);
  for (const b of blocks(body, "STMTRS")) read("bank", b);
  if (!statements.length) throw new Error("Não encontrei nenhum extrato dentro do OFX.");
  return statements;
}

/** Último dia de compra da fatura do extrato de cartão (DTEND costuma ser o dia do fechamento). */
export function lastPurchaseDay(st: OfxStatement): ISODate | null {
  if (!st.end) return null;
  // Se houver transação no próprio DTEND, ele já é dia de compra; senão, é o fechamento.
  return st.transactions.some((t) => t.date === st.end) ? st.end : addDays(st.end, -1);
}

/**
 * Decodifica o arquivo: tenta UTF-8 e, se aparecer caractere inválido, usa Windows-1252
 * (muitos bancos declaram um e mandam o outro).
 */
export function decodeBytes(bytes: Uint8Array): string {
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  if (!utf8.includes("�")) return utf8;
  return new TextDecoder("windows-1252").decode(bytes);
}
