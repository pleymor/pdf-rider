// Custom title bar (direction C): brand, menus, "file name · folder" and the
// caption buttons. The window has no native decorations (tauri.conf.json), so
// this bar drags the window (data-tauri-drag-region on its empty parts, which
// also maximizes on double-click) and draws minimize, maximize/restore and
// close. Close goes through `close()`, never `destroy()`, so the
// unsaved-changes guard registered in main.ts still runs.

import type { Translations } from "./i18n";
import { ICON_C_MAXIMIZE, ICON_C_RESTORE, ICON_C_MINIMIZE, ICON_C_CAPTION_CLOSE } from "./icons";

/** The part of Tauri's Window the title bar drives (a fake in tests). */
export interface WindowControls {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
  onResized(cb: () => void): Promise<() => void>;
  setTitle(title: string): Promise<void>;
}

const APP_NAME = "PDF Rider";

/** "C:\a\Documents\x.pdf" → ["x.pdf", "Documents"]. */
export function splitPath(path: string): [name: string, folder: string] {
  const parts = path.split(/[\\/]/).filter(Boolean);
  const name = parts.pop() ?? path;
  return [name, parts.pop() ?? ""];
}

export class TitleBar {
  private readonly maxBtn: HTMLButtonElement;
  private readonly docEl: HTMLElement;
  private maximized = false;
  private labels = { minimize: "Minimize", maximize: "Maximize", restore: "Restore", close: "Close", snap: "Win+Z: snap layouts" };

  constructor(private readonly win: WindowControls) {
    const btn = (id: string) => document.getElementById(id) as HTMLButtonElement;
    this.maxBtn = btn("caption-max");
    this.docEl = document.getElementById("docname")!;

    btn("caption-min").innerHTML = ICON_C_MINIMIZE;
    btn("caption-close").innerHTML = ICON_C_CAPTION_CLOSE;
    btn("caption-min").addEventListener("click", () => void this.call(() => this.win.minimize()));
    this.maxBtn.addEventListener("click", () => void this.call(() => this.win.toggleMaximize()));
    btn("caption-close").addEventListener("click", () => void this.call(() => this.win.close()));

    this.renderCaption();
    void this.call(async () => {
      await this.win.onResized(() => void this.refreshMaximized());
      await this.refreshMaximized();
    });
  }

  applyTranslations(t: Partial<Translations>): void {
    this.labels = {
      minimize: t.captionMinimize ?? this.labels.minimize,
      maximize: t.captionMaximize ?? this.labels.maximize,
      restore: t.captionRestore ?? this.labels.restore,
      close: t.captionClose ?? this.labels.close,
      snap: t.captionSnapHint ?? this.labels.snap,
    };
    this.renderCaption();
  }

  /** Shows the open document (null on the welcome screen) and names the window after it. */
  setDocument(path: string | null): void {
    this.docEl.replaceChildren();
    if (!path) {
      void this.call(() => this.win.setTitle(APP_NAME));
      return;
    }
    const [name, folder] = splitPath(path);
    const b = document.createElement("b");
    b.textContent = name;
    this.docEl.append(b);
    if (folder) this.docEl.append(` · ${folder}`);
    this.docEl.title = path;
    // Shown in the taskbar and Alt+Tab.
    void this.call(() => this.win.setTitle(`${name} - ${APP_NAME}`));
  }

  private async refreshMaximized(): Promise<void> {
    const m = await this.win.isMaximized();
    if (m === this.maximized) return;
    this.maximized = m;
    this.renderCaption();
  }

  private renderCaption(): void {
    const set = (id: string, label: string) => {
      const b = document.getElementById(id)!;
      b.setAttribute("aria-label", label);
      b.title = label;
    };
    set("caption-min", this.labels.minimize);
    set("caption-close", this.labels.close);
    set("caption-max", this.maximized ? this.labels.restore : this.labels.maximize);
    // Windows 11 snap layouts can't open from a maximize button drawn in the
    // web page (the WebView takes the hover); point to the keyboard shortcut.
    this.maxBtn.title = `${this.maxBtn.title} (${this.labels.snap})`;
    this.maxBtn.dataset["state"] = this.maximized ? "maximized" : "normal";
    this.maxBtn.innerHTML = this.maximized ? ICON_C_RESTORE : ICON_C_MAXIMIZE;
  }

  /** Window calls fail in the browser preview (no Tauri): ignore them there. */
  private async call(fn: () => Promise<unknown>): Promise<void> {
    try { await fn(); } catch { /* not running in Tauri */ }
  }
}
