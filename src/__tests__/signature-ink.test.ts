import { describe, it, expect } from "vitest";
import {
  addPoint, catmullRomSegments, eventPoints, penWidths, signatureStampSize,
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
