import { describe, expect, it } from "vitest";
import {
  comboFromEvent,
  defaultShortcut,
  defaultShortcuts,
  formatCombo,
  isCombinationTaken,
  isShortcutCombo,
  RESERVED_SHORTCUTS,
} from "./hotkeys";
import { setMacOverride } from "./platform";

describe("hotkeys", () => {
  it("builds canonical combos from key events", () => {
    expect(
      comboFromEvent(
        new KeyboardEvent("keydown", { key: "P", ctrlKey: true, shiftKey: true }),
      ),
    ).toBe("ctrl+shift+p");
    expect(
      comboFromEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowUp",
          altKey: true,
          metaKey: true,
        }),
      ),
    ).toBe("alt+meta+arrowup");
  });

  it("ignores modifier-only, bare and ambiguous keys", () => {
    expect(
      comboFromEvent(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true })),
    ).toBeNull();
    expect(comboFromEvent(new KeyboardEvent("keydown", { key: "p" }))).toBeNull();
    expect(
      comboFromEvent(new KeyboardEvent("keydown", { key: "+", ctrlKey: true })),
    ).toBeNull();
    expect(comboFromEvent(new KeyboardEvent("keydown", { key: "Unidentified" }))).toBeNull();
  });

  it("validates stored combos", () => {
    expect(isShortcutCombo("ctrl+shift+p")).toBe(true);
    expect(isShortcutCombo("alt+arrowup")).toBe(true);
    expect(isShortcutCombo("shift+p")).toBe(false);
    expect(isShortcutCombo("ctrl+shift")).toBe(false);
    expect(isShortcutCombo("ctrl+ctrl+p")).toBe(false);
    expect(isShortcutCombo("hyper+p")).toBe(false);
    expect(isShortcutCombo("")).toBe(false);
  });

  it("formats combos for the settings UI", () => {
    expect(formatCombo("ctrl+shift+p")).toBe("Ctrl+Shift+P");
    expect(formatCombo("meta+alt+arrowleft")).toBe("Cmd+Alt+←");
    expect(formatCombo("")).toBe("未绑定");
  });

  it("ships unique defaults that are all valid", () => {
    for (const mac of [false, true]) {
      setMacOverride(mac);
      const combos = Object.values(defaultShortcuts());
      expect(new Set(combos).size).toBe(combos.length);
      expect(combos.every(isShortcutCombo)).toBe(true);
      setMacOverride(null);
    }
  });

  it("uses Cmd defaults on macOS and Ctrl elsewhere", () => {
    setMacOverride(true);
    try {
      expect(defaultShortcut("palette")).toBe("meta+shift+p");
      expect(defaultShortcuts().toggleExplorer).toBe("meta+shift+b");
    } finally {
      setMacOverride(null);
    }
    setMacOverride(false);
    try {
      expect(defaultShortcut("palette")).toBe("ctrl+shift+p");
    } finally {
      setMacOverride(null);
    }
  });

  it("reserves the terminal copy/paste bindings on both modifiers", () => {
    expect(RESERVED_SHORTCUTS["ctrl+shift+c"]).toBe(true);
    expect(RESERVED_SHORTCUTS["meta+shift+c"]).toBe(true);
    expect(RESERVED_SHORTCUTS["ctrl+shift+v"]).toBe(true);
    expect(RESERVED_SHORTCUTS["meta+shift+v"]).toBe(true);
  });

  it("reserves macOS system shortcuts only on macOS", () => {
    setMacOverride(true);
    try {
      expect(isCombinationTaken("meta+q")).toBe(true);
      expect(isCombinationTaken("meta+w")).toBe(true);
      // Windows keeps these free.
    } finally {
      setMacOverride(null);
    }
    setMacOverride(false);
    try {
      expect(isCombinationTaken("meta+q")).toBe(false);
      expect(isCombinationTaken("ctrl+w")).toBe(false);
      expect(isCombinationTaken("ctrl+shift+c")).toBe(true);
    } finally {
      setMacOverride(null);
    }
  });
});
