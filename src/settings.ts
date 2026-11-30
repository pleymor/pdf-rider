import {
  checkPdfAssociation,
  registerPdfHandler,
  unregisterPdfHandler,
  registerPrintVerb,
  openDefaultAppsSettings,
} from "./tauri-bridge";
import { getTranslations, type Translations } from "./i18n";
import { DEFAULT_THEME_MODE, THEME_MODES, parseThemeMode, type ThemeMode } from "./theme";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface AppSettings {
  language: string; // BCP-47 code, e.g. "fr"
  theme: ThemeMode; // "auto" follows Windows
}

// ── Persistence ───────────────────────────────────────────────────────────────

/** Also read by public/theme-boot.js before the app starts. */
export const SETTINGS_STORAGE_KEY = "pdf-rider-settings";
const DEFAULTS: AppSettings = { language: "fr", theme: DEFAULT_THEME_MODE };

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const s = { ...DEFAULTS, ...(JSON.parse(raw) as Partial<AppSettings>) };
      return { ...s, theme: parseThemeMode(s.theme) };
    }
  } catch {
    // ignore parse errors
  }
  return { ...DEFAULTS };
}

export function saveSettings(s: AppSettings): void {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(s));
}

// ── Language list (20 most spoken) ────────────────────────────────────────────

export const LANGUAGES: { code: string; native: string; label: string }[] = [
  { code: "en", native: "English",          label: "Anglais"           },
  { code: "zh", native: "中文",              label: "Chinois mandarin"  },
  { code: "hi", native: "हिन्दी",             label: "Hindi"             },
  { code: "es", native: "Español",          label: "Espagnol"          },
  { code: "fr", native: "Français",         label: "Français"          },
  { code: "ar", native: "العربية",           label: "Arabe"             },
  { code: "bn", native: "বাংলা",              label: "Bengali"           },
  { code: "ru", native: "Русский",           label: "Russe"             },
  { code: "pt", native: "Português",        label: "Portugais"         },
  { code: "ur", native: "اردو",              label: "Ourdou"            },
  { code: "id", native: "Bahasa Indonesia", label: "Indonésien"        },
  { code: "de", native: "Deutsch",          label: "Allemand"          },
  { code: "ja", native: "日本語",             label: "Japonais"          },
  { code: "sw", native: "Kiswahili",        label: "Swahili"           },
  { code: "mr", native: "मराठी",              label: "Marathi"           },
  { code: "te", native: "తెలుగు",             label: "Télougou"          },
  { code: "tr", native: "Türkçe",           label: "Turc"              },
  { code: "ta", native: "தமிழ்",              label: "Tamoul"            },
  { code: "vi", native: "Tiếng Việt",       label: "Vietnamien"        },
  { code: "ko", native: "한국어",             label: "Coréen"            },
];

/** Translation keys of the theme options (filled by applyTranslationsToDOM). */
const THEME_LABEL_KEYS = {
  auto: "settingsThemeAuto",
  light: "settingsThemeLight",
  dark: "settingsThemeDark",
} as const satisfies Record<ThemeMode, keyof Translations>;

// ── Modal ─────────────────────────────────────────────────────────────────────

export class SettingsModal {
  private backdrop: HTMLElement;
  private settings: AppSettings;
  private changeHandlers: Array<(s: AppSettings) => void> = [];

  constructor() {
    this.settings = loadSettings();
    this.backdrop = document.getElementById("settings-modal")!;
    this.populateLangSelect();
    this.populateThemeSelect();
    this.bind();
  }

  getSettings(): AppSettings {
    return { ...this.settings };
  }

  onChange(cb: (s: AppSettings) => void): void {
    this.changeHandlers.push(cb);
  }

  open(): void {
    this.backdrop.classList.remove("hidden");
    void this.refreshDefaultBtn();
  }
  close(): void { this.backdrop.classList.add("hidden"); }

  private set<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void {
    this.settings[key] = value;
    saveSettings(this.settings);
    this.changeHandlers.forEach(h => h({ ...this.settings }));
  }

  private populateLangSelect(): void {
    const sel = document.getElementById("settings-lang") as HTMLSelectElement;
    for (const lang of LANGUAGES) {
      const opt = document.createElement("option");
      opt.value = lang.code;
      opt.textContent = `${lang.native} — ${lang.label}`;
      sel.appendChild(opt);
    }
  }

  private populateThemeSelect(): void {
    const sel = document.getElementById("settings-theme") as HTMLSelectElement;
    for (const mode of THEME_MODES) {
      const opt = document.createElement("option");
      opt.value = mode;
      opt.dataset["i18n"] = THEME_LABEL_KEYS[mode];
      sel.appendChild(opt);
    }
  }

  private async refreshDefaultBtn(): Promise<void> {
    const btn = document.getElementById("settings-default-btn") as HTMLButtonElement;
    if (!btn) return;
    try {
      const isSet = await checkPdfAssociation();
      const t = this.getSettings();
      const lang = t.language;
      // Use translated strings if available, else fall back to English
      const translations = getTranslations(lang);
      if (isSet) {
        btn.textContent = translations.settingsRemoveDefault ?? "Remove as default";
        btn.dataset["state"] = "remove";
      } else {
        btn.textContent = translations.settingsSetDefault ?? "Set as default PDF viewer";
        btn.dataset["state"] = "set";
      }
    } catch {
      // Not running in Tauri (browser preview)
      btn.style.display = "none";
    }
  }

  private bind(): void {
    document.getElementById("settings-close-btn")!
      .addEventListener("click", () => this.close());

    // Close on backdrop click
    this.backdrop.addEventListener("click", (e) => {
      if (e.target === this.backdrop) this.close();
    });

    // Language selector
    const langSelect = document.getElementById("settings-lang") as HTMLSelectElement;
    langSelect.value = this.settings.language;
    langSelect.addEventListener("change", () => {
      this.set("language", langSelect.value);
    });

    // Theme selector
    const themeSelect = document.getElementById("settings-theme") as HTMLSelectElement;
    themeSelect.value = this.settings.theme;
    themeSelect.addEventListener("change", () => {
      this.set("theme", parseThemeMode(themeSelect.value));
    });

    // Default app button
    const defaultBtn = document.getElementById("settings-default-btn") as HTMLButtonElement;
    defaultBtn?.addEventListener("click", () => void this.handleDefaultBtn());
  }

  private async handleDefaultBtn(): Promise<void> {
    const btn = document.getElementById("settings-default-btn") as HTMLButtonElement;
    btn.disabled = true;
    try {
      if (btn.dataset["state"] === "set") {
        await registerPdfHandler();
        await registerPrintVerb();
        void openDefaultAppsSettings();
      } else {
        await unregisterPdfHandler();
      }
      await this.refreshDefaultBtn();
    } catch {
      // ignore errors silently
    } finally {
      btn.disabled = false;
    }
  }
}
