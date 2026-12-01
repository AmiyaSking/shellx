/**
 * Platform detection for behaviour that must differ between macOS and the
 * Windows-oriented defaults the rest of the UI was written against: default
 * shortcut modifiers, terminal copy/paste keys, and whether the window keeps
 * native decorations (and therefore the traffic lights).
 *
 * Kept free of Tauri imports so unit tests can override the answer.
 */

let macOverride: boolean | null = null;

/**
 * True on macOS.
 *
 * `navigator.userAgent` is the reliable signal: WKWebView reports
 * "Macintosh; Intel Mac OS X" for both Intel and Apple Silicon. The classic
 * `navigator.platform` is deprecated and reports "MacIntel" even on ARM.
 */
export function isMac(): boolean {
  if (macOverride !== null) return macOverride;
  if (typeof navigator === "undefined") return false;
  return /Macintosh|Mac OS X/.test(navigator.userAgent);
}

/** Test seam: force `isMac()` to a fixed answer, or `null` to restore detection. */
export function setMacOverride(value: boolean | null): void {
  macOverride = value;
}

/**
 * The primary command modifier for this platform: `meta` on macOS (`Cmd`),
 * `ctrl` elsewhere. Shortcut defaults are built from this so a fresh install
 * feels native on both.
 */
export function isPrimaryModifier(combo: string): boolean {
  return isMac() ? combo.startsWith("meta+") : combo.startsWith("ctrl+");
}
