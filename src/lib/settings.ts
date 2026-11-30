import { DEFAULT_THEME, isThemeId, type ThemeId } from "./theme";
import {
  DEFAULT_SHORTCUTS,
  isShortcutCombo,
  SHORTCUT_ACTIONS,
  type ShortcutAction,
} from "./hotkeys";

export interface AppSettings {
  /** Built-in appearance preset driving CSS tokens and the terminal palette. */
  theme: ThemeId;
  /** What closing the window does: ask each time, keep running in the tray, or quit. */
  closeBehavior: CloseBehavior;
  /** Start hidden in the tray; Rust reads ui_state.json before the window shows. */
  startMinimized: boolean;
  fontSize: number;
  scrollback: number;
  cursorBlink: boolean;
  /** Ask before pasting multi-line or very large text into a shell. */
  pasteWarning: boolean;
  /** Copy the terminal selection to the clipboard as soon as it changes. */
  copyOnSelect: boolean;
  /** Reopen saved tabs/panes and reconnect on startup. */
  restoreWorkspace: boolean;
  /** Write raw PTY output to the app data directory. */
  sessionLogging: boolean;
  /** Delete daily audit files older than this many days; 0 keeps everything. */
  auditRetentionDays: number;
  /** Canonical global shortcut combos (`ctrl+shift+p`); `""` means unbound. */
  shortcuts: Record<ShortcutAction, string>;
}

const KEY = "shellx.settings.v1";
const LEGACY_FONT_KEY = "shellx.fontSize";
export const SETTINGS_EVENT = "shellx:settings";

export const CLOSE_BEHAVIORS = ["ask", "tray", "exit"] as const;

/** Persisted answer to the close confirmation prompt. */
export type CloseBehavior = (typeof CLOSE_BEHAVIORS)[number];

export function isCloseBehavior(value: unknown): value is CloseBehavior {
  return CLOSE_BEHAVIORS.some((behavior) => behavior === value);
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: DEFAULT_THEME,
  closeBehavior: "ask",
  startMinimized: false,
  fontSize: 13,
  scrollback: 5000,
  cursorBlink: true,
  pasteWarning: true,
  copyOnSelect: false,
  restoreWorkspace: false,
  sessionLogging: false,
  auditRetentionDays: 0,
  shortcuts: { ...DEFAULT_SHORTCUTS },
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalize(input: Partial<AppSettings> | null | undefined): AppSettings {
  return {
    theme: isThemeId(input?.theme) ? input.theme : DEFAULT_SETTINGS.theme,
    closeBehavior: isCloseBehavior(input?.closeBehavior)
      ? input.closeBehavior
      : DEFAULT_SETTINGS.closeBehavior,
    startMinimized:
      typeof input?.startMinimized === "boolean"
        ? input.startMinimized
        : DEFAULT_SETTINGS.startMinimized,
    fontSize: clamp(
      Number.isFinite(input?.fontSize) ? Number(input?.fontSize) : DEFAULT_SETTINGS.fontSize,
      10,
      24,
    ),
    scrollback: clamp(
      Number.isFinite(input?.scrollback)
        ? Number(input?.scrollback)
        : DEFAULT_SETTINGS.scrollback,
      1000,
      100000,
    ),
    cursorBlink:
      typeof input?.cursorBlink === "boolean"
        ? input.cursorBlink
        : DEFAULT_SETTINGS.cursorBlink,
    pasteWarning:
      typeof input?.pasteWarning === "boolean"
        ? input.pasteWarning
        : DEFAULT_SETTINGS.pasteWarning,
    copyOnSelect:
      typeof input?.copyOnSelect === "boolean"
        ? input.copyOnSelect
        : DEFAULT_SETTINGS.copyOnSelect,
    restoreWorkspace:
      typeof input?.restoreWorkspace === "boolean"
        ? input.restoreWorkspace
        : DEFAULT_SETTINGS.restoreWorkspace,
    sessionLogging:
      typeof input?.sessionLogging === "boolean"
        ? input.sessionLogging
        : DEFAULT_SETTINGS.sessionLogging,
    auditRetentionDays: Math.round(
      clamp(
        Number.isFinite(input?.auditRetentionDays)
          ? Number(input?.auditRetentionDays)
          : DEFAULT_SETTINGS.auditRetentionDays,
        0,
        3650,
      ),
    ),
    shortcuts: normalizeShortcuts(input?.shortcuts),
  };
}

/** Keeps only valid, unique combos; a collision leaves the later action unbound. */
function normalizeShortcuts(
  input: unknown,
): Record<ShortcutAction, string> {
  const source =
    typeof input === "object" && input !== null
      ? (input as Record<string, unknown>)
      : {};
  const result = {} as Record<ShortcutAction, string>;
  const used = new Set<string>();
  for (const action of SHORTCUT_ACTIONS) {
    const raw = source[action];
    const candidate =
      raw === ""
        ? ""
        : typeof raw === "string" && isShortcutCombo(raw)
          ? raw
          : DEFAULT_SHORTCUTS[action];
    if (candidate === "" || !used.has(candidate)) {
      result[action] = candidate;
      if (candidate) used.add(candidate);
    } else {
      result[action] = "";
    }
  }
  return result;
}

export function loadSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) {
      return normalize(JSON.parse(raw) as Partial<AppSettings>);
    }
    // Migrate the font-size value saved by the earlier font zoom shortcut.
    const legacyRaw = window.localStorage.getItem(LEGACY_FONT_KEY);
    if (legacyRaw !== null) {
      const legacyFont = Number(legacyRaw);
      if (Number.isFinite(legacyFont)) {
        return normalize({ ...DEFAULT_SETTINGS, fontSize: legacyFont });
      }
    }
  } catch {
    // Corrupt or unavailable storage: use defaults.
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(settings: AppSettings): void {
  const normalized = normalize(settings);
  try {
    window.localStorage.setItem(KEY, JSON.stringify(normalized));
    window.localStorage.setItem(LEGACY_FONT_KEY, String(normalized.fontSize));
  } catch {
    // Settings persistence is best-effort.
  }
  window.dispatchEvent(
    new CustomEvent<AppSettings>(SETTINGS_EVENT, { detail: normalized }),
  );
}
