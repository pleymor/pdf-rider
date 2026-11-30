import { describe, it, expect, vi } from "vitest";
import {
  DEFAULT_THEME_MODE,
  ThemeController,
  parseThemeMode,
  resolveTheme,
  type SystemThemeQuery,
  type ThemeMode,
  type ThemeRoot,
} from "../theme";

/** A stand-in for `matchMedia("(prefers-color-scheme: dark)")` that tests can flip. */
class FakeSystemQuery implements SystemThemeQuery {
  private listeners = new Set<() => void>();
  constructor(public matches: boolean) {}
  addEventListener(_type: "change", l: () => void): void { this.listeners.add(l); }
  removeEventListener(_type: "change", l: () => void): void { this.listeners.delete(l); }
  /** Windows switches between light and dark apps. */
  set(dark: boolean): void {
    this.matches = dark;
    this.listeners.forEach(l => l());
  }
  get listenerCount(): number { return this.listeners.size; }
}

function fakeRoot(): ThemeRoot {
  return { dataset: {}, style: { colorScheme: "" } };
}

describe("resolveTheme", () => {
  it("keeps an explicit light or dark choice whatever the system says", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("light", false)).toBe("light");
    expect(resolveTheme("dark", true)).toBe("dark");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("follows the system preference in auto mode", () => {
    expect(resolveTheme("auto", true)).toBe("dark");
    expect(resolveTheme("auto", false)).toBe("light");
  });
});

describe("parseThemeMode", () => {
  it("accepts the three modes", () => {
    for (const m of ["auto", "light", "dark"] as const) expect(parseThemeMode(m)).toBe(m);
  });

  it("falls back to the default for anything else", () => {
    for (const v of [undefined, null, "", "Dark", "blue", 1, {}]) {
      expect(parseThemeMode(v)).toBe(DEFAULT_THEME_MODE);
    }
  });
});

describe("ThemeController", () => {
  it("applies the resolved theme to the root at construction", () => {
    const root = fakeRoot();
    new ThemeController({ root, system: new FakeSystemQuery(true), mode: "auto" });
    expect(root.dataset["theme"]).toBe("dark");
    expect(root.dataset["themeMode"]).toBe("auto");
    expect(root.style.colorScheme).toBe("dark");
  });

  it("switches theme when the user picks another mode", () => {
    const root = fakeRoot();
    const c = new ThemeController({ root, system: new FakeSystemQuery(true), mode: "auto" });
    c.setMode("light");
    expect(root.dataset["theme"]).toBe("light");
    expect(root.style.colorScheme).toBe("light");
    expect(c.resolved).toBe("light");
    expect(c.mode).toBe("light");
  });

  it("updates live when the system changes in auto mode", () => {
    const root = fakeRoot();
    const system = new FakeSystemQuery(false);
    const onChange = vi.fn();
    new ThemeController({ root, system, mode: "auto", onResolvedChange: onChange });
    expect(root.dataset["theme"]).toBe("light");

    system.set(true);
    expect(root.dataset["theme"]).toBe("dark");
    system.set(false);
    expect(root.dataset["theme"]).toBe("light");
    expect(onChange.mock.calls.map(c => c[0])).toEqual(["dark", "light"]);
  });

  it("ignores system changes while a fixed mode is chosen", () => {
    const root = fakeRoot();
    const system = new FakeSystemQuery(false);
    new ThemeController({ root, system, mode: "dark" });
    system.set(false);
    system.set(true);
    system.set(false);
    expect(root.dataset["theme"]).toBe("dark");
  });

  it("picks up the current system theme when going back to auto", () => {
    const root = fakeRoot();
    const system = new FakeSystemQuery(false);
    const c = new ThemeController({ root, system, mode: "dark" });
    system.set(false);
    c.setMode("auto");
    expect(root.dataset["theme"]).toBe("light");
  });

  it("asks the native window to follow the mode (null = follow Windows)", () => {
    const native = vi.fn();
    const c = new ThemeController({ root: fakeRoot(), system: new FakeSystemQuery(true), mode: "light", native });
    c.setMode("dark");
    c.setMode("auto");
    expect(native.mock.calls.map(c => c[0])).toEqual(["light", "dark", null]);
  });

  it("does not call the native window again on a system change", () => {
    const native = vi.fn();
    const system = new FakeSystemQuery(true);
    new ThemeController({ root: fakeRoot(), system, mode: "auto", native });
    system.set(false);
    expect(native).toHaveBeenCalledTimes(1);
  });

  it("keeps working when the native call fails (browser preview)", async () => {
    const native = vi.fn().mockRejectedValue(new Error("not in Tauri"));
    const root = fakeRoot();
    const c = new ThemeController({ root, system: new FakeSystemQuery(true), mode: "auto", native });
    c.setMode("light");
    await Promise.resolve();
    expect(root.dataset["theme"]).toBe("light");
  });

  it("treats a missing media query as a light system", () => {
    const root = fakeRoot();
    new ThemeController({ root, system: null, mode: "auto" });
    expect(root.dataset["theme"]).toBe("light");
  });

  it("stops listening once disposed", () => {
    const system = new FakeSystemQuery(false);
    const root = fakeRoot();
    const c = new ThemeController({ root, system, mode: "auto" });
    expect(system.listenerCount).toBe(1);
    c.dispose();
    expect(system.listenerCount).toBe(0);
    system.set(true);
    expect(root.dataset["theme"]).toBe("light");
  });

  it("normalises an invalid mode instead of breaking the UI", () => {
    const root = fakeRoot();
    const c = new ThemeController({ root, system: new FakeSystemQuery(true), mode: "neon" as ThemeMode });
    expect(c.mode).toBe(DEFAULT_THEME_MODE);
  });
});
