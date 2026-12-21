import type { ITheme } from "@xterm/xterm";

/**
 * Built-in appearance presets. Ids are persisted in `shellx.settings.v1` and
 * mirrored as `data-theme` on <html>; the inline boot script in index.html
 * carries a copy of the id list, so add new ids in both places.
 */
export const THEMES = [
  { id: "midnight", label: "午夜", description: "暖炭黑 · 骨白 · 铜橙", dark: true },
  { id: "graphite", label: "石墨", description: "中性石墨 · 米白 · 琥珀", dark: true },
  { id: "nord", label: "北境", description: "蓝灰 · 雪白 · 冰蓝", dark: true },
  { id: "daylight", label: "日光", description: "暖纸 · 墨色 · 赭铜", dark: false },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

export const DEFAULT_THEME: ThemeId = "midnight";

export function isThemeId(value: unknown): value is ThemeId {
  return THEMES.some((theme) => theme.id === value);
}

/** The only place that writes theme state onto the document. */
export function applyTheme(theme: ThemeId): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.classList.toggle("dark", theme !== "daylight");
  root.style.colorScheme = theme === "daylight" ? "light" : "dark";
}

/**
 * xterm palettes mirror the UI themes in src/index.css: same terminal
 * background, bright readable foreground and the same accent as the cursor.
 */
const TERMINAL_THEMES: Record<ThemeId, ITheme> = {
  midnight: {
    background: "#0d0d0f",
    foreground: "#eae7e0",
    cursor: "#e8a274",
    cursorAccent: "#0d0d0f",
    selectionBackground: "rgba(232, 162, 116, 0.26)",
    selectionForeground: "#ffffff",
    black: "#222226",
    red: "#ff8a80",
    green: "#6fd99a",
    yellow: "#f2c166",
    blue: "#86b9f0",
    magenta: "#d7a6e8",
    cyan: "#7ccfd6",
    white: "#eae7e0",
    brightBlack: "#8e8a83",
    brightRed: "#ffb3aa",
    brightGreen: "#98e8b3",
    brightYellow: "#f7d58f",
    brightBlue: "#a9cdf5",
    brightMagenta: "#e6c2f2",
    brightCyan: "#a3e1e6",
    brightWhite: "#fbf9f4",
  },
  graphite: {
    background: "#141413",
    foreground: "#eae7df",
    cursor: "#e8b468",
    cursorAccent: "#141413",
    selectionBackground: "rgba(232, 180, 104, 0.25)",
    selectionForeground: "#ffffff",
    black: "#252522",
    red: "#ff9389",
    green: "#7fd99e",
    yellow: "#f3c66d",
    blue: "#9cc7ee",
    magenta: "#dcb2e5",
    cyan: "#85d4d8",
    white: "#eae7df",
    brightBlack: "#949086",
    brightRed: "#ffb7af",
    brightGreen: "#a3e8ba",
    brightYellow: "#f7d794",
    brightBlue: "#b8d6f3",
    brightMagenta: "#e8c9ef",
    brightCyan: "#a8e2e5",
    brightWhite: "#fcfaf5",
  },
  nord: {
    background: "#202631",
    foreground: "#edf1f7",
    cursor: "#92cbd9",
    cursorAccent: "#202631",
    selectionBackground: "rgba(146, 203, 217, 0.26)",
    selectionForeground: "#ffffff",
    black: "#343d4d",
    red: "#ff9aa1",
    green: "#9fd6a9",
    yellow: "#f1d08c",
    blue: "#9dc3e0",
    magenta: "#d3b5e5",
    cyan: "#92cbd9",
    white: "#e6ebf3",
    brightBlack: "#8d99ad",
    brightRed: "#ffbcc1",
    brightGreen: "#bfe5c5",
    brightYellow: "#f7e0ad",
    brightBlue: "#bcd8ee",
    brightMagenta: "#e3cef0",
    brightCyan: "#b5dfe7",
    brightWhite: "#f8fafd",
  },
  daylight: {
    background: "#fffdf9",
    foreground: "#211d18",
    cursor: "#96502a",
    cursorAccent: "#fffdf9",
    selectionBackground: "rgba(150, 80, 42, 0.2)",
    selectionForeground: "#211d18",
    black: "#211d18",
    red: "#a82d24",
    green: "#186b3b",
    yellow: "#7a4b00",
    blue: "#0e5e80",
    magenta: "#7b3a8f",
    cyan: "#1a6a73",
    white: "#6b6257",
    brightBlack: "#524a40",
    brightRed: "#c23a2f",
    brightGreen: "#1f7d47",
    brightYellow: "#8a5700",
    brightBlue: "#146e94",
    brightMagenta: "#8d47a2",
    brightCyan: "#207a84",
    brightWhite: "#211d18",
  },
};

export function terminalTheme(theme: ThemeId): ITheme {
  return { ...TERMINAL_THEMES[theme] };
}
