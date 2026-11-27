import type { ITheme } from "@xterm/xterm";

/**
 * Built-in appearance presets. Ids are persisted in `shellx.settings.v1` and
 * mirrored as `data-theme` on <html>; the inline boot script in index.html
 * carries a copy of the id list, so add new ids in both places.
 */
export const THEMES = [
  { id: "midnight", label: "午夜", description: "深蓝黑 + 靛蓝", dark: true },
  { id: "graphite", label: "石墨", description: "中性深灰 + 琥珀", dark: true },
  { id: "nord", label: "北境", description: "蓝灰 + 冰蓝", dark: true },
  { id: "daylight", label: "日光", description: "浅色 + 靛蓝", dark: false },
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

const TERMINAL_THEMES: Record<ThemeId, ITheme> = {
  midnight: {
    background: "#090a0c",
    foreground: "#d2d5da",
    cursor: "#7c8cff",
    cursorAccent: "#090a0c",
    selectionBackground: "rgba(124, 140, 255, 0.25)",
    black: "#1b1d22",
    red: "#f87171",
    green: "#4ade80",
    yellow: "#fbbf24",
    blue: "#60a5fa",
    magenta: "#c084fc",
    cyan: "#22d3ee",
    white: "#d2d5da",
  },
  graphite: {
    background: "#0c0c0e",
    foreground: "#d6d6da",
    cursor: "#e6b566",
    cursorAccent: "#0c0c0e",
    selectionBackground: "rgba(230, 181, 102, 0.22)",
    black: "#1b1b1e",
    red: "#f87171",
    green: "#6ee7b7",
    yellow: "#fcd34d",
    blue: "#93c5fd",
    magenta: "#d8b4fe",
    cyan: "#67e8f9",
    white: "#d6d6da",
  },
  nord: {
    background: "#242933",
    foreground: "#d8dee9",
    cursor: "#88c0d0",
    cursorAccent: "#242933",
    selectionBackground: "rgba(136, 192, 208, 0.25)",
    black: "#3b4252",
    red: "#bf616a",
    green: "#a3be8c",
    yellow: "#ebcb8b",
    blue: "#81a1c1",
    magenta: "#b48ead",
    cyan: "#88c0d0",
    white: "#e5e9f0",
  },
  daylight: {
    background: "#ffffff",
    foreground: "#24292f",
    cursor: "#4f5bd5",
    cursorAccent: "#ffffff",
    selectionBackground: "rgba(79, 91, 213, 0.18)",
    black: "#24292f",
    red: "#cf222e",
    green: "#1a7f37",
    yellow: "#9a6700",
    blue: "#0969da",
    magenta: "#8250df",
    cyan: "#1b7c83",
    white: "#6e7781",
  },
};

export function terminalTheme(theme: ThemeId): ITheme {
  return { ...TERMINAL_THEMES[theme] };
}
