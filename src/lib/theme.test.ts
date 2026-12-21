import { beforeEach, describe, expect, it } from "vitest";
import {
  applyTheme,
  DEFAULT_THEME,
  isThemeId,
  terminalTheme,
  THEMES,
} from "./theme";

describe("theme", () => {
  beforeEach(() => {
    delete document.documentElement.dataset.theme;
    document.documentElement.className = "";
  });

  it("registers the four built-in presets in order", () => {
    expect(THEMES.map((theme) => theme.id)).toEqual([
      "midnight",
      "graphite",
      "nord",
      "daylight",
    ]);
    expect(DEFAULT_THEME).toBe("midnight");
  });

  it("validates theme ids", () => {
    expect(isThemeId("nord")).toBe(true);
    expect(isThemeId("neon")).toBe(false);
    expect(isThemeId(undefined)).toBe(false);
  });

  it("writes the theme onto the document", () => {
    applyTheme("daylight");
    expect(document.documentElement.dataset.theme).toBe("daylight");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe("light");

    applyTheme("midnight");
    expect(document.documentElement.dataset.theme).toBe("midnight");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
  });

  it("returns a terminal palette per theme", () => {
    expect(terminalTheme("daylight").background).toBe("#fffdf9");
    expect(terminalTheme("nord").cursor).toBe("#92cbd9");
    expect(terminalTheme("graphite").cursorAccent).toBe("#141413");
    expect(terminalTheme("midnight").selectionForeground).toBe("#ffffff");
  });
});
