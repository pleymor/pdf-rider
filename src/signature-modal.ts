import { SignatureStore } from "./signature-store";
import { addPoint, drawStrokes, eventPoints, penScaleFor, signatureVector, type SignatureVector, type Stroke } from "./signature-ink";
import { Sheet } from "./sheet";
import { ICON_C_PLUS, ICON_C_CLOSE } from "./icons";
import { RIDER_EN } from "./i18n-rider";
import type { Translations } from "./i18n";

/** base64 PNG (no data: prefix), its pixel size and, for a drawn signature, its vector geometry. */
type SignatureReadyHandler = (imageData: string, width: number, height: number, vector?: SignatureVector) => void;

/** The exported signature PNG has this many pixels per pad CSS px (sharp in print and at high zoom). */
const EXPORT_SCALE = 3;
/** Pad size (px) of the strokes saved by versions before saved signatures existed. */
const LEGACY_PAD = { w: 480, h: 200 };
/** Sign sheet width (CSS px): opens wide for a bigger pad, resizable from its left edge. */
const SHEET_DEFAULT_W = 760;
const SHEET_MIN_W = 460;
const SHEET_STEP = 40;
const SHEET_W_KEY = "pdf-rider-sign-sheet-width";

// ── SignatureModal ────────────────────────────────────────────────────────────

export class SignatureModal {
  private backdrop: HTMLElement;
  private sheet: Sheet;
  private saveCheck: HTMLInputElement;
  private labels = { newSig: RIDER_EN.signNew, del: "Delete" };
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  private isDrawing = false;
  private hasContent = false;

  /** All strokes collected so far, in pad CSS px. */
  private strokes: Stroke[] = [];
  /** Image shown on the pad instead of strokes (a saved signature or an image file). */
  private padImage: HTMLImageElement | null = null;
  /** The selected saved signature's stored PNG, emitted as is. */
  private selectedSavedDataUrl: string | null = null;
  private selectedSavedVector: SignatureVector | undefined;
  /** Pad size in CSS px and the device pixel ratio its canvas is sized for. */
  private padW = 0;
  private padH = 0;
  private dpr = 1;

  private store: SignatureStore;
  private savedSectionEl: HTMLElement;
  private savedListEl: HTMLElement;
  private selectedSavedId: string | null = null;

  private handlers: SignatureReadyHandler[] = [];

  constructor(store: SignatureStore) {
    this.store = store;
    this.backdrop = document.getElementById("signature-modal")!;
    this.sheet = new Sheet(this.backdrop);
    this.saveCheck = document.getElementById("sig-save-check") as HTMLInputElement;
    this.canvas = document.getElementById("signature-canvas") as HTMLCanvasElement;
    this.ctx = this.canvas.getContext("2d")!;
    this.savedSectionEl = document.getElementById("sig-saved-section")!;
    this.savedListEl = document.getElementById("sig-saved-list")!;

    this.migrateOldStrokes();
    this.initDrawing();
    this.initResize();
    // Keep the canvas at the pad's on-screen size × devicePixelRatio (window
    // resized, moved to another screen, zoom), redrawing what is on it.
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => { if (this.isOpen()) this.fitCanvas(); }).observe(this.canvas);
    }
    this.bindButtons();
  }

  /** Migrate old localStorage strokes key into the new store. */
  private migrateOldStrokes(): void {
    const oldStrokes = this.store.consumeOldStrokes();
    if (!oldStrokes || oldStrokes.length === 0) return;

    // Those strokes were captured in a 480 × 200 px pad.
    this.store.add(this.exportStrokes(oldStrokes, LEGACY_PAD.w, LEGACY_PAD.h).toDataURL("image/png"), signatureVector(oldStrokes, LEGACY_PAD.w));
  }

  onSignatureReady(handler: SignatureReadyHandler): void {
    this.handlers.push(handler);
  }

  private emit(imageData: string, width: number, height: number, vector?: SignatureVector): void {
    this.handlers.forEach((h) => h(imageData, width, height, vector));
  }

  open(): void {
    this.strokes = [];
    this.padImage = null;
    this.hasContent = false;
    this.selectedSavedId = null;
    this.selectedSavedDataUrl = null;
    this.selectedSavedVector = undefined;
    this.saveCheck.checked = true;
    this.renderSavedList();
    this.sheet.open(this.canvas);
    this.fitCanvas();
    this.redraw(); // the last signature is not left on the pad
  }

  // ── Canvas size and rendering ───────────────────────────────────────────

  /** Size the canvas backing store to the pad's CSS size × devicePixelRatio and redraw. */
  private fitCanvas(): void {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
    if (w === this.padW && h === this.padH && dpr === this.dpr && this.canvas.width === bw && this.canvas.height === bh) return;
    // The pad keeps its proportions: a signature on it is scaled with it.
    if (this.padW && this.padH && (w !== this.padW || h !== this.padH)) {
      const sx = w / this.padW, sy = h / this.padH;
      this.strokes = this.strokes.map((st) => st.map(([x, y]) => [x * sx, y * sy] as [number, number]));
    }
    this.padW = w; this.padH = h; this.dpr = dpr;
    this.canvas.width = bw;
    this.canvas.height = bh;
    this.redraw();
  }

  /** Redraw the pad from the strokes (or the image) it holds. */
  private redraw(): void {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(this.canvas.width / (this.padW || 1), 0, 0, this.canvas.height / (this.padH || 1), 0, 0);
    if (this.padImage) this.drawFitted(ctx, this.padImage, this.padW, this.padH);
    else drawStrokes(ctx, this.strokes, penScaleFor(this.padW));
  }

  /** Draw `img` centred in a w × h box, never upscaled. */
  private drawFitted(ctx: CanvasRenderingContext2D, img: HTMLImageElement, w: number, h: number): void {
    const s = Math.min(w / img.width, h / img.height, 1);
    ctx.drawImage(img, (w - img.width * s) / 2, (h - img.height * s) / 2, img.width * s, img.height * s);
  }

  /** Render strokes captured in a w × h CSS px pad onto a canvas at EXPORT_SCALE. */
  private exportStrokes(strokes: Stroke[], w: number, h: number): HTMLCanvasElement {
    const c = document.createElement("canvas");
    c.width = Math.round(w * EXPORT_SCALE);
    c.height = Math.round(h * EXPORT_SCALE);
    const ctx = c.getContext("2d")!;
    ctx.setTransform(c.width / w, 0, 0, c.height / h, 0, 0);
    drawStrokes(ctx, strokes, penScaleFor(w));
    return c;
  }

  close(): void {
    this.sheet.close();
  }

  isOpen(): boolean { return this.sheet.isOpen(); }

  applyTranslations(t: Translations): void {
    this.labels = { newSig: t.signNew ?? RIDER_EN.signNew, del: t.sigDelete ?? "Delete" };
    if (this.isOpen()) this.renderSavedList();
  }

  private clearCanvas(): void {
    this.strokes = [];
    this.padImage = null;
    this.hasContent = false;
    this.selectedSavedId = null;
    this.selectedSavedDataUrl = null;
    this.selectedSavedVector = undefined;
    this.redraw();
    this.updateSelectedCard();
  }

  // ── Saved signatures list ───────────────────────────────────────────────

  private renderSavedList(): void {
    const sigs = this.store.getAll();
    this.savedListEl.innerHTML = "";

    if (sigs.length === 0) {
      this.savedSectionEl.classList.add("hidden");
      return;
    }

    this.savedSectionEl.classList.remove("hidden");

    for (const sig of sigs) {
      const card = document.createElement("div");
      card.className = "sig-saved-card";
      card.dataset.sigId = sig.id;
      card.tabIndex = 0;
      card.setAttribute("role", "button");
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); card.click(); }
      });

      const thumb = document.createElement("img");
      thumb.className = "sig-saved-thumb";
      thumb.src = sig.imageDataUrl;
      thumb.draggable = false;
      card.appendChild(thumb);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "sig-saved-delete";
      delBtn.title = this.labels.del;
      delBtn.setAttribute("aria-label", this.labels.del);
      delBtn.innerHTML = ICON_C_CLOSE;
      card.appendChild(delBtn);

      card.addEventListener("click", () => this.onSavedCardClick(sig.id, sig.imageDataUrl, sig.vector));
      delBtn.addEventListener("click", (e) => this.onDeleteSavedClick(sig.id, e));

      this.savedListEl.appendChild(card);
    }

    // "+ New": start a new signature on the pad.
    const fresh = document.createElement("button");
    fresh.type = "button";
    fresh.className = "sig-saved-card sig-new";
    fresh.innerHTML = ICON_C_PLUS;
    const label = document.createElement("span");
    label.textContent = this.labels.newSig;
    fresh.append(label);
    fresh.addEventListener("click", () => { this.clearCanvas(); this.canvas.focus(); });
    this.savedListEl.appendChild(fresh);

    this.updateSelectedCard();
  }

  private onSavedCardClick(id: string, imageDataUrl: string, vector?: SignatureVector): void {
    this.selectedSavedId = id;
    this.strokes = [];
    // Nothing to place until this image has loaded (its size sets the stamp's)
    this.padImage = null;
    this.hasContent = false;
    this.redraw();
    this.updateSelectedCard();

    // Draw the saved image on the canvas
    const img = new Image();
    img.onload = () => {
      if (this.selectedSavedId !== id) return; // another choice was made meanwhile
      this.padImage = img;
      this.hasContent = true;
      this.redraw();
    };
    this.selectedSavedDataUrl = imageDataUrl;
    this.selectedSavedVector = vector;
    img.src = imageDataUrl;
  }

  private onDeleteSavedClick(id: string, e: MouseEvent): void {
    e.stopPropagation();
    this.store.delete(id);
    if (this.selectedSavedId === id) {
      this.clearCanvas();
    }
    this.renderSavedList();
  }

  private updateSelectedCard(): void {
    for (const card of this.savedListEl.children) {
      const el = card as HTMLElement;
      if (!el.dataset.sigId) continue;
      const on = el.dataset.sigId === this.selectedSavedId;
      el.classList.toggle("selected", on);
      el.setAttribute("aria-pressed", String(on));
    }
  }

  // ── Drawing ──────────────────────────────────────────────────────────────

  /** Add every sample `e` carries (coalesced ones included) to the current stroke and redraw with the pen. */
  private capture(e: PointerEvent): void {
    const stroke = this.strokes[this.strokes.length - 1];
    if (!stroke) return;
    let added = false;
    for (const p of eventPoints(e, this.canvas.getBoundingClientRect())) added = addPoint(stroke, p) || added;
    // Same rendering while drawing as after: no pixel steps, no jump on release.
    if (added) this.redraw();
  }

  // ── Sheet width ──────────────────────────────────────────────────────────

  private sheetMaxW(): number {
    return Math.max(SHEET_MIN_W, window.innerWidth - 160);
  }

  /** Set the Sign sheet's width (clamped), optionally remembering it for next time. */
  private setSheetWidth(w: number, remember: boolean): void {
    const width = Math.round(Math.min(Math.max(w, SHEET_MIN_W), this.sheetMaxW()));
    this.backdrop.style.setProperty("--sig-sheet-w", `${width}px`);
    const handle = document.getElementById("sig-resize");
    handle?.setAttribute("aria-valuenow", String(width));
    handle?.setAttribute("aria-valuemax", String(this.sheetMaxW()));
    if (remember) {
      try { localStorage.setItem(SHEET_W_KEY, String(width)); } catch { /* storage unavailable: width not kept */ }
    }
  }

  /** The left edge of the Sign sheet resizes it: drag it, or focus it and use ← / →. */
  private initResize(): void {
    let saved = SHEET_DEFAULT_W;
    try { saved = Number(localStorage.getItem(SHEET_W_KEY)) || SHEET_DEFAULT_W; } catch { /* default width */ }
    const handle = document.getElementById("sig-resize");
    handle?.setAttribute("aria-valuemin", String(SHEET_MIN_W));
    this.setSheetWidth(saved, false);
    if (!handle) return;

    let startX = 0, startW = 0, dragging = false;
    handle.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      dragging = true;
      startX = e.clientX;
      startW = this.backdrop.getBoundingClientRect().width;
      handle.classList.add("dragging");
      try { handle.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    });
    handle.addEventListener("pointermove", (e) => {
      // The sheet is on the right: dragging its left edge leftwards widens it.
      if (dragging) this.setSheetWidth(startW + (startX - e.clientX), false);
    });
    const stop = (): void => {
      if (!dragging) return;
      dragging = false;
      handle.classList.remove("dragging");
      this.setSheetWidth(this.backdrop.getBoundingClientRect().width, true);
    };
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
    handle.addEventListener("keydown", (e) => {
      const w = this.backdrop.getBoundingClientRect().width;
      if (e.key === "ArrowLeft") this.setSheetWidth(w + SHEET_STEP, true);
      else if (e.key === "ArrowRight") this.setSheetWidth(w - SHEET_STEP, true);
      else return;
      e.preventDefault();
    });
  }

  private initDrawing(): void {
    this.canvas.style.touchAction = "none";

    this.canvas.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this.fitCanvas();
      // Starting to draw over a saved signature or an image means a new signature
      if (this.selectedSavedId || this.padImage) {
        this.selectedSavedId = null;
        this.selectedSavedDataUrl = null;
        this.selectedSavedVector = undefined;
        this.padImage = null;
        this.updateSelectedCard();
        this.redraw();
      }
      this.isDrawing = true;
      try { this.canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      const r = this.canvas.getBoundingClientRect();
      this.strokes.push([[e.clientX - r.left, e.clientY - r.top]]);
      this.hasContent = true;
      this.redraw(); // shows the dot of a tap right away
    });

    this.canvas.addEventListener("pointermove", (e) => {
      if (!this.isDrawing) return;
      e.preventDefault();
      this.capture(e);
    });

    const stopDrawing = (e: PointerEvent): void => {
      if (!this.isDrawing) return;
      if (e.type === "pointerup") this.capture(e);
      this.isDrawing = false;
    };
    this.canvas.addEventListener("pointerup", stopDrawing);
    this.canvas.addEventListener("pointercancel", stopDrawing);
  }

  // ── Buttons ──────────────────────────────────────────────────────────────

  private bindButtons(): void {
    document
      .getElementById("sig-close-btn")!
      .addEventListener("click", () => this.close());

    document.getElementById("sig-clear-btn")!.addEventListener("click", () => {
      this.clearCanvas();
    });

    document.getElementById("sig-place-btn")!.addEventListener("click", () => {
      if (!this.hasContent) return;

      let dataUrl: string, width: number, height: number;
      let vector: SignatureVector | undefined;
      if (this.selectedSavedId && this.selectedSavedDataUrl && this.padImage) {
        // A saved signature goes on the page exactly as it was saved (as
        // vectors when it was drawn by a version that keeps them).
        dataUrl = this.selectedSavedDataUrl;
        width = this.padImage.naturalWidth; height = this.padImage.naturalHeight;
        vector = this.selectedSavedVector;
      } else {
        // Drawn strokes (or an image file) rendered at EXPORT_SCALE, not the
        // screen-sized pad, so the stamp stays sharp at any zoom and DPI.
        let out: HTMLCanvasElement;
        if (this.padImage) {
          out = document.createElement("canvas");
          out.width = Math.round(this.padW * EXPORT_SCALE);
          out.height = Math.round(this.padH * EXPORT_SCALE);
          const octx = out.getContext("2d")!;
          octx.setTransform(EXPORT_SCALE, 0, 0, EXPORT_SCALE, 0, 0);
          this.drawFitted(octx, this.padImage, this.padW, this.padH);
        } else {
          out = this.exportStrokes(this.strokes, this.padW, this.padH);
          // Drawn strokes also go as vectors: sharp at any size on the page and in the PDF.
          vector = signatureVector(this.strokes, this.padW);
        }
        dataUrl = out.toDataURL("image/png");
        width = out.width; height = out.height;
      }
      const b64 = dataUrl.split(",")[1]; // strip data:image/png;base64,

      if (this.selectedSavedId) {
        // Re-using an existing saved signature — update its last-used time
        this.store.touch(this.selectedSavedId);
      } else if (this.saveCheck.checked) {
        // New signature (drawn or image), kept for next time unless unticked
        this.store.add(dataUrl, vector);
      }

      this.close();
      this.emit(b64, width, height, vector);
    });

    document
      .getElementById("sig-image-btn")!
      .addEventListener("click", () => this.loadImageFile());
    document
      .getElementById("sig-draw-btn")!
      .addEventListener("click", () => this.canvas.focus());
  }

  private loadImageFile(): void {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg";
    input.style.display = "none";

    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = (e) => {
        const dataUrl = e.target?.result as string;
        if (!dataUrl) return;

        const img = new Image();
        img.onload = () => {
          this.clearCanvas();
          // Shown fitted to the pad, aspect ratio kept
          this.padImage = img;
          this.hasContent = true;
          this.redraw();
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
      input.remove();
    });

    document.body.appendChild(input);
    input.click();
  }
}
