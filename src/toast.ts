// Toasts (direction C): success on the frame colour, errors on the surface
// with a danger border. Success is a polite status that hides after 3 s
// (6 s when it offers an action); errors are alerts that stay 15 s or until
// clicked. Each toast has an optional action and a close button.

import { ICON_C_SUCCESS, ICON_C_ERROR, ICON_C_CLOSE } from "./icons";
import { errorText } from "./print-errors";

export interface ToastOptions {
  message: string;
  /** Bold first words, e.g. "Saved." */
  lead?: string;
  error?: boolean;
  action?: { label: string; run: () => void };
}

export class Toaster {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private labels = { dismiss: "Dismiss" };

  constructor(private readonly el: HTMLElement) {}

  setLabels(l: { dismiss?: string }): void {
    if (l.dismiss) this.labels.dismiss = l.dismiss;
  }

  show(o: ToastOptions): void {
    const el = this.el;
    el.className = `toast${o.error ? " err" : ""}`;
    el.setAttribute("role", o.error ? "alert" : "status");
    el.setAttribute("aria-live", o.error ? "assertive" : "polite");

    const icon = document.createElement("span");
    icon.className = "toast-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = o.error ? ICON_C_ERROR : ICON_C_SUCCESS;

    const msg = document.createElement("span");
    msg.className = "toast-msg";
    if (o.lead) {
      const b = document.createElement("b");
      b.textContent = o.lead;
      msg.append(b, " ");
    }
    msg.append(o.message);
    // Errors stay long enough to be read and can be dismissed with a click.
    if (o.error) msg.addEventListener("click", () => this.hide());

    const parts: HTMLElement[] = [icon, msg];
    if (o.action) {
      const act = document.createElement("button");
      act.type = "button";
      act.className = "toast-act";
      act.textContent = o.action.label;
      const run = o.action.run;
      act.addEventListener("click", () => { this.hide(); run(); });
      parts.push(act);
    }
    const x = document.createElement("button");
    x.type = "button";
    x.className = "toast-x";
    x.innerHTML = ICON_C_CLOSE;
    x.title = this.labels.dismiss;
    x.setAttribute("aria-label", this.labels.dismiss);
    x.addEventListener("click", () => this.hide());
    parts.push(x);
    el.replaceChildren(...parts);

    // A new toast restarts the timer instead of being hidden by an older one.
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.hide(), o.error ? 15000 : o.action ? 6000 : 3000);
  }

  hide(): void {
    clearTimeout(this.timer);
    this.el.classList.add("hidden");
  }
}

/** Runs a toast action and reports its failure (as text) instead of dropping it. */
export async function runOrReport(task: () => Promise<unknown>, report: (message: string) => void): Promise<void> {
  try {
    await task();
  } catch (err) {
    report(errorText(err));
  }
}
