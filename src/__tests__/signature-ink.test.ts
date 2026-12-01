import { describe, it, expect } from "vitest";
import {
  addPoint, catmullRomSegments, eventPoints, penWidths, signatureStampSize, strokeCurve, smoothStroke,
  PEN_MIN_WIDTH, PEN_MAX_WIDTH, type InkPoint, type Bezier,
} from "../signature-ink";

const bez = (s: Bezier, t: number): InkPoint => {
  const u = 1 - t;
  return [0, 1].map((k) =>
    u * u * u * s.p0[k] + 3 * u * u * t * s.c1[k] + 3 * u * t * t * s.c2[k] + t * t * t * s.p1[k],
  ) as InkPoint;
};
const circle = (r: number, n: number): InkPoint[] =>
  Array.from({ length: n + 1 }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n)]);

describe("catmullRomSegments", () => {
  it("passes through every captured point (no decimation)", () => {
    const pts: InkPoint[] = [[0, 0], [10, 12], [20, -12], [30, 12], [40, -12], [41, -11]];
    const segs = catmullRomSegments(pts);
    expect(segs).toHaveLength(pts.length - 1);
    segs.forEach((s, i) => {
      expect(s.p0).toEqual(pts[i]);
      expect(s.p1).toEqual(pts[i + 1]);
    });
  });

  it("keeps a small closed circle round and its full size", () => {
    const pts = circle(8, 40);
    for (const s of catmullRomSegments(pts)) {
      for (let t = 0; t <= 1; t += 0.1) {
        const [x, y] = bez(s, t);
        expect(Math.abs(Math.hypot(x, y) - 8)).toBeLessThan(0.05);
      }
    }
  });

  it("does not overshoot a sharp zigzag corner by more than a fraction of a pixel", () => {
    // Samples every 2 px on a 24 px tall zigzag: the curve stays inside the band.
    const corners: InkPoint[] = [[0, 12], [5, -12], [10, 12], [15, -12], [20, 12]];
    const pts: InkPoint[] = [corners[0]];
    for (let i = 1; i < corners.length; i++) {
      const [ax, ay] = corners[i - 1], [bx, by] = corners[i];
      const n = Math.round(Math.hypot(bx - ax, by - ay) / 2);
      for (let k = 1; k <= n; k++) pts.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n]);
    }
    for (const s of catmullRomSegments(pts)) {
      for (let t = 0; t <= 1; t += 0.05) expect(Math.abs(bez(s, t)[1])).toBeLessThan(12.6);
    }
  });

  it("copes with repeated points without NaN", () => {
    for (const s of catmullRomSegments([[1, 1], [1, 1], [2, 2]])) {
      for (const v of [...s.c1, ...s.c2]) expect(Number.isFinite(v)).toBe(true);
    }
  });
});

describe("eventPoints", () => {
  const origin = { left: 100, top: 50 };
  it("uses every coalesced sample of a merged pointermove", () => {
    const e = {
      clientX: 130, clientY: 80,
      getCoalescedEvents: () => [{ clientX: 110, clientY: 60 }, { clientX: 120, clientY: 70 }, { clientX: 130, clientY: 80 }],
    };
    expect(eventPoints(e, origin)).toEqual([[10, 10], [20, 20], [30, 30]]);
  });
  it("falls back to the event itself", () => {
    expect(eventPoints({ clientX: 105, clientY: 55 }, origin)).toEqual([[5, 5]]);
    expect(eventPoints({ clientX: 105, clientY: 55, getCoalescedEvents: () => [] }, origin)).toEqual([[5, 5]]);
  });
});

describe("addPoint", () => {
  it("skips only exact or sub-pixel repeats", () => {
    const s: InkPoint[] = [[0, 0]];
    expect(addPoint(s, [0.1, 0.1])).toBe(false);
    expect(addPoint(s, [1, 0])).toBe(true);
    expect(s).toEqual([[0, 0], [1, 0]]);
  });
});

describe("penWidths", () => {
  it("stays within the pen range, thicker on vertical strokes", () => {
    const horiz = penWidths(Array.from({ length: 20 }, (_, i) => [i, 0] as InkPoint));
    const vert = penWidths(Array.from({ length: 20 }, (_, i) => [0, i] as InkPoint));
    for (const w of [...horiz, ...vert]) {
      expect(w).toBeGreaterThanOrEqual(PEN_MIN_WIDTH - 1e-9);
      expect(w).toBeLessThanOrEqual(PEN_MAX_WIDTH + 1e-9);
    }
    expect(horiz[10]).toBeCloseTo(PEN_MIN_WIDTH);
    expect(vert[10]).toBeCloseTo(PEN_MAX_WIDTH);
  });
});

describe("signatureStampSize", () => {
  it("keeps the image's proportions at 150 pt wide", () => {
    expect(signatureStampSize(410, 188)).toEqual({ width: 150, height: (150 * 188) / 410 });
    expect(signatureStampSize(480, 200)).toEqual({ width: 150, height: 62.5 });
    const s = signatureStampSize(1227, 564);
    expect(s.width / s.height).toBeCloseTo(1227 / 564);
  });
  it("falls back to the old 150 × 60 box for an unknown size", () => {
    expect(signatureStampSize(0, 0)).toEqual({ width: 150, height: 60 });
  });
});

// ── Quantized input (mouse positions in whole pixels) ────────────────────────

/** Sample the drawn curve densely. */
const sampleCurve = (segs: Bezier[]): InkPoint[] =>
  segs.flatMap((s, i) => Array.from({ length: 8 }, (_, k) => bez(s, (k + (i === segs.length - 1 && k === 7 ? 1 : 0)) / 8)));
/** Total absolute turning (radians) along a polyline: a staircase turns at every step. */
const turning = (pts: InkPoint[]): number => {
  let sum = 0, prev: number | null = null;
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1];
    if (Math.hypot(dx, dy) < 1e-6) continue;
    const a = Math.atan2(dy, dx);
    if (prev !== null) { let d = a - prev; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; sum += Math.abs(d); }
    prev = a;
  }
  return sum;
};
const distToPolyline = ([x, y]: InkPoint, path: InkPoint[]): number => {
  let best = Infinity;
  for (let i = 0; i + 1 < path.length; i++) {
    const [ax, ay] = path[i], [bx, by] = path[i + 1];
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx - x, ay + t * dy - y));
  }
  return best;
};
const dedupe = (pts: InkPoint[]): InkPoint[] => { const s: InkPoint[] = []; pts.forEach((p) => addPoint(s, p)); return s; };

describe("strokeCurve on whole-pixel input", () => {
  // A slow, gentle wave like a signature's baseline, sampled every ~1.7 px.
  const ideal: InkPoint[] = Array.from({ length: 90 }, (_, i) => { const x = i * 1.7; return [x, 18 * Math.sin(x / 30) + 0.1 * x]; });
  const quantized = dedupe(ideal.map(([x, y]) => [Math.round(x), Math.round(y)]));

  it("draws a smooth curve, not the pixel staircase", () => {
    const smooth = turning(ideal);
    expect(turning(sampleCurve(strokeCurve(quantized)))).toBeLessThan(smooth * 1.6);
  });

  it("stays on the hand's path", () => {
    for (const p of sampleCurve(strokeCurve(quantized))) expect(distToPolyline(p, ideal)).toBeLessThan(0.9);
  });

  it("keeps sharp corners and tight loops (whole-pixel zigzag and loop)", () => {
    const corners: InkPoint[] = Array.from({ length: 13 }, (_, i) => [i * 10, i % 2 ? -12 : 12]);
    const zig: InkPoint[] = [];
    for (let i = 1; i < corners.length; i++) {
      for (let k = 0; k < 8; k++) zig.push([corners[i - 1][0] + (10 * k) / 8, corners[i - 1][1] + ((corners[i][1] - corners[i - 1][1]) * k) / 8]);
    }
    zig.push(corners[corners.length - 1]);
    const zigQ = dedupe(zig.map(([x, y]) => [Math.round(x), Math.round(y)]));
    const drawn = sampleCurve(strokeCurve(zigQ));
    // every corner tip is still reached
    for (const c of corners) expect(Math.min(...drawn.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1])))).toBeLessThan(1.0);

    const loop = dedupe(Array.from({ length: 161 }, (_, i) => { const t = (4 * Math.PI * i) / 160; return [Math.round(3 * t - 6 * Math.sin(t)), Math.round(-6 * Math.cos(t))] as InkPoint; }));
    const loopIdeal: InkPoint[] = Array.from({ length: 641 }, (_, i) => { const t = (4 * Math.PI * i) / 640; return [3 * t - 6 * Math.sin(t), -6 * Math.cos(t)]; });
    const loopDrawn = sampleCurve(strokeCurve(loop));
    for (const p of loopDrawn) expect(distToPolyline(p, loopIdeal)).toBeLessThan(1.0);
    for (const p of loopIdeal) expect(Math.min(...loopDrawn.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1])))).toBeLessThan(1.0);
  });
});

// ── A real stroke from Windows: a pixel chain (whole px, 1 px apart) ─────────

import mouseCircle from "./fixtures/mouse-circle-windows.json";

/** Resample a polyline every `step` px of length. */
const resampleBy = (pts: InkPoint[], step: number): InkPoint[] => {
  const out: InkPoint[] = [pts[0]];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const L = Math.hypot(bx - ax, by - ay);
    let t = step - carry;
    while (t <= L) { out.push([ax + ((bx - ax) * t) / L, ay + ((by - ay) * t) / L]); t += step; }
    carry = L - (t - step);
  }
  return out;
};
/** Sharpest bend of the drawn curve: most turning within any 3 px of its length (a facet's corner). */
const sharpestBend = (segs: Bezier[]): number => {
  const dense: InkPoint[] = segs.flatMap((s) => Array.from({ length: 24 }, (_, k) => bez(s, k / 24)));
  dense.push(segs[segs.length - 1].p1);
  const pts = resampleBy(dense, 0.25);
  const ang: number[] = [];
  for (let i = 1; i < pts.length; i++) ang.push(Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]));
  const turn: number[] = [];
  for (let i = 1; i < ang.length; i++) { let d = ang[i] - ang[i - 1]; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; turn.push(d); }
  let best = 0;
  for (let i = 0; i + 12 <= turn.length; i++) best = Math.max(best, Math.abs(turn.slice(i, i + 12).reduce((a, b) => a + b, 0)));
  return best;
};

describe("strokeCurve on a real Windows mouse stroke", () => {
  const pts = (mouseCircle as unknown as { points: InkPoint[] }).points;

  it("draws the circle without facets", () => {
    // A smooth ellipse this size (about 80 × 62 px) bends at most ~0.13 rad per 3 px.
    expect(sharpestBend(strokeCurve(pts))).toBeLessThan(0.3);
  });

  it("keeps an even pen width (no flicker from the pixel chain's 0/45/90° steps)", () => {
    // Around this circle the width legitimately goes from thin (top) to thick
    // (sides) over ~30 px of path: about 0.05 px of width per px of path.
    const drawn = smoothStroke(pts);
    const w = penWidths(drawn);
    let worst = 0;
    for (let i = 1; i < drawn.length; i++) {
      const d = Math.hypot(drawn[i][0] - drawn[i - 1][0], drawn[i][1] - drawn[i - 1][1]);
      if (d > 0) worst = Math.max(worst, Math.abs(w[i] - w[i - 1]) / d);
    }
    expect(worst).toBeLessThan(0.06);
  });

  it("stays on the hand's path (within a pixel of the captured chain)", () => {
    const drawn = sampleCurve(strokeCurve(pts));
    for (const p of drawn) expect(distToPolyline(p, pts)).toBeLessThan(1.0);
  });
});
