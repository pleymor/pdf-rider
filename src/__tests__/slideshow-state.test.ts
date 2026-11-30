import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  SlideshowController,
  keyToAction,
  normalizePrefs,
  fitPageToScreen,
  loadSlideshowPrefs,
  saveSlideshowPrefs,
  DEFAULT_SLIDESHOW_PREFS,
  MIN_INTERVAL_SEC,
  MAX_INTERVAL_SEC,
} from "../slideshow-state";

/** A controller whose pages are displayed at once (the player reports each one as shown). */
function make(pageCount: number, startPage: number, timed = false, intervalSec = 5, loop = false) {
  const changes: number[] = [];
  const c = new SlideshowController(pageCount, startPage, { timed, intervalSec, loop });
  c.onChange(s => c.pageShown(s.page));
  c.onChange(s => changes.push(s.page));
  c.pageShown(c.state.page);
  return { c, changes };
}

describe("SlideshowController — manual navigation", () => {
  it("starts on the requested page", () => {
    expect(make(10, 1).c.state.page).toBe(1);
    expect(make(10, 4).c.state.page).toBe(4);
  });

  it("clamps an out-of-range start page", () => {
    expect(make(10, 0).c.state.page).toBe(1);
    expect(make(10, 42).c.state.page).toBe(10);
  });

  it("next / prev move one page", () => {
    const { c } = make(5, 2);
    c.next();
    expect(c.state.page).toBe(3);
    c.prev();
    c.prev();
    expect(c.state.page).toBe(1);
  });

  it("stays on the first page when going back from it", () => {
    const { c, changes } = make(5, 1);
    c.prev();
    expect(c.state.page).toBe(1);
    expect(changes).toEqual([]);
  });

  it("stays on the last page when going forward from it", () => {
    const { c, changes } = make(5, 5);
    c.next();
    expect(c.state.page).toBe(5);
    expect(changes).toEqual([]);
  });

  it("first / last jump to the ends", () => {
    const { c } = make(7, 3);
    c.last();
    expect(c.state.page).toBe(7);
    c.first();
    expect(c.state.page).toBe(1);
  });

  it("reports isFirst / isLast", () => {
    const { c } = make(3, 1);
    expect(c.state.isFirst).toBe(true);
    expect(c.state.isLast).toBe(false);
    c.last();
    expect(c.state.isFirst).toBe(false);
    expect(c.state.isLast).toBe(true);
  });

  it("a single-page document is both first and last", () => {
    const { c } = make(1, 1);
    c.next();
    c.prev();
    expect(c.state.page).toBe(1);
    expect(c.state.isFirst && c.state.isLast).toBe(true);
  });

  it("notifies listeners on every page change", () => {
    const { c, changes } = make(4, 1);
    c.next();
    c.last();
    c.first();
    expect(changes).toEqual([2, 4, 1]);
  });

  it("does not run a timer in manual mode", () => {
    vi.useFakeTimers();
    try {
      const { c } = make(4, 1, false);
      c.start();
      vi.advanceTimersByTime(60_000);
      expect(c.state.page).toBe(1);
      c.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("SlideshowController — timed mode", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("advances one page per interval", () => {
    const { c } = make(5, 1, true, 3);
    c.start();
    vi.advanceTimersByTime(2999);
    expect(c.state.page).toBe(1);
    vi.advanceTimersByTime(1);
    expect(c.state.page).toBe(2);
    vi.advanceTimersByTime(3000);
    expect(c.state.page).toBe(3);
    c.stop();
  });

  it("does not advance before start()", () => {
    const { c } = make(5, 1, true, 1);
    vi.advanceTimersByTime(10_000);
    expect(c.state.page).toBe(1);
  });

  it("pause stops advancing, resume restarts a full interval", () => {
    const { c } = make(5, 1, true, 2);
    c.start();
    vi.advanceTimersByTime(1500);
    c.pause();
    expect(c.state.paused).toBe(true);
    vi.advanceTimersByTime(10_000);
    expect(c.state.page).toBe(1);
    c.resume();
    expect(c.state.paused).toBe(false);
    vi.advanceTimersByTime(1999);
    expect(c.state.page).toBe(1);
    vi.advanceTimersByTime(1);
    expect(c.state.page).toBe(2);
    c.stop();
  });

  it("togglePause flips the paused state and notifies", () => {
    const { c } = make(5, 1, true, 2);
    const paused: boolean[] = [];
    c.onChange(s => paused.push(s.paused));
    c.start();
    c.togglePause();
    c.togglePause();
    expect(paused).toEqual([true, false]);
    c.stop();
  });

  it("manual navigation restarts the interval on the new page", () => {
    const { c } = make(5, 1, true, 2);
    c.start();
    vi.advanceTimersByTime(1500);
    c.next(); // page 2, fresh 2 s
    vi.advanceTimersByTime(1500);
    expect(c.state.page).toBe(2);
    vi.advanceTimersByTime(500);
    expect(c.state.page).toBe(3);
    c.stop();
  });

  it("manual navigation while paused stays paused", () => {
    const { c } = make(5, 1, true, 1);
    c.start();
    c.pause();
    c.next();
    vi.advanceTimersByTime(5000);
    expect(c.state.page).toBe(2);
    expect(c.state.paused).toBe(true);
    c.stop();
  });

  it("stops and pauses on the last page", () => {
    const { c } = make(3, 1, true, 1);
    c.start();
    vi.advanceTimersByTime(2000);
    expect(c.state.page).toBe(3);
    expect(c.state.paused).toBe(true);
    vi.advanceTimersByTime(10_000);
    expect(c.state.page).toBe(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starting on the last page is paused straight away", () => {
    const { c } = make(3, 3, true, 1);
    c.start();
    expect(c.state.paused).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("resume on the last page stays put", () => {
    const { c } = make(3, 3, true, 1);
    c.start();
    c.resume();
    vi.advanceTimersByTime(5000);
    expect(c.state.page).toBe(3);
    expect(c.state.paused).toBe(true);
  });

  it("going back from the last page and resuming advances again", () => {
    const { c } = make(3, 1, true, 1);
    c.start();
    vi.advanceTimersByTime(2000); // on 3, paused
    c.prev();
    c.resume();
    vi.advanceTimersByTime(1000);
    expect(c.state.page).toBe(3);
    c.stop();
  });

  it("stop clears the timer", () => {
    const { c } = make(5, 1, true, 1);
    c.start();
    c.stop();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(c.state.page).toBe(1);
  });

  it("with loop on, goes back to the first page after the last one", () => {
    const { c, changes } = make(3, 2, true, 1, true);
    c.start();
    vi.advanceTimersByTime(1000);
    expect(c.state.page).toBe(3);
    expect(c.state.paused).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(c.state.page).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(c.state.page).toBe(2);
    expect(changes).toEqual([3, 1, 2]);
    c.stop();
  });

  it("with loop on, starting on the last page keeps running", () => {
    const { c } = make(3, 3, true, 1, true);
    c.start();
    expect(c.state.paused).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(c.state.page).toBe(1);
    c.stop();
  });

  it("with loop on, a one-page document does not spin a timer", () => {
    const { c } = make(1, 1, true, 1, true);
    c.start();
    vi.advanceTimersByTime(5000);
    expect(c.state.page).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    c.stop();
  });

  it("loop does not make manual navigation wrap", () => {
    const { c } = make(3, 3, true, 1, true);
    c.start();
    c.next();
    expect(c.state.page).toBe(3);
    c.first();
    c.prev();
    expect(c.state.page).toBe(1);
    c.stop();
  });

  it("reports ended only when the timer has nowhere to go", () => {
    const { c } = make(2, 1, true, 1);
    c.start();
    c.pause();
    expect(c.state.ended).toBe(false); // paused by the user, can resume
    c.resume();
    vi.advanceTimersByTime(1000);
    expect(c.state.ended).toBe(true);
  });

  it("with loop on, pausing on the last page is not the end", () => {
    const { c } = make(2, 2, true, 1, true);
    c.start();
    c.pause();
    expect(c.state.paused).toBe(true);
    expect(c.state.ended).toBe(false);
    c.resume();
    expect(c.state.paused).toBe(false);
    c.stop();
  });

  it("never reports ended in manual mode", () => {
    const { c } = make(2, 2, false);
    c.start();
    expect(c.state.ended).toBe(false);
  });

  it("togglePause does nothing in manual mode", () => {
    const { c } = make(5, 1, false);
    c.start();
    c.togglePause();
    expect(c.state.paused).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("SlideshowController — timed mode waits for the page to be shown", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  /** A controller whose pages are only displayed when the test says so. */
  function slow(pageCount: number, startPage: number, intervalSec = 1, loop = false) {
    return new SlideshowController(pageCount, startPage, { timed: true, intervalSec, loop });
  }

  it("does not start the interval before the first page is shown", () => {
    const c = slow(3, 1);
    c.start();
    vi.advanceTimersByTime(5000);
    expect(c.state.page).toBe(1);
    c.pageShown(1);
    vi.advanceTimersByTime(999);
    expect(c.state.page).toBe(1);
    vi.advanceTimersByTime(1);
    expect(c.state.page).toBe(2);
    c.stop();
  });

  it("a page slower to draw than the interval is still shown for a full interval", () => {
    const c = slow(3, 1);
    c.start();
    c.pageShown(1);
    vi.advanceTimersByTime(1000); // now on page 2, still drawing
    expect(c.state.page).toBe(2);
    vi.advanceTimersByTime(3000); // drawing takes 3 s: no skip to page 3
    expect(c.state.page).toBe(2);
    c.pageShown(2);
    vi.advanceTimersByTime(999);
    expect(c.state.page).toBe(2);
    vi.advanceTimersByTime(1);
    expect(c.state.page).toBe(3);
    c.stop();
  });

  it("showing the same page again (a resize) does not restart the interval", () => {
    const c = slow(3, 1);
    c.start();
    c.pageShown(1);
    vi.advanceTimersByTime(600);
    c.pageShown(1);
    vi.advanceTimersByTime(400);
    expect(c.state.page).toBe(2);
    c.stop();
  });

  it("a report for a page no longer current is ignored", () => {
    const c = slow(3, 1);
    c.start();
    c.pageShown(1);
    c.next(); // page 2, not drawn yet
    c.pageShown(1); // late report from the old page
    vi.advanceTimersByTime(5000);
    expect(c.state.page).toBe(2);
    c.stop();
  });

  it("coming back to a page needs it to be shown again", () => {
    const c = slow(3, 1);
    c.start();
    c.pageShown(1);
    c.next();
    c.prev(); // back on 1, being redrawn
    vi.advanceTimersByTime(5000);
    expect(c.state.page).toBe(1);
    c.stop();
  });

  it("resume waits for the page to be shown too", () => {
    const c = slow(3, 1);
    c.start();
    c.pause();
    c.next(); // 2, not shown
    c.resume();
    vi.advanceTimersByTime(5000);
    expect(c.state.page).toBe(2);
    c.pageShown(2);
    vi.advanceTimersByTime(1000);
    expect(c.state.page).toBe(3);
    c.stop();
  });

  it("the end of the document is reported as soon as the last page is current", () => {
    const c = slow(2, 1);
    const ended: boolean[] = [];
    c.onChange(s => ended.push(s.ended));
    c.start();
    c.pageShown(1);
    vi.advanceTimersByTime(1000);
    expect(c.state.page).toBe(2);
    expect(ended).toEqual([true]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("keyToAction", () => {
  it.each([
    ["ArrowRight", "next"],
    ["ArrowDown", "next"],
    ["PageDown", "next"],
    [" ", "next"],
    ["Enter", "next"],
    ["ArrowLeft", "prev"],
    ["ArrowUp", "prev"],
    ["PageUp", "prev"],
    ["Backspace", "prev"],
    ["Home", "first"],
    ["End", "last"],
    ["Escape", "exit"],
    ["p", "toggle-pause"],
    ["P", "toggle-pause"],
  ])("%j → %s", (key, action) => {
    expect(keyToAction(key)).toBe(action);
  });

  it("ignores other keys", () => {
    expect(keyToAction("a")).toBeNull();
    expect(keyToAction("Tab")).toBeNull();
  });
});

describe("normalizePrefs", () => {
  it("defaults to a black background, manual mode, 5 s, no loop", () => {
    expect(DEFAULT_SLIDESHOW_PREFS).toEqual({ background: "black", timed: false, intervalSec: 5, loop: false });
  });

  it("returns the defaults for missing or invalid input", () => {
    expect(normalizePrefs(undefined)).toEqual(DEFAULT_SLIDESHOW_PREFS);
    expect(normalizePrefs("junk")).toEqual(DEFAULT_SLIDESHOW_PREFS);
    expect(normalizePrefs({ background: "pink", timed: "yes", intervalSec: "x", loop: 1 }))
      .toEqual(DEFAULT_SLIDESHOW_PREFS);
  });

  it("keeps valid values", () => {
    expect(normalizePrefs({ background: "white", timed: true, intervalSec: 12, loop: true }))
      .toEqual({ background: "white", timed: true, intervalSec: 12, loop: true });
    expect(normalizePrefs({ background: "black", timed: false, intervalSec: 30, loop: false }))
      .toEqual({ background: "black", timed: false, intervalSec: 30, loop: false });
  });

  it("clamps and rounds the interval", () => {
    expect(normalizePrefs({ intervalSec: 0 }).intervalSec).toBe(MIN_INTERVAL_SEC);
    expect(normalizePrefs({ intervalSec: 99_999 }).intervalSec).toBe(MAX_INTERVAL_SEC);
    expect(normalizePrefs({ intervalSec: 4.6 }).intervalSec).toBe(5);
  });
});

describe("fitPageToScreen", () => {
  it("fits a portrait page to the screen height", () => {
    const f = fitPageToScreen(595, 842, 1920, 1080);
    expect(f.height).toBeCloseTo(1080);
    expect(f.width).toBeCloseTo(595 * 1080 / 842);
    expect(f.scale).toBeCloseTo(1080 / 842);
  });

  it("fits a wide page to the screen width", () => {
    const f = fitPageToScreen(1600, 400, 1920, 1080);
    expect(f.width).toBeCloseTo(1920);
    expect(f.height).toBeCloseTo(480);
  });

  it("never returns a zero or negative scale", () => {
    expect(fitPageToScreen(595, 842, 0, 0).scale).toBeGreaterThan(0);
  });
});

describe("loadSlideshowPrefs / saveSlideshowPrefs", () => {
  function memStorage(): Storage {
    const m = new Map<string, string>();
    return {
      get length() { return m.size; },
      clear: () => m.clear(),
      getItem: k => m.get(k) ?? null,
      key: i => [...m.keys()][i] ?? null,
      removeItem: k => { m.delete(k); },
      setItem: (k, v) => { m.set(k, String(v)); },
    };
  }

  it("returns the defaults when nothing is stored", () => {
    expect(loadSlideshowPrefs(memStorage())).toEqual(DEFAULT_SLIDESHOW_PREFS);
  });

  it("round-trips the background, mode, interval and loop", () => {
    const s = memStorage();
    const prefs = { background: "white" as const, timed: true, intervalSec: 8, loop: true };
    saveSlideshowPrefs(prefs, s);
    expect(loadSlideshowPrefs(s)).toEqual(prefs);
  });

  it("ignores corrupt stored data", () => {
    const s = memStorage();
    s.setItem("pdf-rider-slideshow", "{not json");
    expect(loadSlideshowPrefs(s)).toEqual(DEFAULT_SLIDESHOW_PREFS);
  });

  it("does not throw when storage is unavailable", () => {
    const broken = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } } as unknown as Storage;
    expect(loadSlideshowPrefs(broken)).toEqual(DEFAULT_SLIDESHOW_PREFS);
    expect(() => saveSlideshowPrefs(DEFAULT_SLIDESHOW_PREFS, broken)).not.toThrow();
  });
});

describe("SlideshowController — countdown", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("tells how long the current page stays up", () => {
    const c = new SlideshowController(6, 1, { timed: true, intervalSec: 5 });
    c.start();
    expect(c.remainingMs()).toBeNull(); // not drawn yet: the interval has not started
    c.pageShown(1);
    expect(c.remainingMs()).toBe(5000);
    vi.advanceTimersByTime(2000);
    expect(c.remainingMs()).toBe(3000);
  });

  it("has no countdown while paused, in manual mode or at the end", () => {
    const timed = new SlideshowController(2, 1, { timed: true, intervalSec: 5 });
    timed.start();
    timed.pageShown(1);
    timed.pause();
    expect(timed.remainingMs()).toBeNull();
    const manual = new SlideshowController(6, 1, { timed: false, intervalSec: 5 });
    manual.start();
    manual.pageShown(1);
    expect(manual.remainingMs()).toBeNull();
    timed.resume();
    timed.goTo(2);
    timed.pageShown(2);
    expect(timed.remainingMs()).toBeNull();
  });
});
