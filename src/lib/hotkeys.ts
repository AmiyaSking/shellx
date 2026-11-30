/**
 * Global shortcut helpers. A binding is a canonical string such as
 * `ctrl+shift+p`: modifiers in ctrl/alt/shift/meta order, then a lower-cased
 * key. Everything (settings, recorder, event matching) goes through these
 * helpers so the stored form and the compared form can never drift.
 */

export const SHORTCUT_ACTIONS = [
  "palette",
  "toggleExplorer",
  "duplicateTab",
  "closePane",
  "splitRow",
  "splitColumn",
] as const;

export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number];

export const DEFAULT_SHORTCUTS: Record<ShortcutAction, string> = {
  palette: "ctrl+shift+p",
  toggleExplorer: "ctrl+shift+b",
  duplicateTab: "ctrl+shift+t",
  closePane: "ctrl+shift+w",
  splitRow: "ctrl+shift+d",
  splitColumn: "ctrl+shift+e",
};

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  palette: "命令面板",
  toggleExplorer: "显示 / 隐藏连接面板",
  duplicateTab: "复制当前标签",
  closePane: "关闭当前窗格",
  splitRow: "上下分屏",
  splitColumn: "左右分屏",
};

/** Terminal-internal shortcuts keep their fixed bindings. */
export const RESERVED_SHORTCUTS: Record<string, true> = {
  "ctrl+shift+f": true,
  "ctrl+shift+=": true,
  "ctrl+shift+-": true,
  "ctrl+tab": true,
};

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
