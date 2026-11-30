import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// Direction C ("Rider") colour tokens, checked in both themes: every token the
// components use must exist, and the pairs the design relies on must keep
// WCAG AA contrast (4.5:1 for text, 3:1 for focus rings and outlines).

const ROOT = resolve(__dirname, "../..");
// Read from disk: Vitest hands `?raw` CSS imports over empty.
const css = readFileSync(resolve(ROOT, "src/styles/app.css"), "utf8");
const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");

/** The custom properties declared in the first rule whose selector list matches. */
function block(selector: RegExp): Map<string, string> {
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m; (m = re.exec(rules)); ) {
    if (!selector.test(m[1].trim())) continue;
    const vars = new Map<string, string>();
    for (const d of m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) vars.set(d[1], d[2].trim());
    return vars;
  }
  throw new Error(`no rule matching ${selector}`);
}

const light = block(/^:root,\s*:root\[data-theme="light"\]$/);
const dark = block(/^:root\[data-theme="dark"\]$/);

function rgb(value: string): [number, number, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  throw new Error(`not an opaque hex colour: ${value}`);
}

function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(theme: Map<string, string>, fg: string, bg: string): number {
  const a = luminance(rgb(theme.get(fg)!));
  const b = luminance(rgb(theme.get(bg)!));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const TOKENS = [
  "--font-ui", "--font-display",
  "--frame", "--frame-raised", "--frame-text", "--frame-muted", "--brand-on-frame",
  "--brand", "--brand-hover", "--on-brand", "--brand-text", "--brand-tint",
  "--canvas", "--surface", "--viewer", "--text", "--muted", "--stroke", "--stroke-strong",
  "--danger", "--success", "--scrim", "--focus", "--shadow-sheet", "--shadow-page", "--shadow-flyout",
];

describe("theme tokens", () => {
  it.each([["light", light], ["dark", dark]] as const)("%s theme defines every C token", (_name, theme) => {
    const missing = TOKENS.filter(t => !theme.has(t) && !light.has(t));
    expect(missing).toEqual([]);
  });

  it.each([["light", light], ["dark", dark]] as const)("%s theme keeps text contrast at AA", (_name, theme) => {
    const pairs: [string, string][] = [
      ["--text", "--surface"],
      ["--text", "--canvas"],
      ["--muted", "--surface"],
      ["--muted", "--canvas"],
      ["--on-brand", "--brand"],
      ["--danger", "--surface"],
      ["--frame-text", "--frame"],
      ["--frame-muted", "--frame"],
      ["--brand-on-frame", "--frame"],
    ];
    for (const [fg, bg] of pairs) {
      expect(contrast(theme, fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each([["light", light], ["dark", dark]] as const)("%s theme keeps focus and selection outlines at 3:1", (_name, theme) => {
    expect(contrast(theme, "--focus", "--surface")).toBeGreaterThanOrEqual(3);
    expect(contrast(theme, "--focus", "--canvas")).toBeGreaterThanOrEqual(3);
    expect(contrast(theme, "--brand", "--surface")).toBeGreaterThanOrEqual(3);
  });

  it("keeps crimson apart from the destructive red", () => {
    expect(light.get("--brand")).not.toBe(light.get("--danger"));
    expect(dark.get("--brand")).not.toBe(dark.get("--danger"));
  });

  it("sets a 14 px Segoe UI base", () => {
    expect(css).toMatch(/body\s*\{[^}]*font-size:\s*14px/);
    expect(light.get("--font-ui")).toMatch(/Segoe UI Variable/);
  });

  it("gives way to system colours in Windows high-contrast mode", () => {
    expect(css).toMatch(/@media\s*\(forced-colors:\s*active\)/);
  });
});

describe("display font", () => {
  it("loads Bricolage Grotesque from the app with a Latin unicode-range", () => {
    const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(m => m[1]);
    const bricolage = faces.filter(f => /Bricolage Grotesque/.test(f));
    expect(bricolage.length).toBe(2);
    for (const face of bricolage) {
      expect(face).toMatch(/unicode-range/);
      const url = /url\("\/fonts\/([\w.-]+)"\)/.exec(face)?.[1];
      expect(url, "font url").toBeTruthy();
      expect(existsSync(resolve(ROOT, "public/fonts", url!))).toBe(true);
    }
    expect(light.get("--font-display")).toMatch(/^"Bricolage Grotesque"/);
  });

  it("ships the SIL Open Font License with the font", () => {
    const ofl = readFileSync(resolve(ROOT, "public/fonts/OFL.txt"), "utf8");
    expect(ofl).toMatch(/SIL OPEN FONT LICENSE Version 1\.1/i);
  });
});
