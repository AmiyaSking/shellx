import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  SETTINGS_EVENT,
} from "./settings";

describe("settings", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("returns defaults when storage is empty", () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings().fontSize).toBe(13);
    expect(loadSettings().theme).toBe("midnight");
  });

  it("persists the selected theme", () => {
    saveSettings({ ...DEFAULT_SETTINGS, theme: "daylight" });
    expect(loadSettings().theme).toBe("daylight");
  });

  it("falls back to the default theme for unknown ids", () => {
    window.localStorage.setItem(
      "shellx.settings.v1",
      JSON.stringify({ theme: "neon" }),
    );
    expect(loadSettings().theme).toBe("midnight");
  });

  it("persists the remembered close behavior", () => {
    expect(loadSettings().closeBehavior).toBe("ask");
    saveSettings({ ...DEFAULT_SETTINGS, closeBehavior: "tray" });
    expect(loadSettings().closeBehavior).toBe("tray");
  });

  it("rejects unknown close behaviors", () => {
    window.localStorage.setItem(
      "shellx.settings.v1",
      JSON.stringify({ closeBehavior: "hibernate" }),
    );
    expect(loadSettings().closeBehavior).toBe("ask");
  });

  it("persists start-minimized for the next launch", () => {
    expect(loadSettings().startMinimized).toBe(false);
    saveSettings({ ...DEFAULT_SETTINGS, startMinimized: true });
    expect(loadSettings().startMinimized).toBe(true);
  });

  it("rejects non-boolean start-minimized values", () => {
    window.localStorage.setItem(
      "shellx.settings.v1",
      JSON.stringify({ startMinimized: "yes" }),
    );
    expect(loadSettings().startMinimized).toBe(false);
  });

  it("keeps audit files forever by default and clamps retention days", () => {
    expect(loadSettings().auditRetentionDays).toBe(0);
    saveSettings({ ...DEFAULT_SETTINGS, auditRetentionDays: 30.6 });
    expect(loadSettings().auditRetentionDays).toBe(31);
    saveSettings({ ...DEFAULT_SETTINGS, auditRetentionDays: -5 });
    expect(loadSettings().auditRetentionDays).toBe(0);
  });

  it("ships default shortcuts and normalizes stored values", () => {
    expect(loadSettings().shortcuts.palette).toBe("ctrl+shift+p");
    window.localStorage.setItem(
      "shellx.settings.v1",
      JSON.stringify({ shortcuts: { palette: "alt+p", closePane: "p" } }),
    );
    const loaded = loadSettings();
    expect(loaded.shortcuts.palette).toBe("alt+p");
    expect(loaded.shortcuts.closePane).toBe("ctrl+shift+w");
  });

  it("unbinds an action whose combo collides with another binding", () => {
    window.localStorage.setItem(
      "shellx.settings.v1",
      JSON.stringify({ shortcuts: { palette: "ctrl+shift+b" } }),
    );
    const loaded = loadSettings();
    expect(loaded.shortcuts.palette).toBe("ctrl+shift+b");
    expect(loaded.shortcuts.toggleExplorer).toBe("");
  });

  it("migrates the legacy font-size key", () => {
    window.localStorage.setItem("shellx.fontSize", "18");
    const settings = loadSettings();
    expect(settings.fontSize).toBe(18);
    expect(settings.scrollback).toBe(DEFAULT_SETTINGS.scrollback);
  });

  it("clamps out-of-range values and persists booleans", () => {
    saveSettings({
      ...DEFAULT_SETTINGS,
      fontSize: 99,
      scrollback: 1,
      cursorBlink: false,
      restoreWorkspace: true,
      sessionLogging: true,
    });

    const loaded = loadSettings();
    expect(loaded.fontSize).toBe(24);
    expect(loaded.scrollback).toBe(1000);
    expect(loaded.cursorBlink).toBe(false);
    expect(loaded.restoreWorkspace).toBe(true);
    expect(loaded.sessionLogging).toBe(true);
  });

  it("dispatches a settings event with normalized values", () => {
    const handler = vi.fn();
    window.addEventListener(SETTINGS_EVENT, handler);

    saveSettings({ ...DEFAULT_SETTINGS, fontSize: 5, theme: "nord" });

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0][0] as CustomEvent;
    expect(event.detail.fontSize).toBe(10);
    expect(event.detail.theme).toBe("nord");
    window.removeEventListener(SETTINGS_EVENT, handler);
  });
});
