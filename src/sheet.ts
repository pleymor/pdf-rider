// Side sheet (direction C): tools open beside the document instead of in a
// modal over it. One component for Sign, Merge, Split, Compress, Print and
// Slideshow. It is a dialog: focus moves in when it opens, Tab and Shift+Tab
// stay inside, Esc closes it, and focus returns to the control that opened
// it. Only one sheet is open at a time. Opening and closing dispatch a
// `sheet-change` event ({ id, open }) on document, which the rail follows.

const FOCUSABLE = "button, [href], input, select, textarea, canvas[tabindex], [tabindex]:not([tabindex='-1'])";

export class Sheet {
  private static current: Sheet | null = null;
  private opener: HTMLElement | null = null;
  private closeHandlers: (() => void)[] = [];

  private readonly canClose: () => boolean;

  /** `canClose`: false while the sheet must stay (e.g. Merge is writing its file). */
  constructor(readonly el: HTMLElement, opts: { canClose?: () => boolean } = {}) {
    this.canClose = opts.canClose ?? (() => true);
    el.addEventListener("keydown", e => this.onKey(e));
  }

  isOpen(): boolean { return !this.el.classList.contains("hidden"); }

  /** Closes whichever sheet is open (unless it can't close yet); `restoreFocus` returns focus to its opener. */
  static closeCurrent(restoreFocus = false): void {
    const s = Sheet.current;
    if (s && s.canClose()) s.close(restoreFocus);
  }

  static isAnyOpen(): boolean { return Sheet.current?.isOpen() ?? false; }

  onClose(cb: () => void): void { this.closeHandlers.push(cb); }

  /** Opens the sheet (closing any other) and focuses `focus`, else the first control. */
  open(focus?: HTMLElement | null): void {
    if (Sheet.current && Sheet.current !== this) {
      const prev = Sheet.current;
      if (prev.isOpen() && !prev.canClose()) {
        // The open sheet must stay (busy): keep it in front instead.
        prev.el.focus?.();
        return;
      }
      // The new sheet inherits the original opener, so focus goes back there.
      this.opener = prev.opener;
      prev.close(false);
    } else if (!this.isOpen()) {
      this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    Sheet.current = this;
    const wasOpen = this.isOpen();
    this.el.classList.remove("hidden");
    (focus ?? this.focusables()[0])?.focus();
    if (!wasOpen) this.announce(true);
  }

  close(restoreFocus = true): void {
    if (!this.isOpen()) return;
    this.el.classList.add("hidden");
    if (Sheet.current === this) Sheet.current = null;
    this.announce(false);
    this.closeHandlers.forEach(h => h());
    if (restoreFocus && this.opener?.isConnected) this.opener.focus();
    this.opener = null;
  }

  private announce(open: boolean): void {
    document.dispatchEvent(new CustomEvent("sheet-change", { detail: { id: this.el.id, open } }));
  }

  private focusables(): HTMLElement[] {
    return Array.from(this.el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el =>
      !(el as HTMLButtonElement).disabled && !el.closest(".hidden, [hidden]") && el.tabIndex !== -1);
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      this.close();
      return;
    }
    if (e.key !== "Tab") return;
    const items = this.focusables();
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !this.el.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !this.el.contains(active))) {
      e.preventDefault();
      first.focus();
    }
  }
}
