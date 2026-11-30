import type { Translations } from "./i18n";
import {
  loadSlideshowPrefs,
  saveSlideshowPrefs,
  normalizePrefs,
  type SlideshowPrefs,
} from "./slideshow-state";

export interface SlideshowRequest extends SlideshowPrefs {
  startPage: number;
}

type ConfirmHandler = (req: SlideshowRequest) => void;

/**
 * The dialog shown before a slideshow: start page, background, manual or
 * timed advance (interval, loop). The choices are remembered for next time.
 */
export class SlideshowModal {
  private backdrop: HTMLElement;
  private form: HTMLFormElement;
  private startRadios: HTMLInputElement[];
  private bgRadios: HTMLInputElement[];
  private modeRadios: HTMLInputElement[];
  private intervalInput: HTMLInputElement;
  private loopInput: HTMLInputElement;
  private loopLabel: HTMLElement;
  private currentLabel: HTMLElement;
  private startBtn: HTMLButtonElement;
  private handlers: ConfirmHandler[] = [];
  private currentPage = 1;
  private t: Translations | null = null;

  constructor() {
    this.backdrop = document.getElementById("slideshow-modal")!;
    this.form = document.getElementById("slideshow-form") as HTMLFormElement;
    const radios = (name: string) =>
      Array.from(this.form.querySelectorAll<HTMLInputElement>(`input[name='${name}']`));
    this.startRadios = radios("slideshow-start");
    this.bgRadios = radios("slideshow-bg");
    this.modeRadios = radios("slideshow-mode");
    this.intervalInput = document.getElementById("slideshow-interval") as HTMLInputElement;
    this.loopInput = document.getElementById("slideshow-loop") as HTMLInputElement;
    this.loopLabel = this.loopInput.closest("label")!;
    this.currentLabel = document.getElementById("slideshow-from-current")!;
    this.startBtn = document.getElementById("slideshow-start-btn") as HTMLButtonElement;
    this.bind();
  }

  onConfirm(cb: ConfirmHandler): void { this.handlers.push(cb); }

  isOpen(): boolean { return !this.backdrop.classList.contains("hidden"); }

  applyTranslations(t: Translations): void {
    this.t = t;
    this.refreshCurrentLabel();
  }

  /** Opens the dialog with the remembered choices and the given start preselected. */
  open(currentPage: number, startFrom: "first" | "current"): void {
    this.currentPage = currentPage;
    const prefs = loadSlideshowPrefs();
    this.check(this.startRadios, startFrom);
    this.check(this.bgRadios, prefs.background);
    this.check(this.modeRadios, prefs.timed ? "timed" : "manual");
    this.intervalInput.value = String(prefs.intervalSec);
    this.loopInput.checked = prefs.loop;
    this.refreshCurrentLabel();
    this.refreshLoop();
    this.backdrop.classList.remove("hidden");
    this.startBtn.focus();
  }

  close(): void { this.backdrop.classList.add("hidden"); }

  private check(radios: HTMLInputElement[], value: string): void {
    for (const r of radios) r.checked = r.value === value;
  }

  private value(radios: HTMLInputElement[]): string | undefined {
    return radios.find(r => r.checked)?.value;
  }

  private refreshCurrentLabel(): void {
    const tmpl = this.t?.slideshowFromCurrent ?? "Current page ({n})";
    this.currentLabel.textContent = tmpl.replace("{n}", String(this.currentPage));
  }

  /** Loop only applies to timed advance. */
  private refreshLoop(): void {
    const timed = this.value(this.modeRadios) === "timed";
    this.loopInput.disabled = !timed;
    this.loopLabel.classList.toggle("disabled", !timed);
  }

  private bind(): void {
    const cancel = () => this.close();
    document.getElementById("slideshow-close-btn")!.addEventListener("click", cancel);
    document.getElementById("slideshow-cancel-btn")!.addEventListener("click", cancel);
    this.backdrop.addEventListener("click", e => { if (e.target === this.backdrop) cancel(); });
    this.backdrop.addEventListener("keydown", e => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
    });

    for (const r of this.modeRadios) r.addEventListener("change", () => this.refreshLoop());
    // Typing an interval means timed advance.
    this.intervalInput.addEventListener("focus", () => {
      this.check(this.modeRadios, "timed");
      this.refreshLoop();
    });

    this.form.addEventListener("submit", e => {
      e.preventDefault();
      const prefs = normalizePrefs({
        background: this.value(this.bgRadios),
        timed: this.value(this.modeRadios) === "timed",
        intervalSec: parseFloat(this.intervalInput.value),
        loop: this.loopInput.checked,
      });
      saveSlideshowPrefs(prefs);
      const startPage = this.value(this.startRadios) === "current" ? this.currentPage : 1;
      this.close();
      this.handlers.forEach(h => h({ ...prefs, startPage }));
    });
  }
}
