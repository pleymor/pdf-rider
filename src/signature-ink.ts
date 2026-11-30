// Signature ink: capture and rendering of hand-drawn strokes.
//
// The stroke must follow the hand. Every captured point is kept (including the
// ones the browser coalesces into a single pointermove) and the curve passes
// through each of them: a centripetal Catmull-Rom spline only rounds the path
// *between* samples, so it never cuts a corner or closes a loop. Earlier the
// pad decimated the stroke (Douglas-Peucker) and then averaged the remaining
// points, which flattened zigzags, shrank loops and erased small circles.
//
// Coordinates are pad CSS pixels; the caller scales the context for the
// device pixel ratio or the export resolution.

export type InkPoint = [number, number];
export type Stroke = InkPoint[];

/** Points closer than this (CSS px) to the previous one add nothing. */
export const MIN_POINT_GAP = 0.35;
/** Pen width range (CSS px): a little thicker on vertical strokes, like a nib. */
export const PEN_MIN_WIDTH = 1.6;
export const PEN_MAX_WIDTH = 3.0;
export const INK_COLOR = "#0f0f23";

/** Width of a placed signature, in PDF points (as before); height follows the image. */
export const STAMP_WIDTH_PT = 150;

/** Size a signature image is stamped at, in PDF points, keeping its aspect ratio. */
export function signatureStampSize(imgW: number, imgH: number): { width: number; height: number } {
  if (!(imgW > 0 && imgH > 0)) return { width: STAMP_WIDTH_PT, height: 60 };
  return { width: STAMP_WIDTH_PT, height: (STAMP_WIDTH_PT * imgH) / imgW };
}

interface PointerLike { clientX: number; clientY: number }
interface PointerEventLike extends PointerLike { getCoalescedEvents?: () => PointerLike[] }

/**
 * Every position a pointer event carries, in coordinates relative to `origin`
 * (the pad's bounding rect): the coalesced samples when the browser merged
 * several into one event (Windows does for fast strokes), else the event itself.
 */
export function eventPoints(e: PointerEventLike, origin: { left: number; top: number }): InkPoint[] {
  let samples: PointerLike[] = [];
  try { samples = e.getCoalescedEvents?.() ?? []; } catch { samples = []; }
  if (samples.length === 0) samples = [e];
  return samples.map((s) => [s.clientX - origin.left, s.clientY - origin.top]);
}

/** Append `p` to the stroke unless it repeats the last point. Returns true when added. */
export function addPoint(stroke: Stroke, p: InkPoint): boolean {
  const last = stroke[stroke.length - 1];
  if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < MIN_POINT_GAP) return false;
  stroke.push(p);
  return true;
}

export interface Bezier { p0: InkPoint; c1: InkPoint; c2: InkPoint; p1: InkPoint }

/**
 * Cubic Bézier segments of the centripetal Catmull-Rom spline through every
 * point: segment i runs exactly from points[i] to points[i + 1].
 * Centripetal parametrisation (alpha 0.5) never forms cusps or self-loops
 * inside a segment and keeps overshoot at sharp corners to a minimum.
 */
export function catmullRomSegments(points: Stroke): Bezier[] {
  const n = points.length;
  const segs: Bezier[] = [];
  for (let i = 0; i + 1 < n; i++) {
    const p1 = points[i], p2 = points[i + 1];
    // Mirror the ends so the first and last segments get a natural tangent.
    const p0 = i > 0 ? points[i - 1] : [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]] as InkPoint;
    const p3 = i + 2 < n ? points[i + 2] : [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]] as InkPoint;
    const d1 = Math.max(Math.sqrt(Math.hypot(p1[0] - p0[0], p1[1] - p0[1])), 1e-4);
    const d2 = Math.max(Math.sqrt(Math.hypot(p2[0] - p1[0], p2[1] - p1[1])), 1e-4);
    const d3 = Math.max(Math.sqrt(Math.hypot(p3[0] - p2[0], p3[1] - p2[1])), 1e-4);
    // Tangents (Barry-Goldman form, scaled to the middle interval).
    const m1: InkPoint = [0, 0], m2: InkPoint = [0, 0];
    for (let k = 0; k < 2; k++) {
      m1[k] = d2 * ((p1[k] - p0[k]) / d1 - (p2[k] - p0[k]) / (d1 + d2)) + (p2[k] - p1[k]);
      m2[k] = d2 * ((p3[k] - p2[k]) / d3 - (p3[k] - p1[k]) / (d2 + d3)) + (p2[k] - p1[k]);
    }
    segs.push({
      p0: p1,
      c1: [p1[0] + m1[0] / 3, p1[1] + m1[1] / 3],
      c2: [p2[0] - m2[0] / 3, p2[1] - m2[1] / 3],
      p1: p2,
    });
  }
  return segs;
}

/**
 * Pen width at each point: thicker where the stroke runs vertically. The
 * direction is taken over about 2 px of path on each side so pixel-sized
 * steps do not flicker, then lightly smoothed.
 */
export function penWidths(points: Stroke): number[] {
  const n = points.length;
  const reach = 2;
  const widths: number[] = [];
  for (let i = 0; i < n; i++) {
    let a = i, b = i;
    while (a > 0 && Math.hypot(points[i][0] - points[a][0], points[i][1] - points[a][1]) < reach) a--;
    while (b < n - 1 && Math.hypot(points[b][0] - points[i][0], points[b][1] - points[i][1]) < reach) b++;
    const dx = points[b][0] - points[a][0], dy = points[b][1] - points[a][1];
    const len = Math.hypot(dx, dy);
    const verticality = len > 1e-6 ? Math.abs(dy) / len : 0.5;
    widths.push(PEN_MIN_WIDTH + verticality * (PEN_MAX_WIDTH - PEN_MIN_WIDTH));
  }
  let out = widths;
  for (let pass = 0; pass < 2; pass++) {
    out = out.map((_, i) => {
      let s = 0, c = 0;
      for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) { s += out[j]; c++; }
      return s / c;
    });
  }
  return out;
}

/** Draw strokes (pad CSS px) on `ctx`, whose transform maps CSS px to its pixels. */
export function drawStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[]): void {
  ctx.save();
  ctx.strokeStyle = INK_COLOR;
  ctx.fillStyle = INK_COLOR;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const pts of strokes) {
    if (pts.length === 0) continue;
    if (pts.length === 1) {
      // A tap (the dot of an i): a round dot, not nothing.
      ctx.beginPath();
      ctx.arc(pts[0][0], pts[0][1], PEN_MAX_WIDTH / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    const widths = penWidths(pts);
    catmullRomSegments(pts).forEach((s, i) => {
      ctx.lineWidth = (widths[i] + widths[i + 1]) / 2;
      ctx.beginPath();
      ctx.moveTo(s.p0[0], s.p0[1]);
      ctx.bezierCurveTo(s.c1[0], s.c1[1], s.c2[0], s.c2[1], s.p1[0], s.p1[1]);
      ctx.stroke();
    });
  }
  ctx.restore();
}
