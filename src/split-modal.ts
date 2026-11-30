import { fill, plural, type Translations } from "./i18n";
import type { SplitRange } from "./tauri-bridge";
import { Sheet } from "./sheet";

export type SplitMode = "each" | "every" | "custom";

export interface SplitRequest {
  mode: SplitMode;
  ranges: SplitRange[];
}

type ConfirmHandler = (req: SplitRequest) => void;

/** Renders page `n` as a small image (data URL) for the preview. */
export type PageThumbnailer = (page: number) => Promise<string>;

/** The file name src-tauri's split_pdf gives a range (before de-duplication). */
export function splitFileName(stem: string, r: SplitRange): string {
  const safe = stem.trim().replace(/\.+$/, "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_") || "document";
  return r.start === r.end ? `${safe}-page-${r.start}.pdf` : `${safe}-pages-${r.start}-${r.end}.pdf`;
}

/** At most this many files are listed in the preview (each with up to 3 thumbnails). */
const PREVIEW_MAX = 20;

export class SplitModal {
  private backdrop: HTMLElement;
  private sheet: Sheet;
  private stem = "document";
  private thumb: PageThumbnailer | null = null;
  private thumbCache = new Map<number, Promise<string>>();
  private modeRadios: HTMLInputElement[];
  private everyInput: HTMLInputElement;
  private customInput: HTMLInputElement;
  private summaryEl: HTMLElement;
  private applyBtn: HTMLButtonElement;
  private cancelBtn: HTMLButtonElement;
  private closeBtn: HTMLButtonElement;
  private titleEl: HTMLElement;
  private confirmHandlers: ConfirmHandler[] = [];
  private pageCount = 0;
  private _t: Translations | null = null;
  private _i18nText = new Map<HTMLElement, keyof Translations>();
  private _i18nTitle = new Map<HTMLElement, keyof Translations>();

  constructor() {
    this.backdrop = document.getElementById("split-modal")!;
    this.sheet = new Sheet(this.backdrop);
    this.modeRadios = Array.from(
      this.backdrop.querySelectorAll<HTMLInputElement>("input[name='split-mode']"),
    );
    this.everyInput = document.getElementById("split-every-n") as HTMLInputElement;
    this.customInput = document.getElementById("split-custom-input") as HTMLInputElement;
    this.summaryEl = document.getElementById("split-summary")!;
    this.applyBtn = document.getElementById("split-apply-btn") as HTMLButtonElement;
    this.cancelBtn = document.getElementById("split-cancel-btn") as HTMLButtonElement;
    this.closeBtn = document.getElementById("split-close-btn") as HTMLButtonElement;
    this.titleEl = document.getElementById("split-title-span")!;
    this.bind();
  }

  onConfirm(cb: ConfirmHandler): void {
    this.confirmHandlers.push(cb);
  }

  applyTranslations(t: Translations): void {
    this._t = t;
    this._i18nText.forEach((key, el) => {
      const v = t[key];
      if (v !== undefined) el.textContent = v;
    });
    this._i18nTitle.forEach((key, el) => {
      const v = t[key];
      if (v !== undefined) el.title = v;
    });
    this.refreshSummary();
  }

  /** `stem` names the preview files; `thumb` draws their pages. */
  open(pageCount: number, stem = "document", thumb: PageThumbnailer | null = null): void {
    this.pageCount = pageCount;
    this.stem = stem;
    this.thumb = thumb;
    this.thumbCache.clear();
    this.everyInput.max = String(Math.max(1, pageCount));
    // Default "every" value: 1 page per file
    if (Number(this.everyInput.value) < 1) this.everyInput.value = "1";
    this.refreshEnabledInputs();
    this.refreshSummary();
    this.sheet.open(this.modeRadios.find(r => r.checked));
  }

  close(): void {
    this.sheet.close();
  }

  isOpen(): boolean { return this.sheet.isOpen(); }

  private bind(): void {
    this._i18nText.set(this.titleEl, "splitTitle");
    this._i18nTitle.set(this.closeBtn, "splitClose");

    this.closeBtn.addEventListener("click", () => this.close());
    this.cancelBtn.addEventListener("click", () => this.close());

    for (const r of this.modeRadios) {
      r.addEventListener("change", () => {
        this.refreshEnabledInputs();
        this.refreshSummary();
      });
    }
    this.everyInput.addEventListener("input", () => this.refreshSummary());
    this.customInput.addEventListener("input", () => this.refreshSummary());

    this.applyBtn.addEventListener("click", () => this.handleApply());
  }

  private refreshEnabledInputs(): void {
    const mode = this.selectedMode();
    this.everyInput.disabled = mode !== "every";
    this.customInput.disabled = mode !== "custom";
  }

  private selectedMode(): SplitMode {
    const checked = this.modeRadios.find((r) => r.checked);
    return (checked?.value as SplitMode) ?? "every";
  }

  private computeRanges(): { ranges: SplitRange[]; error: string | null } {
    if (this.pageCount === 0) {
      return { ranges: [], error: "no-pages" };
    }
    const mode = this.selectedMode();
    if (mode === "each") {
      const ranges: SplitRange[] = [];
      for (let p = 1; p <= this.pageCount; p++) ranges.push({ start: p, end: p });
      return { ranges, error: null };
    }
    if (mode === "every") {
      const n = parseInt(this.everyInput.value, 10);
      if (!Number.isFinite(n) || n < 1) return { ranges: [], error: "invalid-n" };
      const ranges: SplitRange[] = [];
      for (let start = 1; start <= this.pageCount; start += n) {
        const end = Math.min(start + n - 1, this.pageCount);
        ranges.push({ start, end });
      }
      return { ranges, error: null };
    }
    // custom
    const parsed = parseRanges(this.customInput.value, this.pageCount);
    if (parsed === null) return { ranges: [], error: "invalid-custom" };
    if (parsed.length === 0) return { ranges: [], error: "empty-custom" };
    return { ranges: parsed, error: null };
  }

  private refreshSummary(): void {
    const { ranges, error } = this.computeRanges();
    const t = this._t;
    if (t) {
      document.getElementById("split-lede")!.textContent = fill(t.splitLede ?? "", { n: this.pageCount });
      const n = parseInt(this.everyInput.value, 10);
      document.getElementById("split-every-n-suffix")!.textContent =
        plural(t, "splitPagesPerFileOne", "splitPagesPerFileOther", Number.isFinite(n) ? n : 2);
    }
    this.renderPreview(error ? [] : ranges);
    if (error) {
      const msg =
        error === "invalid-n"
          ? t?.splitInvalidN ?? "Enter a positive number of pages."
          : error === "invalid-custom"
            ? t?.splitInvalidCustom ?? "Invalid ranges. Use e.g. \"1-3, 5, 7-9\"."
            : error === "empty-custom"
              ? t?.splitEnterRanges ?? "Enter at least one page range."
              : t?.splitNoPages ?? "No pages to split.";
      this.summaryEl.textContent = msg;
      this.summaryEl.classList.add("error");
      this.applyBtn.disabled = true;
      return;
    }
    this.summaryEl.textContent = "";
    this.summaryEl.classList.remove("error");
    this.applyBtn.disabled = ranges.length === 0;
  }

  /** "Creates N files", then each file with its name, pages and first pages. */
  private renderPreview(ranges: SplitRange[]): void {
    const heading = document.getElementById("split-creates")!;
    const list = document.getElementById("split-parts")!;
    const t = this._t;
    heading.textContent = ranges.length && t ? plural(t, "splitCreatesOne", "splitCreatesOther", ranges.length) : "";
    list.replaceChildren(...ranges.slice(0, PREVIEW_MAX).map(r => {
      const li = document.createElement("li");
      li.className = "part";
      const mini = document.createElement("span");
      mini.className = "mini";
      mini.setAttribute("aria-hidden", "true");
      for (let p = r.start; p <= Math.min(r.end, r.start + 2); p++) {
        const img = document.createElement("img");
        img.alt = "";
        mini.append(img);
        this.thumbFor(p)?.then(src => { img.src = src; }).catch(() => { /* leave blank */ });
      }
      const text = document.createElement("span");
      text.className = "part-text";
      const name = document.createElement("b");
      name.textContent = splitFileName(this.stem, r);
      const pages = document.createElement("span");
      const range = r.start === r.end ? String(r.start) : `${r.start}\u2013${r.end}`;
      pages.textContent = t
        ? plural(t, "splitPartPagesOne", "splitPartPagesOther", r.end - r.start + 1, { range })
        : range;
      text.append(name, pages);
      li.append(mini, text);
      return li;
    }));
    if (ranges.length > PREVIEW_MAX) {
      const more = document.createElement("li");
      more.className = "part-more";
      more.textContent = "\u2026";
      list.append(more);
    }
  }

  private thumbFor(page: number): Promise<string> | null {
    if (!this.thumb) return null;
    let p = this.thumbCache.get(page);
    if (!p) { p = this.thumb(page); this.thumbCache.set(page, p); }
    return p;
  }

  private handleApply(): void {
    const { ranges } = this.computeRanges();
    if (ranges.length === 0) return;
    const req: SplitRequest = { mode: this.selectedMode(), ranges };
    this.close();
    for (const cb of this.confirmHandlers) cb(req);
  }
}

/**
 * Parses an expression like "1-3, 5, 7-9" into a list of SplitRange.
 * Returns null if the syntax is invalid or any value falls outside [1, total].
 * Empty input returns []. Whitespace is tolerated.
 */
export function parseRanges(input: string, total: number): SplitRange[] | null {
  const trimmed = input.trim();
  if (!trimmed) return [];
  const tokens = trimmed.split(",");
  const out: SplitRange[] = [];
  for (const raw of tokens) {
    const tok = raw.trim();
    if (!tok) return null;
    const dash = tok.indexOf("-");
    let start: number;
    let end: number;
    if (dash === -1) {
      start = end = Number(tok);
    } else {
      start = Number(tok.slice(0, dash).trim());
      end = Number(tok.slice(dash + 1).trim());
    }
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 1 ||
      end < start ||
      end > total
    ) {
      return null;
    }
    out.push({ start, end });
  }
  return out;
}
