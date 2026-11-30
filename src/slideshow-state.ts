// Pure slideshow logic: page navigation, the timed-advance timer, key mapping
// and preferences. No DOM here so it can be unit-tested.

export type SlideshowBackground = "white" | "black";

export interface SlideshowPrefs {
  background: SlideshowBackground;
  timed: boolean;
  intervalSec: number;
  /** Timed mode: after the last page, start again from the first one. */
  loop: boolean;
}

export const MIN_INTERVAL_SEC = 1;
export const MAX_INTERVAL_SEC = 3600;

export const DEFAULT_SLIDESHOW_PREFS: SlideshowPrefs = {
  background: "black",
  timed: false,
  intervalSec: 5,
  loop: false,
};

/** Validates stored preferences, falling back to the defaults field by field. */
export function normalizePrefs(raw: unknown): SlideshowPrefs {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const background: SlideshowBackground =
    r.background === "white" || r.background === "black" ? r.background : DEFAULT_SLIDESHOW_PREFS.background;
  const timed = typeof r.timed === "boolean" ? r.timed : DEFAULT_SLIDESHOW_PREFS.timed;
  const n = typeof r.intervalSec === "number" && Number.isFinite(r.intervalSec)
    ? r.intervalSec
    : DEFAULT_SLIDESHOW_PREFS.intervalSec;
  const intervalSec = Math.min(MAX_INTERVAL_SEC, Math.max(MIN_INTERVAL_SEC, Math.round(n)));
  const loop = typeof r.loop === "boolean" ? r.loop : DEFAULT_SLIDESHOW_PREFS.loop;
  return { background, timed, intervalSec, loop };
}

export type SlideshowAction = "next" | "prev" | "first" | "last" | "exit" | "toggle-pause";

/** Maps a KeyboardEvent.key to a slideshow action, or null when the key is not used. */
export function keyToAction(key: string): SlideshowAction | null {
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
    case "PageDown":
    case " ":
    case "Enter":
      return "next";
    case "ArrowLeft":
    case "ArrowUp":
    case "PageUp":
    case "Backspace":
      return "prev";
    case "Home":
      return "first";
    case "End":
      return "last";
    case "Escape":
      return "exit";
    case "p":
    case "P":
      return "toggle-pause";
    default:
      return null;
  }
}

/** Largest size of a page (in any unit) that fits the screen, keeping its aspect ratio. */
export function fitPageToScreen(
  pageW: number, pageH: number, screenW: number, screenH: number,
): { scale: number; width: number; height: number } {
  const scale = Math.max(1e-3, Math.min(screenW / pageW, screenH / pageH));
  return { scale, width: pageW * scale, height: pageH * scale };
}

export interface SlideshowState {
  page: number;
  pageCount: number;
  isFirst: boolean;
  isLast: boolean;
  timed: boolean;
  /** Timed mode only: the timer is not running (paused by the user, or the last page was reached). */
  paused: boolean;
  /** Timed mode only: stopped on the last page with nothing left to advance to (no loop). */
  ended: boolean;
}

/**
 * Which page is shown, and in timed mode the timer that advances it.
 * Manual navigation never wraps. In timed mode the timer goes back to the
 * first page after the last one when `loop` is set, else it stops (paused)
 * on the last page; any manual move restarts a full interval on the new page.
 * The interval only starts once the player reports the page as shown
 * (pageShown), so a page slower to draw than the interval is not skipped.
 */
export class SlideshowController {
  private page: number;
  /** The page the player last reported as on screen; 0 while the current one is being drawn. */
  private shownPage = 0;
  private paused = false;
  private running = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** When the running timer fires (Date.now() time), for the countdown. */
  private deadline: number | null = null;
  private listeners: Array<(s: SlideshowState) => void> = [];
  private readonly timed: boolean;
  private readonly intervalMs: number;
  private readonly loop: boolean;

  constructor(
    private readonly pageCount: number,
    startPage: number,
    opts: { timed: boolean; intervalSec: number; loop?: boolean },
  ) {
    this.page = this.clamp(startPage);
    this.timed = opts.timed;
    this.loop = opts.loop ?? false;
    this.intervalMs = normalizePrefs({ intervalSec: opts.intervalSec }).intervalSec * 1000;
  }

  get state(): SlideshowState {
    return {
      page: this.page,
      pageCount: this.pageCount,
      isFirst: this.page <= 1,
      isLast: this.page >= this.pageCount,
      timed: this.timed,
      paused: this.timed && this.paused,
      ended: this.timed && this.paused && this.atEnd(),
    };
  }

  onChange(cb: (s: SlideshowState) => void): void { this.listeners.push(cb); }

  start(): void {
    this.running = true;
    this.paused = false;
    this.schedule();
  }

  stop(): void {
    this.running = false;
    this.clearTimer();
  }

  next(): void { this.goTo(this.page + 1); }
  prev(): void { this.goTo(this.page - 1); }
  first(): void { this.goTo(1); }
  last(): void { this.goTo(this.pageCount); }

  goTo(n: number): void {
    const target = this.clamp(n);
    if (target === this.page) return;
    this.page = target;
    this.shownPage = 0;
    this.schedule();
    this.emit();
  }

  /** The player drew `n`: the interval on it starts now. Ignored for another page or a redraw. */
  pageShown(n: number): void {
    if (n !== this.page || n === this.shownPage) return;
    this.shownPage = n;
    this.schedule();
  }

  pause(): void {
    if (!this.timed || this.paused) return;
    this.paused = true;
    this.clearTimer();
    this.emit();
  }

  resume(): void {
    if (!this.timed || !this.paused || this.atEnd()) return;
    this.paused = false;
    this.schedule();
    this.emit();
  }

  /** Time left on the current page before the timer moves on, or null when no timer runs. */
  remainingMs(): number | null {
    return this.deadline === null ? null : Math.max(0, this.deadline - Date.now());
  }

  togglePause(): void {
    if (this.paused) this.resume();
    else this.pause();
  }

  private schedule(): void {
    this.clearTimer();
    if (!this.running || !this.timed || this.paused) return;
    if (this.atEnd()) {
      this.paused = true; // end of the document: nothing left to advance to
      return;
    }
    if (this.shownPage !== this.page) return; // armed by pageShown()
    this.deadline = Date.now() + this.intervalMs;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.deadline = null;
      this.goTo(this.page >= this.pageCount ? 1 : this.page + 1);
    }, this.intervalMs);
  }

  /** The timer has nowhere to go: last page without loop, or a single page. */
  private atEnd(): boolean {
    return this.page >= this.pageCount && (!this.loop || this.pageCount <= 1);
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.deadline = null;
  }

  private clamp(n: number): number {
    return Math.max(1, Math.min(Math.max(1, this.pageCount), Math.round(n)));
  }

  private emit(): void {
    const s = this.state;
    this.listeners.forEach(l => l(s));
  }
}

// ── Persistence ───────────────────────────────────────────────────────────────

// A key of its own: SettingsModal rewrites "pdf-rider-settings" from its copy.
const STORAGE_KEY = "pdf-rider-slideshow";

export function loadSlideshowPrefs(storage: Storage = localStorage): SlideshowPrefs {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw) return normalizePrefs(JSON.parse(raw));
  } catch {
    // corrupt or unavailable storage: use the defaults
  }
  return { ...DEFAULT_SLIDESHOW_PREFS };
}

export function saveSlideshowPrefs(prefs: SlideshowPrefs, storage: Storage = localStorage): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(normalizePrefs(prefs)));
  } catch {
    // not persisted; the slideshow still runs with these values
  }
}
