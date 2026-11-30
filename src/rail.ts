// Tool rail (direction C): a permanent column of tools on the left of the
// window. Every item calls an action that already exists (main.ts maps them).
// It is one tab stop: arrow keys, Home and End move between tools (roving
// tabindex), and the active tool carries aria-current.

import type { Translations } from "./i18n";
import {
  ICON_C_READ, ICON_FEAT_ANNOTATE, ICON_FEAT_SIGN, ICON_FEAT_PAGES, ICON_FEAT_SPLIT,
  ICON_FEAT_MERGE, ICON_FEAT_COMPRESS, ICON_FEAT_PRINT, ICON_SLIDESHOW, ICON_SETTINGS,
} from "./icons";

export const RAIL_TOOLS = [
  "read", "annotate", "sign", "pages", "split", "merge", "compress", "print", "present", "settings",
] as const;
export type RailTool = typeof RAIL_TOOLS[number];

const DEFS: Record<RailTool, { icon: string; label: keyof Translations; fallback: string }> = {
  read:     { icon: ICON_C_READ,        label: "railRead",            fallback: "Read" },
  annotate: { icon: ICON_FEAT_ANNOTATE, label: "btnAnnotate",         fallback: "Annotate" },
  sign:     { icon: ICON_FEAT_SIGN,     label: "railSign",     fallback: "Sign" },
  pages:    { icon: ICON_FEAT_PAGES,    label: "menuPages",           fallback: "Pages" },
  split:    { icon: ICON_FEAT_SPLIT,    label: "railSplit",    fallback: "Split" },
  merge:    { icon: ICON_FEAT_MERGE,    label: "railMerge",    fallback: "Merge" },
  compress: { icon: ICON_FEAT_COMPRESS, label: "railCompress", fallback: "Compress" },
  print:    { icon: ICON_FEAT_PRINT,    label: "railPrint",    fallback: "Print" },
  present:  { icon: ICON_SLIDESHOW,     label: "railPresent",         fallback: "Present" },
  settings: { icon: ICON_SETTINGS,      label: "menuSettings",        fallback: "Settings" },
};

/** Tools drawn after the flexible gap, at the bottom of the rail. */
const BOTTOM: readonly RailTool[] = ["present", "settings"];

export class ToolRail {
  private readonly buttons = new Map<RailTool, HTMLButtonElement>();
  private readonly handlers: ((tool: RailTool) => void)[] = [];
  private active: RailTool = "read";

  constructor(private readonly el: HTMLElement) {
    el.setAttribute("role", "toolbar");
    el.setAttribute("aria-orientation", "vertical");
    for (const tool of RAIL_TOOLS) {
      if (tool === BOTTOM[0]) {
        const grow = document.createElement("div");
        grow.className = "rail-grow";
        el.append(grow);
      }
      const def = DEFS[tool];
      const b = document.createElement("button");
      b.type = "button";
      b.className = "rail-tool";
      b.dataset["tool"] = tool;
      b.innerHTML = def.icon;
      const label = document.createElement("span");
      label.className = "rail-label";
      label.textContent = def.fallback;
      b.append(label);
      b.addEventListener("click", () => this.handlers.forEach(h => h(tool)));
      b.addEventListener("focus", () => this.setTabStop(tool));
      this.buttons.set(tool, b);
      el.append(b);
    }
    el.addEventListener("keydown", e => this.onKey(e));
    this.setActive("read");
  }

  onSelect(cb: (tool: RailTool) => void): void { this.handlers.push(cb); }

  applyTranslations(t: Partial<Translations>): void {
    for (const [tool, b] of this.buttons) {
      const v = t[DEFS[tool].label];
      if (typeof v === "string") b.querySelector(".rail-label")!.textContent = v;
    }
  }

  get current(): RailTool { return this.active; }

  setActive(tool: RailTool): void {
    this.active = tool;
    for (const [t, b] of this.buttons) {
      if (t === tool) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
      b.classList.toggle("on", t === tool);
    }
    this.setTabStop(tool);
  }

  /** Disables tools that need an open document (none on the welcome screen). */
  setEnabled(tool: RailTool, enabled: boolean): void {
    const b = this.buttons.get(tool);
    if (b) b.disabled = !enabled;
  }

  private setTabStop(tool: RailTool): void {
    for (const [t, b] of this.buttons) b.tabIndex = t === tool ? 0 : -1;
  }

  private onKey(e: KeyboardEvent): void {
    const order = RAIL_TOOLS.filter(t => !this.buttons.get(t)!.disabled);
    const cur = order.indexOf((document.activeElement as HTMLElement)?.dataset?.["tool"] as RailTool);
    let next: number;
    switch (e.key) {
      case "ArrowDown": next = (cur + 1) % order.length; break;
      case "ArrowUp":   next = (cur - 1 + order.length) % order.length; break;
      case "Home":      next = 0; break;
      case "End":       next = order.length - 1; break;
      default: return;
    }
    e.preventDefault();
    this.buttons.get(order[next])!.focus();
  }
}
