import { describe, expect, it } from "vitest";
import {
  DEFAULT_THEME,
  THEME_COLORS,
  THEME_KEYS,
  contrastRatio,
  themeOf,
  themeStyle,
} from "@/lib/theme";

// The two dark surfaces everything sits on: page background (slate-950) and
// cards (slate-900).
const BACKGROUND = "#020617";
const CARD = "#0f172a";
// Button text on a filled primary button (primary-foreground).
const BUTTON_TEXT = "#020617";

describe("theme palette (D25)", () => {
  it("has 6–8 colors, orange first and the default", () => {
    expect(THEME_COLORS.length).toBeGreaterThanOrEqual(6);
    expect(THEME_COLORS.length).toBeLessThanOrEqual(8);
    expect(DEFAULT_THEME).toBe("orange");
    expect(THEME_COLORS[0].key).toBe("orange");
    // Today's orange, unchanged.
    expect(themeOf("orange").primary).toBe("#f97316");
  });

  it("keys and labels are unique", () => {
    expect(new Set(THEME_KEYS).size).toBe(THEME_COLORS.length);
    expect(new Set(THEME_COLORS.map((c) => c.label)).size).toBe(THEME_COLORS.length);
  });

  it("leaves out the colors that already mean something (amber = warning / gold, red = danger)", () => {
    for (const c of THEME_COLORS) {
      expect(c.key).not.toMatch(/amber|yellow|red/);
    }
  });

  it.each(THEME_COLORS.map((c) => [c.key, c] as const))(
    "%s: every shade used as text reads on the background and cards (≥ 4.5:1)",
    (_key, c) => {
      for (const shade of [c.primary, c.strong, c.soft, c.to]) {
        expect(contrastRatio(shade, BACKGROUND), shade).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(shade, CARD), shade).toBeGreaterThanOrEqual(4.5);
      }
      // Dark text on a filled button.
      expect(contrastRatio(BUTTON_TEXT, c.primary)).toBeGreaterThanOrEqual(4.5);
    },
  );
});

describe("contrastRatio", () => {
  it("matches the WCAG reference values", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
    // Order doesn't matter.
    expect(contrastRatio("#f97316", BACKGROUND)).toBeCloseTo(contrastRatio(BACKGROUND, "#f97316"), 10);
  });
});

describe("themeOf", () => {
  it("anything unknown is the default, so an odd stored value never breaks a page", () => {
    for (const v of [null, undefined, "", "red", 3, { key: "teal" }]) {
      expect(themeOf(v).key).toBe("orange");
    }
    expect(themeOf("teal").key).toBe("teal");
  });
});

describe("themeStyle", () => {
  it("sets the variables the buttons, focus ring and accents read", () => {
    const s = themeStyle("sky");
    const c = themeOf("sky");
    expect(s).toEqual({
      "--primary": c.primary,
      "--ring": c.primary,
      "--brand-strong": c.strong,
      "--brand-soft": c.soft,
      "--brand-to": c.to,
    });
  });
});
