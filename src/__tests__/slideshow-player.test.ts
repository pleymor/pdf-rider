// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import indexHtml from "../../index.html?raw";

const fullscreen = vi.hoisted(() => ({ value: false, calls: [] as boolean[] }));

vi.mock("pdfjs-dist", () => ({ AnnotationMode: { ENABLE_STORAGE: 3 } }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    isFullscreen: async () => fullscreen.value,
    setFullscreen: async (v: boolean) => { fullscreen.calls.push(v); fullscreen.value = v; },
  }),
}));
vi.mock("../canvas-overlay", () => ({
  CanvasOverlay: class { syncToPage(): void {} },
}));

import { Slideshow, type SlideshowSource } from "../slideshow";
import type { SlideshowRequest } from "../slideshow-modal";

/** A 3-page document whose page renders finish when `finishRender` is called (or at once). */
function fakeDoc(opts: { slow?: boolean } = {}) {
  const pending: Array<() => void> = [];
  const doc = {
    numPages: 3,
    annotationStorage: { setValue: vi.fn() },
    getPage: async () => ({
      rotate: 0,
      getViewport: ({ scale }: { scale: number }) => ({ width: 100 * scale, height: 150 * scale }),
      getAnnotations: async () => [],
      render: () => ({
        promise: opts.slow ? new Promise<void>(r => pending.push(r)) : Promise.resolve(),
        cancel: () => {},
      }),
    }),
  };
  return { doc, finishRender: () => pending.splice(0).forEach(r => r()) };
}

function source(doc: unknown): SlideshowSource {
  return {
    doc: doc as SlideshowSource["doc"],
    rotation: 0,
    annotationsFor: () => [],
    formValues: new Map(),
  };
}

const req = (over: Partial<SlideshowRequest> = {}): SlideshowRequest =>
  ({ background: "black", timed: false, intervalSec: 5, loop: false, startPage: 1, ...over });

const flush = () => vi.advanceTimersByTimeAsync(0);
const counter = () => document.querySelector(".slideshow-counter")!.textContent;
const root = () => document.getElementById("slideshow")!;

function press(key: string, init: KeyboardEventInit = {}, target: EventTarget = document.body): KeyboardEvent {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
}

describe("Slideshow player", () => {
  let show: Slideshow;
  let viewerKeys: string[];
  const onViewerKey = (e: KeyboardEvent) => viewerKeys.push(e.key);

  beforeEach(() => {
    vi.useFakeTimers();
    fullscreen.value = false;
    fullscreen.calls = [];
    const parsed = new DOMParser().parseFromString(indexHtml, "text/html");
    document.body.innerHTML = "";
    document.body.appendChild(document.importNode(parsed.getElementById("slideshow")!, true));
    // jsdom has no canvas: a context that accepts the calls the player makes.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      { fillRect() {}, drawImage() {}, fillStyle: "" } as unknown as CanvasRenderingContext2D,
    );
    viewerKeys = [];
    document.addEventListener("keydown", onViewerKey); // stands for the viewer's shortcuts
    show = new Slideshow();
  });

  afterEach(async () => {
    await show.stop();
    document.removeEventListener("keydown", onViewerKey);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function start(r: Partial<SlideshowRequest> = {}, doc = fakeDoc().doc): Promise<void> {
    await show.start(source(doc), req(r));
    await flush();
  }

  it("goes full screen on a visible slideshow, on the chosen background", async () => {
    await start({ background: "white", startPage: 2 });
    expect(root().classList.contains("hidden")).toBe(false);
    expect(root().classList.contains("bg-white")).toBe(true);
    expect(fullscreen.calls).toEqual([true]);
    expect(counter()).toBe("2 / 3");
  });

  it("moves with the navigation keys, and the viewer's shortcuts never see them", async () => {
    await start();
    const e = press("ArrowRight");
    expect(e.defaultPrevented).toBe(true);
    expect(counter()).toBe("2 / 3");
    press("End");
    expect(counter()).toBe("3 / 3");
    press("PageUp");
    press("Home");
    expect(counter()).toBe("1 / 3");
    expect(viewerKeys).toEqual([]);
  });

  it("swallows F5 and Ctrl shortcuts without acting on them", async () => {
    await start();
    expect(press("F5").defaultPrevented).toBe(true);
    expect(press("p", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(counter()).toBe("1 / 3");
    expect(viewerKeys).toEqual([]);
  });

  it("leaves Alt shortcuts and Tab to the system", async () => {
    await start();
    expect(press("F4", { altKey: true }).defaultPrevented).toBe(false);
    expect(press("Tab").defaultPrevented).toBe(false);
    expect(root().classList.contains("hidden")).toBe(false);
  });

  it("lets Space activate a bar button reached with Tab instead of turning the page", async () => {
    await start();
    const exitBtn = document.querySelector<HTMLButtonElement>(".slideshow-btn[data-action='exit']")!;
    const e = press(" ", {}, exitBtn);
    expect(e.defaultPrevented).toBe(false);
    expect(counter()).toBe("1 / 3");
  });

  it("a click on the page goes forward; a bar button does only its own action", async () => {
    await start({ startPage: 2 });
    document.querySelector<HTMLElement>(".slideshow-stage")!.click();
    expect(counter()).toBe("3 / 3");
    document.querySelector<HTMLButtonElement>(".slideshow-btn[data-action='prev']")!.click();
    expect(counter()).toBe("2 / 3");
  });

  it("Escape leaves, restores the window and reports the last page; keys reach the viewer again", async () => {
    const exits: number[] = [];
    show.onExit(p => exits.push(p));
    await start({ startPage: 3 });
    press("Escape");
    await flush();
    expect(root().classList.contains("hidden")).toBe(true);
    expect(fullscreen.calls).toEqual([true, false]);
    expect(exits).toEqual([3]);
    press("ArrowRight");
    expect(viewerKeys).toEqual(["ArrowRight"]);
  });

  it("keeps a window that was already full screen full screen on exit", async () => {
    fullscreen.value = true;
    await start();
    press("Escape");
    await flush();
    expect(fullscreen.calls).toEqual([]);
  });

  it("timed mode: the interval starts once the page is drawn, not when its number changes", async () => {
    const { doc, finishRender } = fakeDoc({ slow: true });
    await start({ timed: true, intervalSec: 1 }, doc);
    await vi.advanceTimersByTimeAsync(3000);
    expect(counter()).toBe("1 / 3"); // page 1 still drawing
    finishRender();
    await flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(counter()).toBe("2 / 3");
    await vi.advanceTimersByTimeAsync(3000);
    expect(counter()).toBe("2 / 3"); // page 2 still drawing: not skipped
    finishRender();
    await flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(counter()).toBe("3 / 3 · End of the document");
  });

  it("timed mode moves past a page that fails to render", async () => {
    const { doc } = fakeDoc();
    const getPage = doc.getPage;
    doc.getPage = async () => {
      const page = await getPage();
      return { ...page, render: () => ({ promise: Promise.reject(new Error("bad page")), cancel: () => {} }) };
    };
    await start({ timed: true, intervalSec: 1 }, doc);
    await vi.advanceTimersByTimeAsync(1000);
    expect(counter()).toBe("2 / 3");
  });

  it("timed mode moves past a page that cannot be loaded", async () => {
    const { doc } = fakeDoc();
    doc.getPage = () => Promise.reject(new Error("missing page"));
    await start({ timed: true, intervalSec: 1 }, doc);
    await vi.advanceTimersByTimeAsync(1000);
    expect(counter()).toBe("2 / 3");
  });

  it("P pauses and resumes timed mode", async () => {
    await start({ timed: true, intervalSec: 1 });
    press("p");
    await vi.advanceTimersByTimeAsync(5000);
    expect(counter()).toBe("1 / 3");
    press("p");
    await flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(counter()).toBe("2 / 3");
  });
});
