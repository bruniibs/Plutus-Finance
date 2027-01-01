// "Logo" de conta/cartão: uma imagem enviada pela pessoa (data URL pequena) ou um selo pronto
// com as iniciais e as cores do banco. Os selos são desenhados pelo app — não são os logotipos
// oficiais (marcas registradas); quem quiser o logo de verdade envia a imagem.

export interface BankPreset { id: string; name: string; short: string; bg: string; fg: string; match: RegExp }

export const BANK_PRESETS: BankPreset[] = [
  { id: "nubank", name: "Nubank", short: "Nu", bg: "#820ad1", fg: "#ffffff", match: /nubank|nu pagamentos|^nu$/ },
  { id: "bb", name: "Banco do Brasil", short: "BB", bg: "#fcf34b", fg: "#1c3a8c", match: /banco do brasil|^bb$|ourocard/ },
  { id: "itau", name: "Itaú", short: "itaú", bg: "#ec7000", fg: "#ffffff", match: /itau|iti\b/ },
  { id: "bradesco", name: "Bradesco", short: "B", bg: "#cc092f", fg: "#ffffff", match: /bradesco|next\b/ },
  { id: "santander", name: "Santander", short: "S", bg: "#ec0000", fg: "#ffffff", match: /santander/ },
  { id: "caixa", name: "Caixa", short: "CX", bg: "#005ca9", fg: "#ffffff", match: /caixa|cef\b/ },
  { id: "inter", name: "Inter", short: "in", bg: "#ff7a00", fg: "#ffffff", match: /\binter\b|banco inter/ },
  { id: "c6", name: "C6 Bank", short: "C6", bg: "#1f1f1f", fg: "#ffffff", match: /c6/ },
  { id: "picpay", name: "PicPay", short: "Pic", bg: "#21c25e", fg: "#ffffff", match: /picpay/ },
  { id: "mercadopago", name: "Mercado Pago", short: "MP", bg: "#00b1ea", fg: "#ffffff", match: /mercado ?pago/ },
  { id: "pagbank", name: "PagBank", short: "Pag", bg: "#1ba94c", fg: "#fff24a", match: /pagbank|pagseguro/ },
  { id: "neon", name: "Neon", short: "neon", bg: "#00d1ff", fg: "#0b2239", match: /neon/ },
  { id: "xp", name: "XP", short: "XP", bg: "#111111", fg: "#f5c200", match: /\bxp\b/ },
  { id: "btg", name: "BTG Pactual", short: "btg", bg: "#0c2340", fg: "#ffffff", match: /btg/ },
  { id: "sicoob", name: "Sicoob", short: "Sc", bg: "#003641", fg: "#7db61c", match: /sicoob/ },
  { id: "sicredi", name: "Sicredi", short: "Si", bg: "#3fa110", fg: "#ffffff", match: /sicredi/ },
  { id: "original", name: "Banco Original", short: "Or", bg: "#00a857", fg: "#ffffff", match: /original/ },
  { id: "safra", name: "Safra", short: "Sf", bg: "#0f2a5a", fg: "#c9a227", match: /safra/ },
  { id: "banrisul", name: "Banrisul", short: "Br", bg: "#0060a9", fg: "#ffffff", match: /banrisul/ },
  { id: "will", name: "Will Bank", short: "will", bg: "#ffd900", fg: "#1a1a1a", match: /will ?bank/ },
];

const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

export const presetOf = (logo: string | null | undefined) =>
  logo?.startsWith("preset:") ? BANK_PRESETS.find((b) => b.id === logo.slice(7)) : undefined;

/** Selo sugerido pelo nome da instituição (ou do cartão/conta). */
export function suggestPreset(...texts: (string | undefined)[]): BankPreset | undefined {
  const t = norm(texts.filter(Boolean).join(" "));
  return t ? BANK_PRESETS.find((b) => b.match.test(t)) : undefined;
}

const IMG = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_IMG = 80_000; // ~60 KB de imagem: sobra (o app manda ~5 KB)

/** Valor aceito no estado: selo conhecido ou imagem pequena. Qualquer outra coisa vira null. */
export function cleanLogo(v: unknown): string | null {
  if (typeof v !== "string") return null;
  if (presetOf(v)) return v;
  return v.length <= MAX_IMG && IMG.test(v) ? v : null;
}
