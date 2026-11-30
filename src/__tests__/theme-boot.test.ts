// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import BOOT from "../../public/theme-boot.js?raw";
import { DEFAULT_THEME_MODE, resolveTheme } from "../theme";
import { SETTINGS_STORAGE_KEY } from "../settings";

// The boot script runs before the stylesheet, as a classic script (the CSP
// forbids inline scripts), so the first paint already has the right theme.

function boot(stored: unknown, systemDark: boolean): HTMLElement {
  const root = document.documentElement;
  delete root.dataset["theme"];
  delete root.dataset["themeMode"];
  root.style.colorScheme = "";
  localStorage.clear();
  if (stored !== undefined) {
    localStorage.setItem(SETTINGS_STORAGE_KEY, typeof stored === "string" ? stored : JSON.stringify(stored));
  }
  window.matchMedia = ((q: string) => ({
    matches: q === "(prefers-color-scheme: dark)" ? systemDark : false,
    media: q,
  })) as unknown as typeof window.matchMedia;
  new Function(BOOT)();
  return root;
}

describe("theme boot script", () => {
  beforeEach(() => localStorage.clear());

  it("applies a saved light or dark choice whatever the system says", () => {
    for (const theme of ["light", "dark"] as const) {
      for (const systemDark of [true, false]) {
        const root = boot({ language: "fr", theme }, systemDark);
        expect(root.dataset["theme"]).toBe(theme);
        expect(root.dataset["themeMode"]).toBe(theme);
        expect(root.style.colorScheme).toBe(theme);
      }
    }
  });

  it("follows the system in auto mode", () => {
    expect(boot({ theme: "auto" }, true).dataset["theme"]).toBe("dark");
    expect(boot({ theme: "auto" }, false).dataset["theme"]).toBe("light");
  });

  it("agrees with resolveTheme for the default when nothing is saved", () => {
    for (const systemDark of [true, false]) {
      const root = boot(undefined, systemDark);
      expect(root.dataset["themeMode"]).toBe(DEFAULT_THEME_MODE);
      expect(root.dataset["theme"]).toBe(resolveTheme(DEFAULT_THEME_MODE, systemDark));
    }
  });

  it("survives corrupted settings and unknown values", () => {
    expect(boot("{oops", true).dataset["themeMode"]).toBe(DEFAULT_THEME_MODE);
    expect(boot({ theme: "neon" }, true).dataset["themeMode"]).toBe(DEFAULT_THEME_MODE);
  });
});
