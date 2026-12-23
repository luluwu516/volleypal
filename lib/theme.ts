/**
 * The cup's theme color (D25): one of a fixed palette, so every choice is
 * known to read on the dark background. No free color picker.
 *
 * Stored as a key in tournaments.theme_color. Applied by setting CSS
 * variables (themeStyle) on <html> for the live site, and on the archive
 * viewer's wrapper for a past year's backup; every themed class reads them
 * (bg-primary, ring, text-brand-soft, from-brand-strong to-brand-to, …).
 *
 * Amber/yellow and red are left out on purpose: amber already means
 * "warning" and the gold tier, red means delete / error.
 *
 * Each color has four shades, all ≥ 4.5:1 on the page and the cards
 * (tests/theme.test.ts):
 *  - primary: buttons, the focus ring, the browser's theme-color
 *  - strong / to: the start and end of the gradient headline and big scores
 *  - soft: small accent text (live scores, "隊長" badge)
 */

export interface ThemeColor {
  key: string;
  label: string;
  primary: string;
  strong: string;
  soft: string;
  to: string;
}

export const THEME_COLORS = [
  // Today's look: orange-500 buttons, orange → amber gradient.
  { key: "orange", label: "橘", primary: "#f97316", strong: "#fb923c", soft: "#fdba74", to: "#fbbf24" },
  { key: "emerald", label: "綠", primary: "#10b981", strong: "#34d399", soft: "#6ee7b7", to: "#a7f3d0" },
  { key: "teal", label: "青綠", primary: "#2dd4bf", strong: "#5eead4", soft: "#99f6e4", to: "#a5f3fc" },
  { key: "sky", label: "天藍", primary: "#38bdf8", strong: "#7dd3fc", soft: "#bae6fd", to: "#a5f3fc" },
  { key: "blue", label: "藍", primary: "#60a5fa", strong: "#93c5fd", soft: "#bfdbfe", to: "#7dd3fc" },
  { key: "indigo", label: "靛藍", primary: "#818cf8", strong: "#a5b4fc", soft: "#c7d2fe", to: "#c4b5fd" },
  { key: "violet", label: "紫", primary: "#a78bfa", strong: "#c4b5fd", soft: "#ddd6fe", to: "#f0abfc" },
  { key: "pink", label: "粉紅", primary: "#f472b6", strong: "#f9a8d4", soft: "#fbcfe8", to: "#fda4af" },
] as const satisfies readonly ThemeColor[];

export type ThemeKey = (typeof THEME_COLORS)[number]["key"];

export const THEME_KEYS = THEME_COLORS.map((c) => c.key) as [ThemeKey, ...ThemeKey[]];

export const DEFAULT_THEME: ThemeKey = "orange";

/** The stored value's color; anything unknown is the default. */
export function themeOf(v: unknown): (typeof THEME_COLORS)[number] {
  return THEME_COLORS.find((c) => c.key === v) ?? THEME_COLORS[0];
}

/** CSS custom properties for a theme, as a React style object. */
export function themeStyle(v: unknown): Record<string, string> {
  const c = themeOf(v);
  return {
    "--primary": c.primary,
    "--ring": c.primary,
    "--brand-strong": c.strong,
    "--brand-soft": c.soft,
    "--brand-to": c.to,
  };
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio between two #rrggbb colors. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
