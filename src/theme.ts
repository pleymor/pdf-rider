// Application theme: dark, light, or auto (follows Windows, live).
//
// The first paint is themed by public/theme-boot.js, which runs before the
// stylesheet; this controller takes over once the app starts. Both write the
// same attributes on <html>, which app.css keys its colour tokens on:
//   data-theme       "light" | "dark"   the theme in effect
//   data-theme-mode  "auto" | "light" | "dark"   the user's choice
// PDF pages are never themed: canvases keep the document's own colours.

export type ThemeMode = "auto" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_MODES: readonly ThemeMode[] = ["auto", "light", "dark"];

/** Keep in sync with public/theme-boot.js (a test checks they agree). */
export const DEFAULT_THEME_MODE: ThemeMode = "auto";

export const SYSTEM_DARK_QUERY = "(prefers-color-scheme: dark)";

export function parseThemeMode(value: unknown): ThemeMode {
  return THEME_MODES.includes(value as ThemeMode) ? (value as ThemeMode) : DEFAULT_THEME_MODE;
}

export function resolveTheme(mode: ThemeMode, systemPrefersDark: boolean): ResolvedTheme {
  if (mode === "auto") return systemPrefersDark ? "dark" : "light";
  return mode;
}

/** The part of a MediaQueryList the controller uses. */
export interface SystemThemeQuery {
  readonly matches: boolean;
  addEventListener(type: "change", listener: () => void): void;
  removeEventListener(type: "change", listener: () => void): void;
}

/** The part of <html> the controller writes to. */
export interface ThemeRoot {
  dataset: Record<string, string | undefined>;
  style: { colorScheme: string };
}

/**
 * Sets the native window theme (title bar, and WebView2's
 * prefers-color-scheme). `null` means "follow Windows".
 */
export type NativeThemeSetter = (theme: ResolvedTheme | null) => void | Promise<void>;

export interface ThemeControllerOptions {
  root: ThemeRoot;
  /** `matchMedia(SYSTEM_DARK_QUERY)`, or null where unavailable (treated as light). */
  system: SystemThemeQuery | null;
  mode: ThemeMode;
  native?: NativeThemeSetter;
  onResolvedChange?: (theme: ResolvedTheme) => void;
}

export class ThemeController {
  private _mode: ThemeMode;
  private _resolved: ResolvedTheme;
  private readonly onSystemChange = (): void => {
    if (this._mode === "auto") this.apply();
  };

  constructor(private readonly opts: ThemeControllerOptions) {
    this._mode = parseThemeMode(opts.mode);
    this._resolved = this.compute();
    opts.system?.addEventListener("change", this.onSystemChange);
    this.writeRoot();
    this.syncNative();
  }

  get mode(): ThemeMode { return this._mode; }
  get resolved(): ResolvedTheme { return this._resolved; }

  setMode(mode: ThemeMode): void {
    const next = parseThemeMode(mode);
    if (next === this._mode) return;
    this._mode = next;
    this.syncNative();
    this.apply();
  }

  dispose(): void {
    this.opts.system?.removeEventListener("change", this.onSystemChange);
  }

  private compute(): ResolvedTheme {
    return resolveTheme(this._mode, this.opts.system?.matches ?? false);
  }

  private apply(): void {
    const before = this._resolved;
    this._resolved = this.compute();
    this.writeRoot();
    if (this._resolved !== before) this.opts.onResolvedChange?.(this._resolved);
  }

  private writeRoot(): void {
    const { root } = this.opts;
    root.dataset["theme"] = this._resolved;
    root.dataset["themeMode"] = this._mode;
    root.style.colorScheme = this._resolved;
  }

  private syncNative(): void {
    const { native } = this.opts;
    if (!native) return;
    try {
      const r = native(this._mode === "auto" ? null : this._mode);
      if (r && typeof (r as Promise<void>).catch === "function") {
        (r as Promise<void>).catch(() => { /* browser preview: no native window */ });
      }
    } catch {
      // browser preview: no native window
    }
  }
}
