/**
 * Temas de cor do Plutus. Cada tema define a paleta neutra (fundo, superfícies, bordas e textos)
 * nas versões clara e escura, e sugere uma cor de destaque. As cores com significado
 * (entrada, saída, atenção, comprometido) são as mesmas em todos os temas, de propósito:
 * verde sempre é dinheiro entrando, vermelho sempre é saindo.
 *
 * Contraste conferido (WCAG): texto principal ≥ 7:1, secundário ≥ 4.5:1, terciário ≥ 3:1,
 * sobre o fundo e sobre as superfícies, nos dois modos.
 */
import { ACCENTS } from "../store/defaults";

export interface Palette {
  bg: string;
  surface: string;
  surface2: string;
  line: string;
  ink: string;
  ink2: string;
  ink3: string;
}

export interface Theme {
  name: string;
  description: string;
  /** Cor de destaque sugerida (chave de ACCENTS); aplicada ao escolher o tema. */
  accent: string;
  /** Visual próprio além das cores (padrões, formas, fontes): ativa [data-skin=…] no CSS. */
  skin?: "toasts";
  light: Palette;
  dark: Palette;
}

export const THEMES: Record<string, Theme> = {
  classico: {
    name: "Clássico",
    description: "Azul-noite e branco, o visual original.",
    accent: "azul",
    light: { bg: "#f5f5fb", surface: "#ffffff", surface2: "#f0f0f8", line: "#e6e6f0", ink: "#161a2e", ink2: "#565b75", ink3: "#80859e" },
    dark: { bg: "#0d0f17", surface: "#151826", surface2: "#1c2032", line: "#262a3d", ink: "#eceefa", ink2: "#a9aec7", ink3: "#7e839c" },
  },
  grafite: {
    name: "Grafite",
    description: "Cinzas neutros, sem tom de cor. Sóbrio.",
    accent: "grafite",
    light: { bg: "#f4f4f5", surface: "#ffffff", surface2: "#ededee", line: "#e2e2e4", ink: "#18181b", ink2: "#52525b", ink3: "#7d7d86" },
    dark: { bg: "#0f0f10", surface: "#18181b", surface2: "#202024", line: "#2c2c31", ink: "#f4f4f5", ink2: "#a8a8b1", ink3: "#80808a" },
  },
  areia: {
    name: "Areia",
    description: "Tons quentes de papel e café.",
    accent: "terracota",
    light: { bg: "#f7f3ec", surface: "#fffdf9", surface2: "#f1ebe1", line: "#e6dfd2", ink: "#2a2118", ink2: "#62574a", ink3: "#8a7f71" },
    dark: { bg: "#15110d", surface: "#1e1914", surface2: "#27211a", line: "#352d24", ink: "#f3ece2", ink2: "#bcb0a0", ink3: "#8f8475" },
  },
  floresta: {
    name: "Floresta",
    description: "Verde-musgo calmo, como uma caderneta.",
    accent: "menta",
    light: { bg: "#f2f6f3", surface: "#ffffff", surface2: "#eaf1ec", line: "#dbe6de", ink: "#14231b", ink2: "#4c6155", ink3: "#748a7d" },
    dark: { bg: "#0b130f", surface: "#121c17", surface2: "#18251e", line: "#22322a", ink: "#e6f2eb", ink2: "#a3b9ac", ink3: "#788f82" },
  },
  oceano: {
    name: "Oceano",
    description: "Azul profundo e tons de água.",
    accent: "ceu",
    light: { bg: "#f0f6fa", surface: "#ffffff", surface2: "#e7f0f6", line: "#d6e4ee", ink: "#0e2233", ink2: "#4a6275", ink3: "#71899b" },
    dark: { bg: "#08121b", surface: "#0f1c28", surface2: "#152534", line: "#1f3243", ink: "#e4f0f8", ink2: "#9fb6c7", ink3: "#768ea0" },
  },
  rose: {
    name: "Rosé",
    description: "Rosa suave e acolhedor.",
    accent: "rosa",
    light: { bg: "#fbf3f6", surface: "#ffffff", surface2: "#f6ebf0", line: "#eddde4", ink: "#2b1621", ink2: "#69505c", ink3: "#917883" },
    dark: { bg: "#160d12", surface: "#20141a", surface2: "#2a1a22", line: "#38242e", ink: "#f8e9f0", ink2: "#c4a8b5", ink3: "#977d89" },
  },
  toasts: {
    name: "Toasts",
    description: "Café da manhã no piquenique: toalha xadrez, pão torradinho e manteiga.",
    accent: "azul",
    skin: "toasts",
    light: { bg: "#f8f2e4", surface: "#fffcf5", surface2: "#f6ebd6", line: "#ead9ba", ink: "#3b2414", ink2: "#694529", ink3: "#88664a" },
    dark: { bg: "#151b30", surface: "#251b14", surface2: "#30241a", line: "#4a3622", ink: "#f8ecd6", ink2: "#d6bd98", ink3: "#ab8f6f" },
  },
  meianoite: {
    name: "Meia-noite",
    description: "Contraste máximo: preto puro no escuro (ótimo em tela OLED).",
    accent: "lavanda",
    light: { bg: "#ffffff", surface: "#ffffff", surface2: "#f3f3f6", line: "#dcdce4", ink: "#000000", ink2: "#44445a", ink3: "#6e6e82" },
    dark: { bg: "#000000", surface: "#0b0b0f", surface2: "#15151b", line: "#24242c", ink: "#ffffff", ink2: "#b4b4c4", ink3: "#85859a" },
  },
};

export const DEFAULT_THEME = "classico";
export const themeOf = (key: string | undefined) => THEMES[key ?? ""] ?? THEMES[DEFAULT_THEME];

const VARS: [keyof Palette, string][] = [
  ["bg", "bg"], ["surface", "surface"], ["surface2", "surface-2"], ["line", "line"], ["ink", "ink"], ["ink2", "ink-2"], ["ink3", "ink-3"],
];

export interface Look {
  mode: "system" | "light" | "dark";
  palette: string;
  accent: string;
}

const LOOK_KEY = "plutus:visual";

/** Aplica modo, tema e destaque na raiz do documento. */
export function applyLook(look: Look) {
  const el = document.documentElement;
  if (look.mode === "system") el.removeAttribute("data-mode");
  else el.setAttribute("data-mode", look.mode);
  const t = themeOf(look.palette);
  for (const [k, css] of VARS) {
    el.style.setProperty(`--${css}-l`, t.light[k]);
    el.style.setProperty(`--${css}-d`, t.dark[k]);
  }
  if (t.skin) el.setAttribute("data-skin", t.skin);
  else el.removeAttribute("data-skin");
  const a = ACCENTS[look.accent] ?? ACCENTS[t.accent] ?? ACCENTS.azul;
  el.style.setProperty("--accent-l", a.light);
  el.style.setProperty("--accent-d", a.dark);
  // cor da barra do navegador/celular acompanha o fundo do tema
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
    const dark = look.mode === "dark" || (look.mode === "system" && m.media.includes("dark"));
    m.content = dark ? t.dark.bg : t.light.bg;
  });
  // lembrado neste aparelho para as telas antes do login (é só aparência, nada financeiro)
  try { localStorage.setItem(LOOK_KEY, JSON.stringify(look)); } catch { /* sem armazenamento: tudo bem */ }
}

/** Visual lembrado deste aparelho (login, carregamento). */
export function rememberedLook(): Look | null {
  try {
    const v = JSON.parse(localStorage.getItem(LOOK_KEY) ?? "null");
    return v && typeof v.palette === "string" ? v : null;
  } catch {
    return null;
  }
}
