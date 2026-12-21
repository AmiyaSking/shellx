import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/index.css"), "utf8");

function tokensFor(theme: string): Record<string, string> {
  const re = new RegExp("html\\[data-theme=\"" + theme + "\"\\]\\s*\\{([^}]+)\\}", "g");
  const match = re.exec(css);
  if (!match) throw new Error("theme block missing: " + theme);
  const tokens: Record<string, string> = {};
  for (const line of match[1].split(";")) {
    const m = /\s*(--[a-z-]+)\s*:\s*([^;]+)/.exec(line);
    if (m) tokens[m[1]] = m[2].trim();
  }
  return tokens;
}

function luminance(hex: string): number {
  const value = hex.replace("#", "");
  const channels = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16) / 255);
  const linear = channels.map((c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("theme contrast", () => {
  for (const theme of ["midnight", "graphite", "nord"]) {
    it(theme + " keeps dark-theme text comfortably readable", () => {
      const t = tokensFor(theme);
      for (const surface of ["--background", "--sidebar", "--card", "--popover"]) {
        expect(contrast(t["--foreground"], t[surface]), "body on " + surface).toBeGreaterThanOrEqual(12);
        expect(contrast(t["--muted-foreground"], t[surface]), "secondary on " + surface).toBeGreaterThanOrEqual(7);
      }
      for (const tone of ["--primary", "--destructive", "--success", "--warning", "--info"]) {
        expect(contrast(t[tone], t["--background"]), tone + " on background").toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(t["--foreground"], t["--accent"]), "hover item").toBeGreaterThanOrEqual(9);
      expect(contrast(t["--muted-foreground"], t["--accent"]), "muted hover item").toBeGreaterThanOrEqual(5);
    });
  }

  it("daylight meets WCAG AA for both text tiers", () => {
    const t = tokensFor("daylight");
    for (const surface of ["--background", "--sidebar", "--card", "--popover"]) {
      expect(contrast(t["--foreground"], t[surface]), "body on " + surface).toBeGreaterThanOrEqual(12);
      expect(contrast(t["--muted-foreground"], t[surface]), "secondary on " + surface).toBeGreaterThanOrEqual(7);
    }
  });
});
