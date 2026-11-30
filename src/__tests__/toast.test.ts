// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Toaster, runOrReport } from "../toast";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

describe("Toaster", () => {
  let toaster: Toaster;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = `<div id="toast" class="toast hidden"></div>`;
    toaster = new Toaster($("#toast"));
  });
  afterEach(() => vi.useRealTimers());

  const visible = () => !$("#toast").classList.contains("hidden");

  it("announces success politely and hides it after 3 s", () => {
    toaster.show({ message: "Saved." });
    expect(visible()).toBe(true);
    expect($("#toast").getAttribute("role")).toBe("status");
    vi.advanceTimersByTime(2999);
    expect(visible()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(visible()).toBe(false);
  });

  it("announces errors as alerts and keeps them 15 s", () => {
    toaster.show({ message: "Save failed", error: true });
    expect($("#toast").getAttribute("role")).toBe("alert");
    expect($("#toast").classList.contains("err")).toBe(true);
    vi.advanceTimersByTime(14999);
    expect(visible()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(visible()).toBe(false);
  });

  it("dismisses an error with a click on it", () => {
    toaster.show({ message: "Save failed", error: true });
    $(".toast-msg").click();
    expect(visible()).toBe(false);
  });

  it("shows a bold lead before the message", () => {
    toaster.show({ lead: "Saved.", message: "report.pdf" });
    expect($(".toast-msg b").textContent).toBe("Saved.");
    expect($(".toast-msg").textContent).toBe("Saved. report.pdf");
  });

  it("runs the action and closes", () => {
    const run = vi.fn();
    toaster.show({ message: "x", action: { label: "Show in folder", run } });
    const act = $<HTMLButtonElement>(".toast-act");
    expect(act.textContent).toBe("Show in folder");
    act.click();
    expect(run).toHaveBeenCalledOnce();
    expect(visible()).toBe(false);
  });

  it("leaves time to reach the action of a success toast", () => {
    toaster.show({ message: "x", action: { label: "Go", run: () => {} } });
    vi.advanceTimersByTime(5999);
    expect(visible()).toBe(true);
  });

  it("closes with its labelled close button", () => {
    toaster.setLabels({ dismiss: "Fermer" });
    toaster.show({ message: "x" });
    const x = $<HTMLButtonElement>(".toast-x");
    expect(x.getAttribute("aria-label")).toBe("Fermer");
    x.click();
    expect(visible()).toBe(false);
  });

  it("restarts the timer for a new toast instead of letting the old one hide it", () => {
    toaster.show({ message: "a", error: true });
    vi.advanceTimersByTime(14000);
    toaster.show({ message: "b" });
    vi.advanceTimersByTime(2000);
    expect(visible()).toBe(true);
    expect($(".toast-msg").textContent).toBe("b");
  });
});

describe("runOrReport", () => {
  it("reports a failed toast action instead of dropping it", async () => {
    const reported: string[] = [];
    await runOrReport(() => Promise.reject("File not found: C:\\x.pdf"), m => reported.push(m));
    expect(reported).toEqual(["File not found: C:\\x.pdf"]);
  });

  it("stays quiet when the action works", async () => {
    const reported: string[] = [];
    await runOrReport(() => Promise.resolve(), m => reported.push(m));
    expect(reported).toEqual([]);
  });
});
