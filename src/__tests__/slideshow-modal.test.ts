// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import indexHtml from "../../index.html?raw";
import { SlideshowModal, type SlideshowRequest } from "../slideshow-modal";
import { DEFAULT_SLIDESHOW_PREFS, loadSlideshowPrefs, saveSlideshowPrefs } from "../slideshow-state";

/** The dialog's markup, taken from index.html so the test follows the real page. */
function mountDialog(): void {
  const doc = new DOMParser().parseFromString(indexHtml, "text/html");
  document.body.innerHTML = "";
  document.body.appendChild(document.importNode(doc.getElementById("slideshow-modal")!, true));
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const radio = (name: string, value: string) => $<HTMLInputElement>(`input[name='${name}'][value='${value}']`);

function submit(): void {
  $<HTMLFormElement>("#slideshow-form").dispatchEvent(new Event("submit", { cancelable: true }));
}

describe("SlideshowModal", () => {
  let modal: SlideshowModal;
  let requests: SlideshowRequest[];

  beforeEach(() => {
    localStorage.clear();
    mountDialog();
    modal = new SlideshowModal();
    requests = [];
    modal.onConfirm(r => requests.push(r));
  });

  it("opens with the defaults and the requested start", () => {
    modal.open(4, "current");
    expect(modal.isOpen()).toBe(true);
    expect(radio("slideshow-start", "current").checked).toBe(true);
    expect(radio("slideshow-bg", "black").checked).toBe(true);
    expect(radio("slideshow-mode", "manual").checked).toBe(true);
    expect($<HTMLInputElement>("#slideshow-interval").value).toBe("5");
    expect($<HTMLInputElement>("#slideshow-loop").checked).toBe(false);
    expect($("#slideshow-from-current").textContent).toBe("Current page (4)");
  });

  it("starts from page 1 or from the current page", () => {
    modal.open(4, "first");
    submit();
    modal.open(4, "current");
    submit();
    expect(requests.map(r => r.startPage)).toEqual([1, 4]);
    expect(modal.isOpen()).toBe(false);
  });

  it("disables loop in manual mode and enables it in timed mode", () => {
    modal.open(1, "first");
    const loop = $<HTMLInputElement>("#slideshow-loop");
    expect(loop.disabled).toBe(true);
    radio("slideshow-mode", "timed").checked = true;
    radio("slideshow-mode", "timed").dispatchEvent(new Event("change"));
    expect(loop.disabled).toBe(false);
  });

  it("focusing the interval selects timed mode", () => {
    modal.open(1, "first");
    $<HTMLInputElement>("#slideshow-interval").dispatchEvent(new Event("focus"));
    expect(radio("slideshow-mode", "timed").checked).toBe(true);
  });

  it("sends and remembers the chosen background, interval and loop", () => {
    modal.open(1, "first");
    radio("slideshow-bg", "white").checked = true;
    radio("slideshow-mode", "timed").checked = true;
    $<HTMLInputElement>("#slideshow-interval").value = "12";
    $<HTMLInputElement>("#slideshow-loop").checked = true;
    submit();
    expect(requests[0]).toEqual({ background: "white", timed: true, intervalSec: 12, loop: true, startPage: 1 });
    expect(loadSlideshowPrefs()).toEqual({ background: "white", timed: true, intervalSec: 12, loop: true });
  });

  it("reopens with the remembered choices", () => {
    saveSlideshowPrefs({ background: "white", timed: true, intervalSec: 30, loop: true });
    modal.open(2, "first");
    expect(radio("slideshow-bg", "white").checked).toBe(true);
    expect(radio("slideshow-mode", "timed").checked).toBe(true);
    expect($<HTMLInputElement>("#slideshow-interval").value).toBe("30");
    expect($<HTMLInputElement>("#slideshow-loop").checked).toBe(true);
  });

  it("falls back to the default interval for an empty or invalid entry, and clamps it", () => {
    modal.open(1, "first");
    radio("slideshow-mode", "timed").checked = true;
    $<HTMLInputElement>("#slideshow-interval").value = "";
    submit();
    modal.open(1, "first");
    $<HTMLInputElement>("#slideshow-interval").value = "99999";
    submit();
    expect(requests.map(r => r.intervalSec)).toEqual([DEFAULT_SLIDESHOW_PREFS.intervalSec, 3600]);
  });

  it("cancel and Escape close without starting", () => {
    modal.open(1, "first");
    $("#slideshow-cancel-btn").click();
    expect(modal.isOpen()).toBe(false);
    modal.open(1, "first");
    $("#slideshow-modal").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(modal.isOpen()).toBe(false);
    expect(requests).toEqual([]);
  });
});
