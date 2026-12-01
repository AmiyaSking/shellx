/**
 * Global shortcut helpers. A binding is a canonical string such as
 * `ctrl+shift+p`: modifiers in ctrl/alt/shift/meta order, then a lower-cased
 * key. Everything (settings, recorder, event matching) goes through these
 * helpers so the stored form and the compared form can never drift.
 */

import { isMac } from "./platform";

export const SHORTCUT_ACTIONS = [
  "palette",
  "toggleExplorer",
  "duplicateTab",
  "closePane",
  "splitRow",
  "splitColumn",
] as const;

export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number];

/**
 * Defaults per platform. macOS users expect `Cmd` for app-level actions, so
 * the same actions bind to `meta+shift+*` there. Windows (and Linux) keep the
 * original `ctrl+shift+*` set.
 */
const WINDOWS_DEFAULT_SHORTCUTS: Record<ShortcutAction, string> = {
  palette: "ctrl+shift+p",
  toggleExplorer: "ctrl+shift+b",
  duplicateTab: "ctrl+shift+t",
  closePane: "ctrl+shift+w",
  splitRow: "ctrl+shift+d",
  splitColumn: "ctrl+shift+e",
};

const MAC_DEFAULT_SHORTCUTS: Record<ShortcutAction, string> = {
  palette: "meta+shift+p",
  toggleExplorer: "meta+shift+b",
  duplicateTab: "meta+shift+t",
  closePane: "meta+shift+w",
  splitRow: "meta+shift+d",
  splitColumn: "meta+shift+e",
};

/**
 * Built-in defaults for this platform. Read lazily rather than as a frozen
 * constant so `setMacOverride` in tests (and the platform at import time)
 * agree; callers that need a stable snapshot already copy the object.
 */
export function defaultShortcuts(): Record<ShortcutAction, string> {
  return { ...(isMac() ? MAC_DEFAULT_SHORTCUTS : WINDOWS_DEFAULT_SHORTCUTS) };
}

/** Tuple form for equality checks ("is this combo still the default?"). */
export function defaultShortcut(action: ShortcutAction): string {
  return (isMac() ? MAC_DEFAULT_SHORTCUTS : WINDOWS_DEFAULT_SHORTCUTS)[action];
}

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  palette: "命令面板",
  toggleExplorer: "显示 / 隐藏连接面板",
  duplicateTab: "复制当前标签",
  closePane: "关闭当前窗格",
  splitRow: "上下分屏",
  splitColumn: "左右分屏",
};

/** Terminal-internal shortcuts keep their fixed bindings, on both platforms.
 *
 * The terminal binds `mod = ctrl || meta` for each of these (see
 * `TerminalPane.attachCustomKeyEventHandler`), so the meta variants must be
 * reserved too — otherwise a user could bind a global shortcut to `Cmd+Shift+C`
 * that silently fights the terminal's copy. */
export const RESERVED_SHORTCUTS: Record<string, true> = {
  "ctrl+shift+f": true,
  "meta+shift+f": true,
  "ctrl+shift+=": true,
  "meta+shift+=": true,
  "ctrl+shift+-": true,
  "meta+shift+-": true,
  "ctrl+shift+c": true,
  "meta+shift+c": true,
  "ctrl+shift+v": true,
  "meta+shift+v": true,
  "ctrl+tab": true,
  "meta+tab": true,
};

/**
 * Combos the OS (macOS) claims before the webview sees them, so a binding that
 * looks valid would never fire. Only applied on macOS; Windows users may bind
 * Ctrl+W, Ctrl+Q, etc. freely.
 */
const MAC_SYSTEM_SHORTCUTS: Record<string, true> = {
  "meta+q": true,
  "meta+w": true,
  "meta+h": true,
  "meta+m": true,
  "meta+,": true,
  "meta+tab": true,
  "meta+space": true,
  "meta+ctrl+f": true,
};

/** True when a combo is already taken by the terminal or the platform. */
export function isCombinationTaken(combo: string): boolean {
  return RESERVED_SHORTCUTS[combo] || (isMac() && MAC_SYSTEM_SHORTCUTS[combo]);
}

const MODIFIER_KEYS: Record<string, true> = {
  control: true,
  shift: true,
  alt: true,
  meta: true,
  os: true,
};

/** Builds the canonical combo for a key event, or `null` when the event is not
 * usable as a binding (modifier-only, bare key, or the ambiguous `+` key). */
export function comboFromEvent(
  event: Pick<
    KeyboardEvent,
    "key" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"
  >,
): string | null {
  const key = event.key.toLowerCase();
  if (!key || key === "+" || key === "unidentified" || MODIFIER_KEYS[key]) {
    return null;
  }
  const parts: string[] = [];
  if (event.ctrlKey) parts.push("ctrl");
  if (event.altKey) parts.push("alt");
  if (event.shiftKey) parts.push("shift");
  if (event.metaKey) parts.push("meta");
  return parts.length > 0 ? [...parts, key].join("+") : null;
}

/** True for canonical combos that carry a real key and at least Ctrl/Alt/Meta. */
export function isShortcutCombo(value: string): boolean {
  if (!value) return false;
  const parts = value.split("+");
  if (parts.length < 2) return false;
  const key = parts[parts.length - 1];
  if (!key || MODIFIER_KEYS[key]) return false;
  const modifiers = parts.slice(0, -1);
  if (new Set(modifiers).size !== modifiers.length) return false;
  if (!modifiers.every((part) => ["ctrl", "alt", "shift", "meta"].includes(part))) {
    return false;
  }
  return modifiers.some(
    (modifier) => modifier === "ctrl" || modifier === "alt" || modifier === "meta",
  );
}

const NAMED_KEYS: Record<string, string> = {
  " ": "Space",
  space: "Space",
  tab: "Tab",
  escape: "Esc",
  enter: "Enter",
  backspace: "Backspace",
  delete: "Delete",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  pageup: "PgUp",
  pagedown: "PgDn",
  home: "Home",
  end: "End",
};

/** Human-readable form, e.g. `Ctrl+Shift+P` or `Cmd+Alt+←`. */
export function formatCombo(combo: string): string {
  if (!combo) return "未绑定";
  return combo
    .split("+")
    .map((part) => {
      if (part === "ctrl") return "Ctrl";
      if (part === "alt") return "Alt";
      if (part === "shift") return "Shift";
      if (part === "meta") return "Cmd";
      return NAMED_KEYS[part] ?? part.toUpperCase();
    })
    .join("+");
}
