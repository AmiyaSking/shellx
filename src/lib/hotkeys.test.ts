import { describe, expect, it } from "vitest";
import {
  comboFromEvent,
  DEFAULT_SHORTCUTS,
  formatCombo,
  isShortcutCombo,
} from "./hotkeys";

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
    const combos = Object.values(DEFAULT_SHORTCUTS);
    expect(new Set(combos).size).toBe(combos.length);
    expect(combos.every(isShortcutCombo)).toBe(true);
  });
});
