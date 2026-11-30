import { AnnotationMode } from "pdfjs-dist";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { CanvasOverlay } from "./canvas-overlay";
import { defaultToolState, type Annotation } from "./models";
import type { Translations } from "./i18n";
import {
  SlideshowController,
  fitPageToScreen,
  keyToAction,
  type SlideshowAction,
  type SlideshowState,
} from "./slideshow-state";
import type { SlideshowRequest } from "./slideshow-modal";
import {
  ICON_CHEVRON_LEFT,
  ICON_CHEVRON_RIGHT,
  ICON_PAUSE,
  ICON_PLAY,
  ICON_CLOSE,
} from "./icons";

export interface SlideshowSource {
  doc: PDFDocumentProxy;
  /** Extra rotation applied by the viewer (View › Rotate), in degrees. */
  rotation: number;
  annotationsFor(page: number): Annotation[];
  /** Form values typed in the viewer (field name → value), not saved yet. */
  formValues: Map<string, string>;
}

const IDLE_MS = 2500;

/**
 * Full-screen slideshow: one page at a time, fitted to the screen, on a
 * black or white background. Keyboard, click/tap and a control bar that
 * shows on mouse move drive a SlideshowController.
 */
export class Slideshow {
  private root: HTMLElement;
  private stage: HTMLElement;
  private pageEl: HTMLElement;
  private canvas: HTMLCanvasElement;
  private annCanvas: HTMLCanvasElement;
  private overlay: CanvasOverlay;
  private counter: HTMLElement;
  private nextIn: HTMLElement;
  private progress: HTMLElement;
  private tick: ReturnType<typeof setInterval> | undefined;
  private buttons: Record<"prev" | "next" | "toggle-pause" | "exit", HTMLButtonElement>;

  private source: SlideshowSource | null = null;
  private ctl: SlideshowController | null = null;
  private renderTask: RenderTask | null = null;
  private renderSeq = 0;
  private wasFullscreen = false;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private resizeTimer: ReturnType<typeof setTimeout> | undefined;
  private exitHandlers: Array<(lastPage: number) => void> = [];
  private t: Translations | null = null;

  constructor() {
    this.root = document.getElementById("slideshow")!;
    this.stage = this.root.querySelector(".slideshow-stage")!;
    this.pageEl = this.root.querySelector(".slideshow-page")!;
    this.canvas = this.root.querySelector(".slideshow-canvas")!;
    this.annCanvas = this.root.querySelector(".slideshow-annotations")!;
    // Draw-only overlay: its container is detached so it never receives
    // pointer events, and the "select" tool keeps its canvas inert.
    this.overlay = new CanvasOverlay(this.annCanvas, document.createElement("div"), defaultToolState());
    this.counter = this.root.querySelector(".slideshow-counter")!;
    this.nextIn = this.root.querySelector(".slideshow-next-in")!;
    this.progress = this.root.querySelector(".slideshow-progress i")!;
    const btn = (a: string) => this.root.querySelector<HTMLButtonElement>(`.slideshow-btn[data-action='${a}']`)!;
    this.buttons = { prev: btn("prev"), next: btn("next"), "toggle-pause": btn("toggle-pause"), exit: btn("exit") };
    this.buttons.prev.innerHTML = ICON_CHEVRON_LEFT;
    this.buttons.next.innerHTML = ICON_CHEVRON_RIGHT;
    this.buttons.exit.innerHTML = ICON_CLOSE;
    this.bind();
  }

  isActive(): boolean { return this.ctl !== null; }

  onExit(cb: (lastPage: number) => void): void { this.exitHandlers.push(cb); }

  applyTranslations(t: Translations): void {
    this.t = t;
    this.buttons.prev.title = t.slideshowPrev ?? "Previous page";
    this.buttons.next.title = t.slideshowNext ?? "Next page";
    this.buttons.exit.title = t.slideshowExit ?? "Leave the slideshow (Esc)";
    for (const b of Object.values(this.buttons)) b.setAttribute("aria-label", b.title);
    if (this.ctl) this.updateBar(this.ctl.state);
  }

  async start(source: SlideshowSource, req: SlideshowRequest): Promise<void> {
    if (this.ctl) return;
    this.source = source;
    this.ctl = new SlideshowController(source.doc.numPages, req.startPage, {
      timed: req.timed,
      intervalSec: req.intervalSec,
      loop: req.loop,
    });
    this.ctl.onChange(s => this.show(s));

    this.root.classList.toggle("bg-white", req.background === "white");
    this.root.classList.remove("hidden", "idle");
    this.root.setAttribute("aria-hidden", "false");
    (document.activeElement as HTMLElement | null)?.blur?.();
    window.addEventListener("keydown", this.onKey, true);
    window.addEventListener("resize", this.onResize);
    this.wakeBar();

    const ctl = this.ctl;
    await this.enterFullscreen();
    if (this.ctl !== ctl) {
      // Left (Esc) while the window was going full screen: stop() may have run first.
      if (!this.ctl) await this.leaveFullscreen();
      return;
    }
    this.show(ctl.state);
    ctl.start();
    this.updateBar(ctl.state);
    // Timed mode: count down to the next page.
    clearInterval(this.tick);
    this.tick = setInterval(() => this.updateCountdown(), 250);
  }

  async stop(): Promise<void> {
    const ctl = this.ctl;
    if (!ctl) return;
    const lastPage = ctl.state.page;
    ctl.stop();
    this.ctl = null;
    this.source = null;
    this.renderSeq++;
    this.renderTask?.cancel();
    this.renderTask = null;
    clearTimeout(this.idleTimer);
    clearTimeout(this.resizeTimer);
    clearInterval(this.tick);
    window.removeEventListener("keydown", this.onKey, true);
    window.removeEventListener("resize", this.onResize);
    this.root.classList.add("hidden");
    this.root.setAttribute("aria-hidden", "true");
    this.overlay.syncToPage(1, 1, 841, []);
    this.canvas.width = 0; // so the next slideshow does not flash this page first
    await this.leaveFullscreen();
    this.exitHandlers.forEach(h => h(lastPage));
  }

  // ── Fullscreen ──────────────────────────────────────────────────────────────

  private async enterFullscreen(): Promise<void> {
    try {
      const win = getCurrentWindow();
      this.wasFullscreen = await win.isFullscreen();
      if (!this.wasFullscreen) await win.setFullscreen(true);
    } catch {
      // Browser preview: the overlay still fills the window.
    }
  }

  private async leaveFullscreen(): Promise<void> {
    try {
      if (!this.wasFullscreen) await getCurrentWindow().setFullscreen(false);
    } catch {
      // ignore
    }
  }

  // ── Rendering ───────────────────────────────────────────────────────────────

  private show(s: SlideshowState): void {
    this.updateBar(s);
    void this.renderPage(s.page);
  }

  private async renderPage(pageNum: number): Promise<void> {
    const src = this.source;
    if (!src) return;
    const seq = ++this.renderSeq;
    this.renderTask?.cancel();
    this.renderTask = null;

    let page: PDFPageProxy;
    try {
      page = await src.doc.getPage(pageNum);
    } catch {
      this.pageFailed(seq, pageNum);
      return;
    }
    if (seq !== this.renderSeq) return;
    await this.applyFormValues(src, page);
    if (seq !== this.renderSeq) return;
    const rotation = (page.rotate + src.rotation) % 360;
    const base = page.getViewport({ scale: 1, rotation });
    const fit = fitPageToScreen(base.width, base.height, this.root.clientWidth, this.root.clientHeight);
    const viewport = page.getViewport({ scale: fit.scale, rotation });
    const dpr = window.devicePixelRatio || 1;

    // Render off-screen, then swap, so the previous page stays until the new one is ready.
    const buf = document.createElement("canvas");
    buf.width = Math.floor(viewport.width * dpr);
    buf.height = Math.floor(viewport.height * dpr);
    const ctx = buf.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, buf.width, buf.height);
    const task = page.render({
      canvasContext: ctx,
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
      // Draw form fields too (the viewer shows them as HTML inputs instead),
      // with the values typed in the viewer.
      annotationMode: AnnotationMode.ENABLE_STORAGE,
    });
    this.renderTask = task;
    try {
      await task.promise;
    } catch {
      // Cancelled by a newer page or by leaving (seq moved on), or a page pdf.js cannot draw.
      this.pageFailed(seq, pageNum);
      return;
    }
    if (seq !== this.renderSeq) return;
    this.renderTask = null;
    const anns = src.annotationsFor(pageNum);
    await preloadSignatures(anns);
    if (seq !== this.renderSeq) return;

    const w = `${viewport.width}px`;
    const h = `${viewport.height}px`;
    this.canvas.width = buf.width;
    this.canvas.height = buf.height;
    this.canvas.style.width = w;
    this.canvas.style.height = h;
    this.canvas.getContext("2d")!.drawImage(buf, 0, 0);
    this.pageEl.style.width = w;
    this.pageEl.style.height = h;

    this.annCanvas.width = buf.width;
    this.annCanvas.height = buf.height;
    this.annCanvas.style.width = w;
    this.annCanvas.style.height = h;
    this.overlay.syncToPage(pageNum, fit.scale, viewport.height / fit.scale, anns, viewport);
    this.ctl?.pageShown(pageNum); // timed mode: the interval on this page starts now
  }

  /**
   * A page that could not be loaded or drawn, while still the current one:
   * the previous image stays, and timed mode moves on instead of waiting forever.
   */
  private pageFailed(seq: number, pageNum: number): void {
    if (seq !== this.renderSeq) return;
    this.renderTask = null;
    this.ctl?.pageShown(pageNum);
  }

  /** Puts the viewer's form values in pdf.js' annotation storage so the render shows them. */
  private async applyFormValues(src: SlideshowSource, page: PDFPageProxy): Promise<void> {
    if (src.formValues.size === 0) return;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const widgets: any[] = await page.getAnnotations({ intent: "display" });
      for (const a of widgets) {
        if (a.subtype !== "Widget" || !a.fieldName || !src.formValues.has(a.fieldName)) continue;
        const v = src.formValues.get(a.fieldName)!;
        // Radio buttons are left as saved: the viewer stores the same "true"
        // for whichever button of a group was clicked, so the choice is unknown.
        if (a.radioButton) continue;
        const value: string | boolean = a.checkBox ? v === "true" : v;
        src.doc.annotationStorage.setValue(a.id, { value });
      }
    } catch {
      // the page renders with the values saved in the file
    }
  }

  // ── Control bar ─────────────────────────────────────────────────────────────

  private updateBar(s: SlideshowState): void {
    const page = document.createElement("b");
    page.textContent = String(s.page);
    const total = document.createElement("small");
    total.textContent = ` / ${s.pageCount}`;
    this.counter.replaceChildren(page, total);
    if (s.ended) this.counter.append(` \u00b7 ${this.t?.slideshowEnded ?? "End of the document"}`);
    this.root.classList.toggle("timed", s.timed);
    this.progress.style.width = `${(s.page / Math.max(1, s.pageCount)) * 100}%`;
    this.updateCountdown();
    this.buttons.prev.disabled = s.isFirst;
    this.buttons.next.disabled = s.isLast;
    const pause = this.buttons["toggle-pause"];
    pause.classList.toggle("hidden", !s.timed);
    pause.disabled = s.ended;
    pause.innerHTML = s.paused ? ICON_PLAY : ICON_PAUSE;
    pause.title = s.paused
      ? (this.t?.slideshowResume ?? "Resume (P)")
      : (this.t?.slideshowPause ?? "Pause (P)");
    pause.setAttribute("aria-label", pause.title);
  }

  /** "Next in 3 s" while the timer runs. */
  private updateCountdown(): void {
    const ms = this.ctl?.remainingMs() ?? null;
    this.nextIn.textContent = ms === null
      ? ""
      : (this.t?.slideshowNextIn ?? "Next in {n} s").replace("{n}", String(Math.ceil(ms / 1000)));
  }

  /** Shows the bar and the cursor, and hides them again after a moment of inactivity. */
  private wakeBar(): void {
    this.root.classList.remove("idle");
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (!this.root.querySelector(".slideshow-bar:hover")) this.root.classList.add("idle");
      else this.wakeBar();
    }, IDLE_MS);
  }

  // ── Input ───────────────────────────────────────────────────────────────────

  private run(action: SlideshowAction): void {
    const ctl = this.ctl;
    if (!ctl) return;
    switch (action) {
      case "next": ctl.next(); break;
      case "prev": ctl.prev(); break;
      case "first": ctl.first(); break;
      case "last": ctl.last(); break;
      case "toggle-pause": ctl.togglePause(); break;
      case "exit": void this.stop(); break;
    }
  }

  /** Capture phase: the viewer's own shortcuts must not see keys while the slideshow is up. */
  private onKey = (e: KeyboardEvent): void => {
    e.stopImmediatePropagation();
    if (e.altKey) return; // Alt+F4, Alt+Tab… belong to the system
    if (e.key === "Tab") { this.wakeBar(); return; } // reach the bar buttons
    // Let Enter / Space activate a bar button reached with Tab.
    if ((e.key === "Enter" || e.key === " ") && (e.target as HTMLElement)?.closest?.(".slideshow-bar")) return;
    e.preventDefault(); // F5 reload, Ctrl+P, scrolling keys…
    if (e.ctrlKey || e.metaKey) return;
    const action = keyToAction(e.key);
    if (action) this.run(action);
  };

  private onResize = (): void => {
    clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => {
      if (this.ctl) void this.renderPage(this.ctl.state.page);
    }, 100);
  };

  private bind(): void {
    // Click or tap on the page area: next page.
    this.stage.addEventListener("click", () => this.run("next"));
    this.root.addEventListener("mousemove", () => this.wakeBar());
    this.root.addEventListener("pointerdown", e => { if (e.pointerType !== "mouse") this.wakeBar(); });
    this.root.addEventListener("contextmenu", e => { e.preventDefault(); e.stopPropagation(); });
    for (const [action, b] of Object.entries(this.buttons)) {
      // Clicking keeps the focus off the button, so Space still means "next page".
      b.addEventListener("mousedown", e => e.preventDefault());
      b.addEventListener("click", e => {
        e.stopPropagation();
        this.run(action as SlideshowAction);
        this.wakeBar();
      });
    }
  }
}

/** Loads signature images first so the overlay draws them right away, not onto a later page. */
function preloadSignatures(anns: Annotation[]): Promise<unknown> {
  return Promise.all(anns.filter(a => a.kind === "signature").map(a => {
    const img = new Image();
    img.src = `data:image/png;base64,${a.imageData}`;
    return img.decode().catch(() => undefined);
  }));
}
