import { describe, it, expect, beforeEach } from "vitest";
import { loadSettings, saveSettings, SETTINGS_STORAGE_KEY } from "../settings";
import { DEFAULT_THEME_MODE } from "../theme";

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(k: string): string | null { return this.data.get(k) ?? null; }
  setItem(k: string, v: string): void { this.data.set(k, String(v)); }
  removeItem(k: string): void { this.data.delete(k); }
  clear(): void { this.data.clear(); }
}

beforeEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemoryStorage();
});

describe("settings persistence", () => {
  it("uses the default theme when nothing was saved", () => {
    expect(loadSettings().theme).toBe(DEFAULT_THEME_MODE);
  });

  it("keeps the language of settings saved before the theme existed", () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ language: "de" }));
    const s = loadSettings();
    expect(s.language).toBe("de");
    expect(s.theme).toBe(DEFAULT_THEME_MODE);
  });

  it("round-trips the chosen theme across a restart", () => {
    for (const theme of ["light", "dark", "auto"] as const) {
      saveSettings({ ...loadSettings(), theme });
      expect(loadSettings().theme).toBe(theme);
    }
  });

  it("saves the theme next to the language under the same key", () => {
    saveSettings({ language: "en", theme: "dark" });
    expect(JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!)).toEqual({ language: "en", theme: "dark" });
  });

  it("replaces an invalid stored theme with the default", () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ language: "en", theme: "purple" }));
    expect(loadSettings().theme).toBe(DEFAULT_THEME_MODE);
  });

  it("falls back to defaults on corrupted JSON", () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, "{not json");
    expect(loadSettings().theme).toBe(DEFAULT_THEME_MODE);
  });
});
