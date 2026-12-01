import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setMacOverride } from "./platform";
import {
  defaultSettings,
  loadSettings,
  saveSettings,
  SETTINGS_EVENT,
} from "./settings";

describe("settings", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    setMacOverride(null);
  });

  it("returns defaults when storage is empty", () => {
    expect(loadSettings()).toEqual(defaultSettings());
    expect(loadSettings().fontSize).toBe(13);
    expect(loadSettings().theme).toBe("midnight");
  });

  it("persists the selected theme", () => {
    saveSettings({ ...defaultSettings(), theme: "daylight" });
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
    saveSettings({ ...defaultSettings(), closeBehavior: "tray" });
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
    saveSettings({ ...defaultSettings(), startMinimized: true });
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
    saveSettings({ ...defaultSettings(), auditRetentionDays: 30.6 });
    expect(loadSettings().auditRetentionDays).toBe(31);
    saveSettings({ ...defaultSettings(), auditRetentionDays: -5 });
    expect(loadSettings().auditRetentionDays).toBe(0);
  });

  it("ships default shortcuts and normalizes stored values", () => {
    setMacOverride(false);
    expect(loadSettings().shortcuts.palette).toBe("ctrl+shift+p");
    window.localStorage.setItem(
      "shellx.settings.v1",
      JSON.stringify({ shortcuts: { palette: "alt+p", closePane: "p" } }),
    );
    const loaded = loadSettings();
    expect(loaded.shortcuts.palette).toBe("alt+p");
    expect(loaded.shortcuts.closePane).toBe("ctrl+shift+w");
  });

  it("defaults to Cmd shortcuts on macOS", () => {
    setMacOverride(true);
    const loaded = loadSettings();
    expect(loaded.shortcuts.palette).toBe("meta+shift+p");
    expect(loaded.shortcuts.closePane).toBe("meta+shift+w");
    // An invalid stored value falls back to the platform default, not to Ctrl.
    window.localStorage.setItem(
      "shellx.settings.v1",
      JSON.stringify({ shortcuts: { closePane: "p" } }),
    );
    expect(loadSettings().shortcuts.closePane).toBe("meta+shift+w");
  });

  it("unbinds an action whose combo collides with another binding", () => {
    setMacOverride(false);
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
    expect(settings.scrollback).toBe(defaultSettings().scrollback);
  });

  it("clamps out-of-range values and persists booleans", () => {
    saveSettings({
      ...defaultSettings(),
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

    saveSettings({ ...defaultSettings(), fontSize: 5, theme: "nord" });

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0][0] as CustomEvent;
    expect(event.detail.fontSize).toBe(10);
    expect(event.detail.theme).toBe("nord");
    window.removeEventListener(SETTINGS_EVENT, handler);
  });
});
