import type { Translations } from "./i18n";
import { listPrinters, printerPaper } from "./tauri-bridge";
import { isPdfPrinter, sheetLayout, type PrinterPaper } from "./print-preview";
import { errorText } from "./print-errors";
import { fill } from "./i18n";
import { Sheet } from "./sheet";

export interface PrintSettings {
  printerName: string;
  pageRange: number[];
  copies: number;
  fitMode: "fit" | "actual";
}

type PrintHandler = (settings: PrintSettings) => void;

/** Where the preview gets the document's pages from (the viewer). */
export interface PreviewPageSource {
  /** Page size in points, as printed (rotation applied). */
  size(page: number): Promise<{ w: number; h: number }>;
  /** The page rendered `widthPx` pixels wide. */
  render(page: number, widthPx: number): Promise<HTMLCanvasElement | null>;
}

export class PrintModal {
  private backdrop: HTMLElement;
  private sheet: Sheet;
  private t: Translations | null = null;
  private printerSelect: HTMLSelectElement;
  private rangeCustomInput: HTMLInputElement;
  private copiesInput: HTMLInputElement;
  private printBtn: HTMLButtonElement;
  private noPrintersMsg: HTMLElement;

  private _i18nText  = new Map<HTMLElement, keyof Translations>();
  private _i18nTitle = new Map<HTMLElement, keyof Translations>();
  private confirmHandlers: PrintHandler[] = [];

  private savedNoPrintersText: string | null = null;

  // Preview
  private previewCanvas: HTMLCanvasElement;
  private sheetLabel: HTMLElement;
  private prevBtn: HTMLButtonElement;
  private nextBtn: HTMLButtonElement;
  private pageSource: PreviewPageSource | null = null;
  private paper: PrinterPaper | null = null;
  private paperFor = "";
  private sheetIndex = 0;
  /** Bumped on every redraw request: a slower, older render does not overwrite a newer one. */
  private previewToken = 0;
  private _pageCount = 1;
  private _currentPage = 1;

  constructor() {
    this.backdrop      = document.getElementById("print-modal")!;
    this.sheet         = new Sheet(this.backdrop);
    this.printerSelect = document.getElementById("print-printer-select") as HTMLSelectElement;
    this.rangeCustomInput = document.getElementById("print-range-input") as HTMLInputElement;
    this.copiesInput   = document.getElementById("print-copies") as HTMLInputElement;
    this.printBtn      = document.getElementById("print-confirm-btn") as HTMLButtonElement;
    this.noPrintersMsg = document.getElementById("print-no-printers")!;
    this.previewCanvas = document.getElementById("print-preview-canvas") as HTMLCanvasElement;
    this.sheetLabel    = document.getElementById("print-sheet-label")!;
    this.prevBtn       = document.getElementById("print-prev-sheet") as HTMLButtonElement;
    this.nextBtn       = document.getElementById("print-next-sheet") as HTMLButtonElement;
    this.bind();
  }

  applyTranslations(t: Translations): void {
    this._i18nText.forEach((key, el)  => { el.textContent = t[key] ?? null; });
    this._i18nTitle.forEach((key, el) => { el.title = t[key] ?? ""; });
    this.t = t;
    this.refreshRangeLabels();
  }

  /** "All 6" and "Current (2)": the segments say which pages they mean. */
  private refreshRangeLabels(): void {
    const t = this.t;
    const all = document.getElementById("print-all-label");
    const cur = document.getElementById("print-current-label");
    if (all) all.textContent = fill(t?.printAllN ?? "All {n}", { n: this._pageCount });
    if (cur) cur.textContent = fill(t?.printCurrentN ?? "Current ({n})", { n: this._currentPage });
  }

  isOpen(): boolean { return this.sheet.isOpen(); }

  /** The document the preview shows (set once by the app). */
  setPageSource(source: PreviewPageSource): void {
    this.pageSource = source;
  }

  onConfirm(cb: PrintHandler): void {
    this.confirmHandlers.push(cb);
  }

  /** Each sheet takes its page's orientation automatically (see print_pages). */
  async open(pageCount: number, currentPage: number): Promise<void> {
    this._pageCount = pageCount;
    this._currentPage = currentPage;
    this.refreshRangeLabels();

    // Reset state
    this.copiesInput.value = "1";
    (this.backdrop.querySelector("input[name='print-range'][value='all']") as HTMLInputElement).checked = true;
    this.rangeCustomInput.value = "";
    this.rangeCustomInput.disabled = true;
    (this.backdrop.querySelector("input[name='print-scale'][value='fit']") as HTMLInputElement).checked = true;

    // Populate printers
    try {
      const { printers, defaultPrinter } = await listPrinters();
      this.printerSelect.innerHTML = "";
      if (printers.length === 0) {
        this.noPrintersMsg.classList.remove("hidden");
        (this.printerSelect.parentElement as HTMLElement).style.display = "none";
        this.printBtn.disabled = true;
      } else {
        this.noPrintersMsg.classList.add("hidden");
        (this.printerSelect.parentElement as HTMLElement).style.display = "";
        this.printBtn.disabled = false;
        for (const name of printers) {
          const opt = document.createElement("option");
          opt.value = name;
          opt.textContent = name;
          if (name === defaultPrinter) opt.selected = true;
          this.printerSelect.appendChild(opt);
        }
      }
    } catch (err) {
      // Listing failed (or not running in Tauri): say why instead of "no printers"
      const why = errorText(err);
      if (why) {
        this.savedNoPrintersText ??= this.noPrintersMsg.textContent;
        this.noPrintersMsg.textContent = why;
      }
      this.noPrintersMsg.classList.remove("hidden");
      (this.printerSelect.parentElement as HTMLElement).style.display = "none";
      this.printBtn.disabled = true;
    }

    this.sheet.open(this.printBtn.disabled ? null : this.printerSelect);
    // Start on the sheet of the current page when it is in the range.
    this.sheetIndex = Math.max(0, this.parsePageRange().indexOf(currentPage));
    void this.refreshPreview();
  }

  // ── Preview ─────────────────────────────────────────────────────────────

  private fitMode(): "fit" | "actual" {
    return (this.backdrop.querySelector("input[name='print-scale']:checked") as HTMLInputElement).value as "fit" | "actual";
  }

  /** Redraw the preview from the current settings (printer, pages, scale, sheet). */
  private async refreshPreview(): Promise<void> {
    const token = ++this.previewToken;
    const pages = this.parsePageRange();
    this.sheetIndex = Math.min(Math.max(this.sheetIndex, 0), pages.length - 1);
    const n = pages[this.sheetIndex];
    this.prevBtn.disabled = this.sheetIndex <= 0;
    this.nextBtn.disabled = this.sheetIndex >= pages.length - 1;
    this.sheetLabel.textContent = fill(this.t?.printSheetOf ?? "Sheet {n} of {total}", { n: this.sheetIndex + 1, total: pages.length });

    const printer = this.printerSelect.value;
    if (printer !== this.paperFor) {
      this.paperFor = printer;
      try { this.paper = await printerPaper(printer || undefined); } catch { this.paper = null; }
      if (token !== this.previewToken) return;
    }
    if (!this.pageSource || !this.isOpen()) return;

    const size = await this.pageSource.size(n);
    if (token !== this.previewToken) return;
    const layout = sheetLayout(size, this.paper, this.fitMode(), isPdfPrinter(printer));

    // Canvas at the box's size × devicePixelRatio; the sheet scaled into it.
    const cssW = this.previewCanvas.clientWidth || 380, cssH = this.previewCanvas.clientHeight || 240;
    const dpr = window.devicePixelRatio || 1;
    const k = Math.min((cssW - 8) / layout.sheet.w, (cssH - 8) / layout.sheet.h); // CSS px per mm
    const pageImg = await this.pageSource.render(n, Math.max(1, Math.round(layout.page.w * k * dpr)));
    if (token !== this.previewToken) return;

    const c = this.previewCanvas;
    c.width = Math.round(cssW * dpr);
    c.height = Math.round(cssH * dpr);
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, cssW, cssH);
    const ox = (cssW - layout.sheet.w * k) / 2, oy = (cssH - layout.sheet.h * k) / 2;
    const r = (x: number, y: number, w: number, h: number) => [ox + x * k, oy + y * k, w * k, h * k] as const;
    // The sheet of paper
    g.save();
    g.shadowColor = "rgba(0, 0, 0, .25)";
    g.shadowBlur = 6;
    g.shadowOffsetY = 1;
    g.fillStyle = "#fff";
    g.fillRect(...r(0, 0, layout.sheet.w, layout.sheet.h));
    g.restore();
    // The page, cropped to what the printer can print
    g.save();
    if (layout.clip) {
      g.beginPath();
      g.rect(...r(layout.clip.x, layout.clip.y, layout.clip.w, layout.clip.h));
      g.clip();
    }
    if (pageImg) g.drawImage(pageImg, ...r(layout.page.x, layout.page.y, layout.page.w, layout.page.h));
    g.restore();
    // The printable area's edge, when the printer has margins
    if (layout.clip && (layout.clip.x > 0.5 || layout.clip.y > 0.5)) {
      g.save();
      g.setLineDash([3, 3]);
      g.strokeStyle = "rgba(120, 110, 130, .6)";
      g.lineWidth = 1;
      g.strokeRect(...r(layout.clip.x, layout.clip.y, layout.clip.w, layout.clip.h));
      g.restore();
    }
  }

  close(): void {
    this.sheet.close();
    // Put back the translated "no printers" text replaced by an error message
    if (this.savedNoPrintersText !== null) {
      this.noPrintersMsg.textContent = this.savedNoPrintersText;
      this.savedNoPrintersText = null;
    }
  }

  private parsePageRange(): number[] {
    const rangeType = (this.backdrop.querySelector("input[name='print-range']:checked") as HTMLInputElement).value;
    if (rangeType === "all") {
      return Array.from({ length: this._pageCount }, (_, i) => i + 1);
    }
    if (rangeType === "current") {
      return [this._currentPage];
    }
    // Custom range
    const input = this.rangeCustomInput.value.trim();
    if (!input) return Array.from({ length: this._pageCount }, (_, i) => i + 1);

    const pages = new Set<number>();
    for (const token of input.split(",")) {
      const trimmed = token.trim();
      const rangeMatch = trimmed.match(/^(\d+)\s*-\s*(\d+)$/);
      if (rangeMatch) {
        const start = Math.max(1, parseInt(rangeMatch[1], 10));
        const end = Math.min(this._pageCount, parseInt(rangeMatch[2], 10));
        for (let i = start; i <= end; i++) pages.add(i);
      } else if (/^\d+$/.test(trimmed)) {
        const n = parseInt(trimmed, 10);
        if (n >= 1 && n <= this._pageCount) pages.add(n);
      }
    }
    return pages.size > 0
      ? Array.from(pages).sort((a, b) => a - b)
      : Array.from({ length: this._pageCount }, (_, i) => i + 1);
  }

  private bind(): void {
    // Close button
    document.getElementById("print-close-btn")!
      .addEventListener("click", () => this.close());

    // Cancel button
    document.getElementById("print-cancel-btn")!
      .addEventListener("click", () => this.close());


    // Enable/disable custom range input based on radio selection
    const rangeRadios = this.backdrop.querySelectorAll<HTMLInputElement>("input[name='print-range']");
    rangeRadios.forEach(radio => {
      radio.addEventListener("change", () => {
        this.rangeCustomInput.disabled = radio.value !== "custom" || !radio.checked;
        if (radio.value === "custom" && radio.checked) {
          this.rangeCustomInput.focus();
        }
        this.sheetIndex = 0;
        void this.refreshPreview();
      });
    });

    // The preview follows every setting that changes what comes out
    this.rangeCustomInput.addEventListener("input", () => { this.sheetIndex = 0; void this.refreshPreview(); });
    this.printerSelect.addEventListener("change", () => void this.refreshPreview());
    this.backdrop.querySelectorAll<HTMLInputElement>("input[name='print-scale']")
      .forEach(r => r.addEventListener("change", () => void this.refreshPreview()));
    this.prevBtn.addEventListener("click", () => { this.sheetIndex--; void this.refreshPreview(); });
    this.nextBtn.addEventListener("click", () => { this.sheetIndex++; void this.refreshPreview(); });

    // Print button
    this.printBtn.addEventListener("click", () => {
      const fitMode = (this.backdrop.querySelector("input[name='print-scale']:checked") as HTMLInputElement).value as "fit" | "actual";
      const settings: PrintSettings = {
        printerName: this.printerSelect.value,
        pageRange: this.parsePageRange(),
        copies: Math.max(1, parseInt(this.copiesInput.value, 10) || 1),
        fitMode,
      };
      this.close();
      this.confirmHandlers.forEach(h => h(settings));
    });

    // Register i18n targets
    const reg = (id: string, text?: keyof Translations, title?: keyof Translations) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (text)  this._i18nText.set(el, text);
      if (title) this._i18nTitle.set(el, title);
    };
    reg("print-title-span",    "printTitle");
    reg("print-close-btn",     undefined, "printCancel");
    reg("print-printer-label", "printPrinter");
    reg("print-no-printers",   "printNoPrinters");
    reg("print-copies-label",  "printCopies");
    reg("print-scale-label",   "printScale");

  }
}
