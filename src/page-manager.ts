import type { PDFDocumentProxy } from "pdfjs-dist";
import { fill, plural, type Translations } from "./i18n";
import type { PageOperation } from "./tauri-bridge";
import { ICON_DELETE, ICON_ROTATE_CW, ICON_C_CHECK } from "./icons";
import { RIDER_EN } from "./i18n-rider";

interface PageState {
  page: number;
  rotation: number;
  deleted: boolean;
}

type ConfirmHandler = (operations: PageOperation[]) => void;

const RENDER_WIDTH_CSS = 800;
const THUMB_WIDTH_MIN = 120;
const THUMB_WIDTH_MAX = 800;
const THUMB_WIDTH_DEFAULT = 220;
const THUMB_WIDTH_STORAGE_KEY = "pdf-rider:page-manager-thumb-width";

/**
 * Manage pages (direction C): a page of the work area, not a dialog. A bar
 * acts on the selected pages (Rotate, Delete) next to the thumbnail size;
 * thumbnails show a check badge when selected and a tag when rotated or
 * deleted (never colour alone); a footer lists the pending changes with
 * Discard and Apply changes.
 */
export class PageManagerModal {
  private selCount!: HTMLElement;
  private barRotate!: HTMLButtonElement;
  private barDelete!: HTMLButtonElement;
  private closeHandlers: (() => void)[] = [];
  private backdrop: HTMLElement;
  private container: HTMLElement;
  private grid: HTMLElement;
  private titleEl: HTMLElement;
  private cancelBtn: HTMLButtonElement;
  private applyBtn: HTMLButtonElement;
  private zoomSlider: HTMLInputElement;
  private zoomLabel: HTMLElement;
  private deletedCounter: HTMLElement;
  private pageStates: PageState[] = [];
  private cards: HTMLElement[] = [];
  private selectedIndices = new Set<number>();
  private anchorIndex: number | null = null;
  private focusedIndex: number | null = null;
  private confirmHandlers: ConfirmHandler[] = [];
  private _i18nText = new Map<HTMLElement, keyof Translations>();
  private _i18nTitle = new Map<HTMLElement, keyof Translations>();
  private _translations: Translations | null = null;
  private _keydownHandler = (e: KeyboardEvent) => this.handleKeydown(e);

  constructor() {
    const built = this.buildDOM();
    this.backdrop = built.backdrop;
    this.container = built.container;
    this.grid = built.grid;
    this.titleEl = built.titleEl;
    this.cancelBtn = built.cancelBtn;
    this.applyBtn = built.applyBtn;
    this.zoomSlider = built.zoomSlider;
    this.zoomLabel = built.zoomLabel;
    this.deletedCounter = built.deletedCounter;
    (document.getElementById("work") ?? document.body).appendChild(this.backdrop);

    const initialWidth = this.readStoredWidth();
    this.applyThumbnailWidth(initialWidth);
    this.zoomSlider.value = String(initialWidth);
  }

  onConfirm(cb: ConfirmHandler): void {
    this.confirmHandlers.push(cb);
  }

  onClose(cb: () => void): void {
    this.closeHandlers.push(cb);
  }

  isOpen(): boolean {
    return !this.backdrop.classList.contains("hidden");
  }

  /** Pages rotated or marked for deletion and not applied yet. */
  hasChanges(): boolean {
    return this.pageStates.some(s => s.deleted || s.rotation !== 0);
  }

  applyTranslations(t: Translations): void {
    this._translations = t;
    this._i18nText.forEach((key, el) => {
      const v = t[key];
      if (v !== undefined) el.textContent = v;
    });
    this._i18nTitle.forEach((key, el) => {
      const v = t[key];
      if (v !== undefined) el.title = v;
    });
    this.updateDeletedCounter();
    this.refreshSelectionBar();
  }

  async open(pdfDoc: PDFDocumentProxy, pageCount: number): Promise<void> {
    this.pageStates = [];
    this.cards = [];
    this.selectedIndices.clear();
    this.anchorIndex = null;
    this.focusedIndex = null;
    this.grid.innerHTML = "";

    for (let i = 1; i <= pageCount; i++) {
      this.pageStates.push({ page: i, rotation: 0, deleted: false });
    }

    this.backdrop.classList.remove("hidden");
    document.getElementById("app")?.classList.add("page-open");
    document.addEventListener("keydown", this._keydownHandler);

    for (let i = 0; i < pageCount; i++) {
      const state = this.pageStates[i];
      const card = this.createCard(i, state, pdfDoc);
      this.cards.push(card);
      this.grid.appendChild(card);
    }

    this.updateDeleteButtons();
    this.updateDeletedCounter();
    this.refreshSelectionBar();
    this.grid.focus();
  }

  close(): void {
    if (!this.isOpen()) return;
    this.backdrop.classList.add("hidden");
    document.getElementById("app")?.classList.remove("page-open");
    document.removeEventListener("keydown", this._keydownHandler);
    this.grid.innerHTML = "";
    this.cards = [];
    this.pageStates = [];
    this.selectedIndices.clear();
    this.anchorIndex = null;
    this.focusedIndex = null;
    this.closeHandlers.forEach(h => h());
  }

  private buildDOM() {
    const backdrop = document.createElement("section");
    backdrop.className = "pm-page hidden";
    backdrop.setAttribute("aria-labelledby", "pm-title");

    const container = backdrop;

    // Selection bar
    const header = document.createElement("div");
    header.className = "ctxbar pm-bar";
    header.setAttribute("role", "toolbar");

    const titleEl = document.createElement("h2");
    titleEl.id = "pm-title";
    titleEl.className = "sr-only";
    titleEl.textContent = "Manage Pages";
    this._i18nText.set(titleEl, "pmTitle");

    this.selCount = document.createElement("span");
    this.selCount.className = "chip pm-count";
    this.selCount.setAttribute("aria-live", "polite");

    const barButton = (icon: string, label: string, key: keyof Translations, action: () => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn ghost";
      b.innerHTML = icon;
      const span = document.createElement("span");
      span.textContent = label;
      this._i18nText.set(span, key);
      b.append(span);
      b.addEventListener("click", action);
      return b;
    };
    this.barRotate = barButton(ICON_ROTATE_CW, "Rotate", "menuRotate", () => {
      for (const i of this.targetsFromKeyboard()) this.rotateOne(i);
      this.updateDeletedCounter();
    });
    this.barDelete = barButton(ICON_DELETE, "Delete", "pmDeleteTag", () => this.deleteFromKeyboard());

    const sep = document.createElement("div");
    sep.className = "vsep";
    const spacer = document.createElement("div");
    spacer.className = "ctx-spacer";

    // Thumbnail size
    const zoomGroup = document.createElement("label");
    zoomGroup.className = "page-manager-zoom";

    const zoomLabel = document.createElement("span");
    zoomLabel.className = "page-manager-zoom-label";
    zoomLabel.textContent = "Size";
    this._i18nText.set(zoomLabel, "pmZoom");

    const zoomSlider = document.createElement("input");
    zoomSlider.type = "range";
    zoomSlider.min = String(THUMB_WIDTH_MIN);
    zoomSlider.max = String(THUMB_WIDTH_MAX);
    zoomSlider.step = "10";
    zoomSlider.value = String(THUMB_WIDTH_DEFAULT);
    zoomSlider.className = "page-manager-zoom-slider";
    zoomSlider.addEventListener("input", () => {
      const w = Number(zoomSlider.value);
      this.applyThumbnailWidth(w);
    });
    zoomSlider.addEventListener("change", () => {
      const w = Number(zoomSlider.value);
      this.writeStoredWidth(w);
    });

    zoomGroup.append(zoomLabel, zoomSlider);
    header.append(titleEl, this.selCount, sep, this.barRotate, this.barDelete, spacer, zoomGroup);

    // Grid
    const grid = document.createElement("div");
    grid.className = "page-manager-grid";
    grid.tabIndex = -1;
    grid.setAttribute("role", "listbox");
    grid.setAttribute("aria-multiselectable", "true");
    grid.setAttribute("aria-labelledby", "pm-title");
    grid.addEventListener("mousedown", (e) => {
      if (e.target === grid) {
        this.clearSelection();
      }
    });

    // Footer: pending changes
    const footer = document.createElement("div");
    footer.className = "pm-footer";

    const deletedCounter = document.createElement("p");
    deletedCounter.className = "pm-pending";
    deletedCounter.setAttribute("aria-live", "polite");

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn";
    cancelBtn.textContent = "Discard";
    this._i18nText.set(cancelBtn, "pmDiscard");
    cancelBtn.addEventListener("click", () => this.close());

    const applyBtn = document.createElement("button");
    applyBtn.type = "button";
    applyBtn.className = "btn brand";
    applyBtn.innerHTML = ICON_C_CHECK;
    const applyLabel = document.createElement("span");
    applyLabel.textContent = "Apply changes";
    this._i18nText.set(applyLabel, "pmApplyChanges");
    applyBtn.append(applyLabel);
    applyBtn.addEventListener("click", () => this.handleApply());

    footer.append(deletedCounter, cancelBtn, applyBtn);
    container.append(header, grid, footer);

    container.addEventListener(
      "wheel",
      (e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const step = 20;
        this.adjustZoom(e.deltaY < 0 ? step : -step);
      },
      { passive: false },
    );

    return {
      backdrop,
      container,
      grid,
      titleEl,
      cancelBtn,
      applyBtn,
      zoomSlider,
      zoomLabel,
      deletedCounter,
    };
  }

  private createCard(
    index: number,
    state: PageState,
    pdfDoc: PDFDocumentProxy,
  ): HTMLElement {
    const card = document.createElement("div");
    card.className = "page-thumbnail-card";
    card.tabIndex = 0;
    card.setAttribute("role", "option");
    card.setAttribute("aria-selected", "false");

    const canvasWrapper = document.createElement("div");
    canvasWrapper.className = "page-thumbnail-canvas-wrapper";

    const canvas = document.createElement("canvas");
    canvasWrapper.appendChild(canvas);

    const frame = document.createElement("div");
    frame.className = "pm-frame";
    const badge = document.createElement("span");
    badge.className = "pm-badge";
    badge.setAttribute("aria-hidden", "true");
    badge.innerHTML = ICON_C_CHECK;
    const tag = document.createElement("span");
    tag.className = "pm-tag";
    frame.append(canvasWrapper, badge, tag);

    // Render thumbnail async at high resolution; CSS controls displayed size
    void this.renderThumbnail(state.page, canvas, pdfDoc);

    // Selection: clicking on the canvas area selects the card
    canvasWrapper.addEventListener("mousedown", (e) => {
      e.preventDefault();
      this.handleCardClick(index, e);
    });
    card.addEventListener("focus", () => {
      this.focusedIndex = index;
    });

    // Controls
    const controls = document.createElement("div");
    controls.className = "page-thumbnail-controls";

    const pageNum = document.createElement("span");
    pageNum.className = "page-number";
    pageNum.textContent = String(state.page);

    // Mouse shortcuts on hover, not controls: an option must not contain
    // interactive elements. Keyboard users act on the selection (R, Delete,
    // or the bar), which screen readers reach too.
    const rotateBtn = document.createElement("span");
    rotateBtn.className = "icon-btn";
    rotateBtn.innerHTML = ICON_ROTATE_CW;
    rotateBtn.title = "Rotate page";
    this._i18nTitle.set(rotateBtn, "pmRotatePage");
    rotateBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.rotateTargets(index);
    });

    const deleteBtn = document.createElement("span");
    deleteBtn.className = "icon-btn delete-btn";
    deleteBtn.innerHTML = ICON_DELETE;
    deleteBtn.title = "Delete page";
    this._i18nTitle.set(deleteBtn, "pmDeletePage");
    deleteBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (deleteBtn.classList.contains("disabled")) return;
      this.toggleDeleteTargets(index);
    });

    const actions = document.createElement("span");
    actions.className = "pm-card-actions";
    actions.setAttribute("aria-hidden", "true");
    actions.append(rotateBtn, deleteBtn);
    controls.append(pageNum, actions);
    card.append(frame, controls);
    card.setAttribute("aria-label", String(state.page));

    return card;
  }

  private async renderThumbnail(
    pageNum: number,
    canvas: HTMLCanvasElement,
    pdfDoc: PDFDocumentProxy,
  ): Promise<void> {
    const page = await pdfDoc.getPage(pageNum);
    const dpr = window.devicePixelRatio || 1;
    const baseViewport = page.getViewport({ scale: 1.0 });
    const scale = (RENDER_WIDTH_CSS * dpr) / baseViewport.width;
    const viewport = page.getViewport({ scale });

    canvas.width = viewport.width;
    canvas.height = viewport.height;
    // Aspect ratio for CSS-driven sizing
    canvas.style.aspectRatio = `${viewport.width} / ${viewport.height}`;

    const ctx = canvas.getContext("2d")!;
    await page.render({ canvasContext: ctx, viewport }).promise;
  }

  // ── Sizing ──────────────────────────────────────────────────────────────

  private applyThumbnailWidth(width: number): void {
    const w = Math.max(THUMB_WIDTH_MIN, Math.min(THUMB_WIDTH_MAX, width));
    this.container.style.setProperty("--pm-thumb-width", `${w}px`);
  }

  private adjustZoom(delta: number): void {
    const current = Number(this.zoomSlider.value);
    const next = Math.max(
      THUMB_WIDTH_MIN,
      Math.min(THUMB_WIDTH_MAX, current + delta),
    );
    if (next === current) return;
    this.zoomSlider.value = String(next);
    this.applyThumbnailWidth(next);
    this.writeStoredWidth(next);
  }

  private readStoredWidth(): number {
    try {
      const raw = localStorage.getItem(THUMB_WIDTH_STORAGE_KEY);
      if (!raw) return THUMB_WIDTH_DEFAULT;
      const n = Number(raw);
      if (!Number.isFinite(n)) return THUMB_WIDTH_DEFAULT;
      return Math.max(THUMB_WIDTH_MIN, Math.min(THUMB_WIDTH_MAX, n));
    } catch {
      return THUMB_WIDTH_DEFAULT;
    }
  }

  private writeStoredWidth(width: number): void {
    try {
      localStorage.setItem(THUMB_WIDTH_STORAGE_KEY, String(width));
    } catch {
      /* storage unavailable */
    }
  }

  // ── Selection ───────────────────────────────────────────────────────────

  private handleCardClick(index: number, e: MouseEvent): void {
    const card = this.cards[index];
    card.focus();
    if (e.shiftKey && this.anchorIndex !== null) {
      this.selectRange(this.anchorIndex, index);
    } else if (e.ctrlKey || e.metaKey) {
      this.toggleSelection(index);
      this.anchorIndex = index;
    } else {
      this.setSelection([index]);
      this.anchorIndex = index;
    }
  }

  private setSelection(indices: number[]): void {
    this.selectedIndices.clear();
    for (const i of indices) this.selectedIndices.add(i);
    this.refreshSelectionClasses();
  }

  private toggleSelection(index: number): void {
    if (this.selectedIndices.has(index)) {
      this.selectedIndices.delete(index);
    } else {
      this.selectedIndices.add(index);
    }
    this.refreshSelectionClasses();
  }

  private selectRange(a: number, b: number): void {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    this.selectedIndices.clear();
    for (let i = lo; i <= hi; i++) this.selectedIndices.add(i);
    this.refreshSelectionClasses();
  }

  private selectAll(): void {
    this.selectedIndices.clear();
    for (let i = 0; i < this.cards.length; i++) this.selectedIndices.add(i);
    this.refreshSelectionClasses();
  }

  private clearSelection(): void {
    this.selectedIndices.clear();
    this.anchorIndex = null;
    this.refreshSelectionClasses();
  }

  private refreshSelectionClasses(): void {
    for (let i = 0; i < this.cards.length; i++) {
      this.cards[i].classList.toggle("selected", this.selectedIndices.has(i));
      this.cards[i].setAttribute("aria-selected", String(this.selectedIndices.has(i)));
    }
    this.refreshSelectionBar();
  }

  /** "2 of 6 selected"; Rotate and Delete act on the selection. */
  private refreshSelectionBar(): void {
    const n = this.selectedIndices.size;
    const t = this._translations;
    this.selCount.textContent = fill(t?.pmSelected ?? RIDER_EN.pmSelected, { n, total: this.pageStates.length });
    const targets = this.targetsFromKeyboard();
    this.barRotate.disabled = targets.length === 0;
    const alive = this.pageStates.filter(s => !s.deleted).length;
    const wouldDelete = targets.filter(i => !this.pageStates[i]?.deleted).length;
    this.barDelete.disabled = targets.length === 0 || (wouldDelete > 0 && alive - wouldDelete < 1);
  }

  /** Tag on a thumbnail: "↻ 90°" when rotated, "Delete" when deleted. */
  private refreshCardState(index: number): void {
    const state = this.pageStates[index];
    const card = this.cards[index];
    const tag = card.querySelector<HTMLElement>(".pm-tag")!;
    const t = this._translations;
    if (state.deleted) {
      tag.innerHTML = ICON_DELETE;
      tag.append(t?.pmDeleteTag ?? RIDER_EN.pmDeleteTag);
    } else if (state.rotation) {
      tag.innerHTML = ICON_ROTATE_CW;
      tag.append(`${state.rotation}\u00b0`);
    } else {
      tag.replaceChildren();
    }
    tag.hidden = !state.deleted && !state.rotation;
  }

  /** Returns indices the action should apply to: full selection if `index` is part of it,
   *  otherwise just the single index. */
  private resolveTargets(index: number): number[] {
    if (this.selectedIndices.has(index) && this.selectedIndices.size > 1) {
      return [...this.selectedIndices].sort((a, b) => a - b);
    }
    return [index];
  }

  // ── Actions ─────────────────────────────────────────────────────────────

  private rotateTargets(index: number): void {
    const targets = this.resolveTargets(index);
    for (const i of targets) this.rotateOne(i);
  }

  private rotateOne(index: number): void {
    const state = this.pageStates[index];
    state.rotation = (state.rotation + 90) % 360;
    const wrapper = this.cards[index].querySelector(
      ".page-thumbnail-canvas-wrapper",
    ) as HTMLElement | null;
    if (wrapper) {
      // A quarter turn swaps width and height: scale down so the page stays in its slot.
      const canvas = wrapper.querySelector("canvas");
      const quarter = state.rotation % 180 !== 0;
      const ratio = quarter && canvas && canvas.height > 0 ? Math.min(1, canvas.width / canvas.height) : 1;
      wrapper.style.transform = state.rotation
        ? `rotate(${state.rotation}deg)${ratio < 1 ? ` scale(${ratio.toFixed(3)})` : ""}`
        : "";
    }
    this.refreshCardState(index);
    this.updateDeletedCounter();
  }

  private toggleDeleteTargets(index: number): void {
    const targets = this.resolveTargets(index);
    // Decide direction by the clicked card's current state so the action feels predictable
    const goingToDelete = !this.pageStates[index].deleted;
    const aliveCount = this.pageStates.filter((s) => !s.deleted).length;

    if (goingToDelete) {
      // Block deleting all pages: leave at least one alive
      const wouldDelete = targets.filter((i) => !this.pageStates[i].deleted).length;
      if (aliveCount - wouldDelete < 1) return;
    }

    for (const i of targets) {
      this.pageStates[i].deleted = goingToDelete;
      this.cards[i].classList.toggle("deleted", goingToDelete);
      this.refreshCardState(i);
    }
    this.refreshSelectionBar();
    this.updateDeleteButtons();
    this.updateDeletedCounter();
  }

  // ── Keyboard ────────────────────────────────────────────────────────────

  private handleKeydown(e: KeyboardEvent): void {
    if (this.backdrop.classList.contains("hidden")) return;

    // Don't intercept while editing form fields (we don't have any here, but be safe)
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") {
      if (e.key === "Escape") {
        e.preventDefault();
        this.close();
      }
      return;
    }

    // Enter and Space on a focused button press that button.
    if (tag === "BUTTON" && (e.key === "Enter" || e.key === " ")) return;

    switch (e.key) {
      case "Escape":
        e.preventDefault();
        this.close();
        return;
      case "Enter":
        e.preventDefault();
        this.handleApply();
        return;
      case "Delete":
      case "Backspace":
        e.preventDefault();
        this.deleteFromKeyboard();
        return;
      case "r":
      case "R":
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        this.rotateFromKeyboard();
        return;
      case "a":
      case "A":
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          this.selectAll();
        }
        return;
      case "+":
      case "=":
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          this.adjustZoom(20);
        }
        return;
      case "-":
      case "_":
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          this.adjustZoom(-20);
        }
        return;
      case "ArrowLeft":
        e.preventDefault();
        this.moveFocus(-1, e.shiftKey);
        return;
      case "ArrowRight":
        e.preventDefault();
        this.moveFocus(1, e.shiftKey);
        return;
      case "ArrowUp":
        e.preventDefault();
        this.moveFocus(-this.computeRowSize(), e.shiftKey);
        return;
      case "ArrowDown":
        e.preventDefault();
        this.moveFocus(this.computeRowSize(), e.shiftKey);
        return;
      case "Home":
        e.preventDefault();
        this.focusIndex(0, e.shiftKey);
        return;
      case "End":
        e.preventDefault();
        this.focusIndex(this.cards.length - 1, e.shiftKey);
        return;
    }
  }

  private deleteFromKeyboard(): void {
    const targets = this.targetsFromKeyboard();
    if (targets.length === 0) return;
    // Reuse toggle logic: pick first target as the "clicked" reference
    this.toggleDeleteTargets(targets[0]);
  }

  private rotateFromKeyboard(): void {
    const targets = this.targetsFromKeyboard();
    if (targets.length === 0) return;
    for (const i of targets) this.rotateOne(i);
  }

  private targetsFromKeyboard(): number[] {
    if (this.selectedIndices.size > 0) {
      return [...this.selectedIndices].sort((a, b) => a - b);
    }
    if (this.focusedIndex !== null) return [this.focusedIndex];
    return [];
  }

  private moveFocus(delta: number, extend: boolean): void {
    const base =
      this.focusedIndex ?? (this.cards.length > 0 ? 0 : null);
    if (base === null) return;
    let next = base + delta;
    next = Math.max(0, Math.min(this.cards.length - 1, next));
    this.focusIndex(next, extend);
  }

  private focusIndex(index: number, extend: boolean): void {
    if (index < 0 || index >= this.cards.length) return;
    const card = this.cards[index];
    card.focus();
    this.focusedIndex = index;
    if (extend && this.anchorIndex !== null) {
      this.selectRange(this.anchorIndex, index);
    } else {
      this.setSelection([index]);
      this.anchorIndex = index;
    }
    card.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  private computeRowSize(): number {
    if (this.cards.length < 2) return 1;
    const firstTop = this.cards[0].getBoundingClientRect().top;
    for (let i = 1; i < this.cards.length; i++) {
      if (this.cards[i].getBoundingClientRect().top !== firstTop) {
        return i;
      }
    }
    return this.cards.length;
  }

  // ── Footer counter ──────────────────────────────────────────────────────

  /** "2 changes waiting: page 5 rotated, page 6 deleted." */
  private updateDeletedCounter(): void {
    const t: Partial<Translations> = this._translations ?? {};
    const changes: string[] = [];
    for (const s of this.pageStates) {
      if (s.deleted) changes.push(fill(t.pmDeletedPage ?? RIDER_EN.pmDeletedPage, { n: s.page }));
      else if (s.rotation) changes.push(fill(t.pmRotatedPage ?? RIDER_EN.pmRotatedPage, { n: s.page }));
    }
    this.deletedCounter.replaceChildren();
    if (changes.length === 0) {
      this.deletedCounter.textContent = t.pmNoChanges ?? RIDER_EN.pmNoChanges;
      return;
    }
    const lead = document.createElement("b");
    lead.textContent = plural(t, "pmChangesOne", "pmChangesOther", changes.length);
    this.deletedCounter.append(lead, ` ${changes.join(", ")}.`);
  }

  private updateDeleteButtons(): void {
    const aliveCount = this.pageStates.filter((s) => !s.deleted).length;
    for (let i = 0; i < this.cards.length; i++) {
      const state = this.pageStates[i];
      const deleteBtn = this.cards[i].querySelector<HTMLElement>(".page-thumbnail-controls .delete-btn");
      deleteBtn?.classList.toggle("disabled", !state.deleted && aliveCount <= 1);
    }
  }

  private handleApply(): void {
    const operations: PageOperation[] = this.pageStates.map((s) => ({
      page: s.page,
      rotation: s.rotation,
      delete: s.deleted,
    }));
    for (const cb of this.confirmHandlers) cb(operations);
    this.close();
  }
}
