#!/usr/bin/env node
// End-to-end check that the signature pad follows the hand.
//
// Draws known shapes (a tight loop, a sharp zigzag, a small circle, a fast
// handwriting-like path) on the real Sign sheet in Chromium with real pointer
// events, then measures the ink against the input path on the pad and in the
// PNG that "Place on page" emits. With --stage stamp it measures the PDFs that
// the Rust writer stamped from those PNGs (see `npm run e2e:signature`).
//
//   node e2e/signature.e2e.mjs --out DIR [--stage draw|stamp] [--dpr 1.5]
//
// Exit code 1 when a shape deviates beyond the tolerances below.
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { resolve, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const out = resolve(arg("out", join(root, "e2e", "out")));
const stage = arg("stage", "draw");
const dpr = Number(arg("dpr", "1.5"));
mkdirSync(out, { recursive: true });

/** Tolerances, in pad CSS px. */
const MAX_MISS = 1.5;   // every point of the input path has ink this close
// No ink farther than this from the path: half the nib (it scales with the
// pad, see PEN_REFERENCE_PAD_WIDTH in src/signature-ink.ts) + 1.5 px.
let MAX_STRAY = 3.5;
const strayFor = (padW) => (4.6 * (padW / 410)) / 2 + 1.5;
/**
 * Grey edge pixels per solid ink pixel allowed at 2304 dpi. Calibrated on the
 * four shapes: the vector stamp measures 0.03-0.04, the same strokes stamped
 * as a 3x PNG 0.07-0.11 (blurred by the enlargement).
 */
const MAX_SOFTNESS = 0.055;

// ── Shapes (pad CSS px, origin = shape centre) ───────────────────────────────

const resample = (pts, step) => {
  const res = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / step));
    for (let s = 1; s <= n; s++) res.push([ax + ((bx - ax) * s) / n, ay + ((by - ay) * s) / n]);
  }
  return res;
};
const curve = (f, t0, t1, n) => Array.from({ length: n + 1 }, (_, i) => f(t0 + ((t1 - t0) * i) / n));

const SHAPES = {
  // Two cursive "e"-like loops (prolate cycloid), each about 12 px across.
  "tight-loop": curve((t) => [3 * t - 6 * Math.sin(t) - 18, -6 * Math.cos(t)], 0, 4 * Math.PI, 160),
  // Sharp zigzag: 6 teeth, 10 px apart, 24 px tall, sampled every 2 px.
  "zigzag": resample(Array.from({ length: 13 }, (_, i) => [-60 + i * 10, i % 2 ? -12 : 12]), 2),
  // Small closed circle, radius 8 px.
  "small-circle": curve((t) => [8 * Math.cos(t), 8 * Math.sin(t)], 0, 2 * Math.PI, 60),
  // Fast handwriting: wide loops, a cusp and a sharp V, sampled every ~4 px
  // like a quick mouse stroke.
  "handwriting": resample([
    ...curve((t) => [5 * t - 12 * Math.sin(t) - 90, -14 * Math.cos(t) + 4], 0, 6 * Math.PI, 90),
    [10, 30], [24, -24], [38, 30], [60, -10],
  ], 4),
};

// ── Run ──────────────────────────────────────────────────────────────────────

const server = await createServer({ root, configFile: join(root, "vite.config.ts"), server: { port: 5199, strictPort: false }, logLevel: "error" });
await server.listen();
const base = server.resolvedUrls.local[0];

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: dpr });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.error("page error:", e.message));
await page.route("**/__stamp/**", (route) => {
  const f = join(out, decodeURIComponent(new URL(route.request().url()).pathname.split("/__stamp/")[1]));
  route.fulfill({ status: 200, contentType: "application/pdf", body: readFileSync(f) });
});
await page.goto(`${base}e2e/signature-harness.html`);
await page.waitForFunction(() => window.sigHarness?.ready);

const savePng = (name, dataUrl) => writeFileSync(join(out, name), Buffer.from(dataUrl.split(",")[1], "base64"));

/** Draw the input path (red, 0.6 px) over an image of the ink for the evidence files. */
async function overlay(dataUrl, path, padW, padH) {
  return page.evaluate(async ({ dataUrl, path, padW, padH }) => {
    const img = new Image();
    await new Promise((ok) => { img.onload = ok; img.src = dataUrl; });
    const scale = 4;
    const c = document.createElement("canvas");
    c.width = padW * scale; c.height = padH * scale;
    const g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingEnabled = false;
    g.drawImage(img, 0, 0, c.width, c.height);
    g.strokeStyle = "rgba(230,0,0,.9)"; g.lineWidth = 1.2; g.beginPath();
    path.forEach(([x, y], i) => (i ? g.lineTo(x * scale, y * scale) : g.moveTo(x * scale, y * scale)));
    g.stroke();
    return c.toDataURL("image/png");
  }, { dataUrl, path, padW, padH });
}

const results = [];
// A check may carry a looser miss tolerance when one rendered pixel is wider
// than MAX_MISS pad px (a small stamp rendered at screen resolution).
const fail = (r) => r.miss > (r.missTol ?? MAX_MISS) || r.stray > MAX_STRAY;
const fmt = (r) => `miss ${r.miss.toFixed(2)} px, stray ${r.stray.toFixed(2)} px${fail(r) ? "  ✗" : "  ✓"}`;

if (stage === "draw") {
  const stamps = [];
  let padSize = null;
  for (const [name, shape] of Object.entries(SHAPES)) {
    await page.evaluate(() => { window.sigHarness.placed = null; window.sigHarness.open(); });
    const pad = await page.evaluate(() => window.sigHarness.padRect());
    padSize = { w: pad.w, h: pad.h };
    MAX_STRAY = strayFor(pad.w);
    const cx = pad.w / 2, cy = pad.h / 2 - 10;
    const path = shape.map(([x, y]) => [x + cx, y + cy]);

    await page.mouse.move(pad.x + path[0][0], pad.y + path[0][1]);
    await page.mouse.down();
    for (const [x, y] of path.slice(1)) await page.mouse.move(pad.x + x, pad.y + y);
    await page.mouse.up();
    await page.waitForTimeout(50);

    const onPad = await page.evaluate((p) => window.sigHarness.measurePad(p), path);
    const padImg = await page.evaluate(() => window.sigHarness.padPng());
    savePng(`${name}-pad.png`, await overlay(padImg, path, pad.w, pad.h));

    await page.click("#sig-place-btn");
    const placed = await page.evaluate((p) => window.sigHarness.measurePlaced(p), path);
    const b64 = await page.evaluate(() => window.sigHarness.placed);
    writeFileSync(join(out, `${name}-placed.png`), Buffer.from(b64, "base64"));
    savePng(`${name}-placed-overlay.png`, await overlay(`data:image/png;base64,${b64}`, path, pad.w, pad.h));

    const size = await page.evaluate(([w, h]) => window.sigHarness.stampSize(w, h), [placed.w, placed.h]);
    const vector = await page.evaluate(() => window.sigHarness.placedVector);
    if (!vector) throw new Error(`${name}: a drawn signature must be placed with its vector geometry`);
    stamps.push({ name, png: `${name}-placed.png`, pdf: `${name}-stamped.pdf`, x: 40, y: 40, ...size, vector });

    results.push({ name, surface: "pad", ...onPad });
    results.push({ name, surface: "placed PNG", ...placed });
    console.log(`${name.padEnd(13)} pad ${onPad.w}×${onPad.h}: ${fmt(onPad)}`);
    console.log(`${"".padEnd(13)} placed PNG ${placed.w}×${placed.h}: ${fmt(placed)}`);
  }
  writeFileSync(join(out, "stamp.json"), JSON.stringify({ pad: padSize, stamps }, null, 2));

  // Whole-pixel input: a mouse reports integer CSS px (at 100 % scaling), so a
  // slow, gentle stroke arrives as a pixel staircase. The pad must draw the
  // hand's smooth curve, not the steps: its total turning stays close to the
  // ideal wave's, and its ink stays on the path.
  {
    await page.evaluate(() => { window.sigHarness.placed = null; window.sigHarness.open(); });
    const pad = await page.evaluate(() => window.sigHarness.padRect());
    const ox = Math.round(pad.x), oy = Math.round(pad.y);
    const ideal = Array.from({ length: 90 }, (_, i) => { const x = i * 1.7; return [x + 120 + (pad.x - ox), 18 * Math.sin(x / 30) + 0.1 * x + 80 + (pad.y - oy)]; });
    const steps = ideal.map(([x, y]) => [Math.round(ox + x), Math.round(oy + y)]);
    await page.mouse.move(...steps[0]);
    await page.mouse.down();
    for (const p of steps.slice(1)) await page.mouse.move(...p);
    await page.mouse.up();
    await page.waitForTimeout(50);
    const drawn = await page.evaluate(() => window.sigHarness.lastStrokeTurning());
    const smooth = await page.evaluate((p) => window.sigHarness.turning(p), ideal);
    const r = { name: "pixel-steps", surface: "pad", ...(await page.evaluate((p) => window.sigHarness.measurePad(p), ideal)), turning: drawn, idealTurning: smooth };
    savePng(`pixel-steps-pad.png`, await overlay(await page.evaluate(() => window.sigHarness.padPng()), ideal, pad.w, pad.h));
    if (drawn > smooth * 1.6) r.stray = Math.max(r.stray, 99);
    results.push(r);
    console.log(`${"pixel steps".padEnd(13)} pad: turning ${drawn.toFixed(2)} rad (ideal ${smooth.toFixed(2)}, max ${(smooth * 1.6).toFixed(2)}), ${fmt(r)}`);
  }

  // The Sign sheet opens wide and resizes from its left edge; a signature on
  // the pad is scaled with it, and the width is remembered.
  {
    await page.evaluate(() => { localStorage.removeItem("pdf-rider-sign-sheet-width"); window.sigHarness.open(); });
    const before = await page.evaluate(() => window.sigHarness.padRect());
    const path = SHAPES["tight-loop"].map(([x, y]) => [x + before.w / 2, y + before.h / 2 - 10]);
    await page.mouse.move(before.x + path[0][0], before.y + path[0][1]);
    await page.mouse.down();
    for (const [x, y] of path.slice(1)) await page.mouse.move(before.x + x, before.y + y);
    await page.mouse.up();
    const h = await page.locator("#sig-resize").boundingBox();
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2 + 200, h.y + h.height / 2, { steps: 5 }); // drag right: narrower
    await page.mouse.up();
    await page.waitForTimeout(100);
    const after = await page.evaluate(() => window.sigHarness.padRect());
    const k = after.w / before.w;
    const scaled = path.map(([x, y]) => [x * k, y * (after.h / before.h)]);
    const m = await page.evaluate((p) => window.sigHarness.measurePad(p), scaled);
    const remembered = await page.evaluate(() => Number(localStorage.getItem("pdf-rider-sign-sheet-width")));
    const sheetW = await page.evaluate(() => document.getElementById("signature-modal").getBoundingClientRect().width);
    const tol = MAX_STRAY; MAX_STRAY = strayFor(after.w);
    const ok = before.w > after.w + 150 && Math.abs(remembered - sheetW) < 1 && Math.abs(after.w / after.h - before.w / before.h) < 0.02;
    const r = { name: "resize", surface: "pad", ...m, stray: ok ? m.stray : 99, before: [before.w, before.h], after: [after.w, after.h], remembered };
    results.push(r);
    console.log(`${"resize".padEnd(13)} pad ${before.w.toFixed(0)}×${before.h.toFixed(0)} → ${after.w.toFixed(0)}×${after.h.toFixed(0)}, width kept ${remembered}: ${fmt(r)}`);
    MAX_STRAY = tol;
    // Back to the default width for the checks that follow.
    await page.evaluate(() => localStorage.removeItem("pdf-rider-sign-sheet-width"));
    await page.focus("#sig-resize");
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft"); // 560 + 5 × 40 = 760
    await page.evaluate(() => localStorage.removeItem("pdf-rider-sign-sheet-width"));
  }

  // Reopening the sheet after placing a signature starts from an empty pad.
  {
    await page.evaluate(() => window.sigHarness.open());
    const ink = await page.evaluate(() => window.sigHarness.measurePad([[0, 0], [1, 1]]).inkPixels);
    const r = { name: "reopen", surface: "pad", miss: 0, stray: ink ? 99 : 0, inkPixels: ink };
    results.push(r);
    console.log(`${"reopen".padEnd(13)} pad empty: ${ink === 0} (${ink} ink px)${fail(r) ? "  ✗" : "  ✓"}`);
  }

  // Coalesced pointer events: Windows (WebView2) hands a fast stroke over as
  // one pointermove per frame, with the intermediate points only in
  // getCoalescedEvents(). Replay the zigzag that way.
  {
    await page.evaluate(() => window.sigHarness.open());
    const pad = await page.evaluate(() => window.sigHarness.padRect());
    const path = SHAPES.zigzag.map(([x, y]) => [x + pad.w / 2, y + pad.h / 2 - 10]);
    await page.evaluate(({ path, pad }) => {
      const cv = document.getElementById("signature-canvas");
      const ev = (type, [x, y], extra = {}) => new PointerEvent(type, {
        pointerId: 1, pointerType: "mouse", isPrimary: true, bubbles: true, cancelable: true,
        clientX: pad.x + x, clientY: pad.y + y, buttons: type === "pointerup" ? 0 : 1, pressure: 0.5, ...extra,
      });
      cv.dispatchEvent(ev("pointerdown", path[0]));
      // One frame every 8 input points: only the last one is the event itself.
      for (let i = 1; i < path.length; i += 8) {
        const batch = path.slice(i, i + 8);
        const coalesced = batch.map((p) => ev("pointermove", p));
        cv.dispatchEvent(ev("pointermove", batch[batch.length - 1], { coalescedEvents: coalesced }));
      }
      cv.dispatchEvent(ev("pointerup", path[path.length - 1]));
    }, { path, pad });
    await page.waitForTimeout(50);
    const r = await page.evaluate((p) => window.sigHarness.measurePad(p), path);
    savePng(`coalesced-zigzag-pad.png`, await overlay(await page.evaluate(() => window.sigHarness.padPng()), path, pad.w, pad.h));
    results.push({ name: "coalesced-zigzag", surface: "pad", ...r });
    console.log(`${"coalesced".padEnd(13)} pad: ${fmt(r)}`);
  }

  // A signature saved by an earlier version (410 × 188 PNG) is placed exactly
  // as saved, at a size that keeps its proportions.
  {
    const legacy = await page.evaluate(() => { const u = window.sigHarness.addLegacySaved(); window.sigHarness.placed = null; window.sigHarness.open(); return u; });
    // The newest saved signature is listed first; pick the legacy one by its image.
    await page.evaluate((u) => {
      const card = [...document.querySelectorAll(".sig-saved-card[data-sig-id]")].find((c) => c.querySelector("img")?.src === u);
      card.click();
    }, legacy);
    await page.waitForTimeout(100);
    await page.click("#sig-place-btn");
    const placed = await page.evaluate(() => window.sigHarness.placed);
    const size = await page.evaluate(() => window.sigHarness.stampSize(410, 188));
    const same = placed === legacy.split(",")[1];
    const ratioOk = Math.abs(size.width / size.height - 410 / 188) < 0.01;
    const r = { name: "legacy-saved", surface: "placed PNG", miss: same ? 0 : 99, stray: ratioOk ? 0 : 99, unchanged: same, stampSize: size };
    results.push(r);
    console.log(`${"legacy saved".padEnd(13)} placed unchanged: ${same}, stamp ${size.width.toFixed(1)}×${size.height.toFixed(1)} pt (aspect kept: ${ratioOk})${fail(r) ? "  ✗" : "  ✓"}`);
  }
} else {
  const { pad, stamps } = JSON.parse(readFileSync(join(out, "stamp.json"), "utf8"));
  MAX_STRAY = strayFor(pad.w);
  await page.evaluate(() => window.sigHarness.padRect());
  for (const s of stamps) {
    if (!existsSync(join(out, s.pdf))) throw new Error(`missing ${s.pdf}: run the Rust stamp step first`);
    const path = SHAPES[s.name].map(([x, y]) => [x + pad.w / 2, y + pad.h / 2 - 10]);
    for (const pxPerPt of [2, 8, 32]) {
      const r = await page.evaluate(({ url, box, path, pxPerPt }) => window.sigHarness.measureStamp(url, box, path, pxPerPt),
        { url: `/__stamp/${s.pdf}`, box: s, path, pxPerPt });
      savePng(`${s.name}-stamped-x${pxPerPt}.png`, r.png);
      delete r.png;
      // One rendered pixel, in pad CSS px: the finest the measure can resolve.
      const renderPx = 1 / (pxPerPt * (s.width / pad.w));
      results.push({ name: s.name, surface: `stamped PDF ${pxPerPt * 72} dpi`, box: [s.width, s.height], ...r, missTol: Math.max(MAX_MISS, renderPx) });
      // Zoomed in (2304 dpi), a vector signature keeps crisp edges.
      if (pxPerPt === 32 && r.softness > MAX_SOFTNESS) results[results.length - 1].stray = 99;
      const last = results[results.length - 1];
      console.log(`${s.name.padEnd(13)} stamped ${s.width.toFixed(0)}×${s.height.toFixed(0)} pt @${pxPerPt * 72} dpi (miss ≤ ${last.missTol.toFixed(2)}): ${fmt(last)}, edge softness ${r.softness.toFixed(3)}`);
    }
  }
}

writeFileSync(join(out, `results-${stage}.json`), JSON.stringify({ dpr, MAX_MISS, MAX_STRAY, results }, null, 2));
await browser.close();
await server.close();
const failed = results.filter(fail);
console.log(failed.length ? `\nFAIL: ${failed.length} of ${results.length} checks beyond tolerance (miss ≤ ${MAX_MISS}, stray ≤ ${MAX_STRAY} px)` : `\nPASS: ${results.length} checks`);
process.exit(failed.length ? 1 : 0);
