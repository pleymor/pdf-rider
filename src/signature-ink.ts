// Signature ink: capture and rendering of hand-drawn strokes.
//
// The stroke must follow the hand. Every captured point is kept (including the
// ones the browser coalesces into a single pointermove). A light smoothing
// along the path (a few px, never across a sharp corner) removes the pixel
// staircase of whole-pixel mouse positions, then a centripetal Catmull-Rom
// spline passes through every point, so corners and loops stay as drawn.
// Earlier the pad decimated the stroke (Douglas-Peucker) and then averaged
// the remaining points, which flattened zigzags, shrank loops and erased small
// circles; drawing exactly through raw whole-pixel points showed the steps.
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

/** Smoothing scale, in CSS px of path length: enough to hide whole-pixel steps. */
export const SMOOTH_SIGMA = 4;
/** A turn sharper than this, measured over CORNER_REACH px on each side, is a corner kept exact. */
const CORNER_ANGLE = (60 * Math.PI) / 180;
const CORNER_REACH = 4;

/** Index of the first point at least `reach` px of path away from i, going `dir` (±1). */
function reachIndex(s: number[], i: number, dir: 1 | -1, reach: number): number {
  let j = i;
  while (j + dir >= 0 && j + dir < s.length && Math.abs(s[j] - s[i]) < reach) j += dir;
  return j;
}

/**
 * Remove the pixel staircase of whole-pixel pointer positions without
 * rounding what the hand drew: points are averaged with their neighbours
 * along the path (Gaussian over path length, SMOOTH_SIGMA), but the stroke
 * is split at sharp corners first, so no average reaches across a corner,
 * and the corners and both ends stay exactly where they were captured.
 */
export function smoothStroke(points: Stroke, sigma = SMOOTH_SIGMA): Stroke {
  const n = points.length;
  if (n < 3) return points.map((p) => [p[0], p[1]] as InkPoint);
  const s = [0];
  for (let i = 1; i < n; i++) s.push(s[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));

  // Turning angle at each point, over CORNER_REACH px on each side.
  const turn = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const a = points[reachIndex(s, i, -1, CORNER_REACH)], b = points[reachIndex(s, i, 1, CORNER_REACH)], p = points[i];
    const ux = p[0] - a[0], uy = p[1] - a[1], vx = b[0] - p[0], vy = b[1] - p[1];
    const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
    if (lu > 1e-6 && lv > 1e-6) turn[i] = Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (lu * lv))));
  }
  // Corners: the sharpest point of each run of sharp turns.
  const pinned = [0];
  for (let i = 1; i < n - 1; i++) {
    if (turn[i] < CORNER_ANGLE) continue;
    const lo = reachIndex(s, i, -1, CORNER_REACH / 2), hi = reachIndex(s, i, 1, CORNER_REACH / 2);
    let isMax = true;
    for (let j = lo; j <= hi && isMax; j++) if (turn[j] > turn[i] || (turn[j] === turn[i] && j < i)) isMax = false;
    if (isMax) pinned.push(i);
  }
  pinned.push(n - 1);

  const out: Stroke = points.map((p) => [p[0], p[1]] as InkPoint);
  const reach = 3 * sigma, k2 = 2 * sigma * sigma;
  for (let piece = 0; piece + 1 < pinned.length; piece++) {
    const j0 = pinned[piece], j1 = pinned[piece + 1];
    for (let i = j0 + 1; i < j1; i++) {
      let sx = 0, sy = 0, sw = 0;
      for (let j = i; j >= j0 && s[i] - s[j] <= reach; j--) {
        const w = Math.exp(-((s[i] - s[j]) ** 2) / k2);
        sx += w * points[j][0]; sy += w * points[j][1]; sw += w;
      }
      for (let j = i + 1; j <= j1 && s[j] - s[i] <= reach; j++) {
        const w = Math.exp(-((s[j] - s[i]) ** 2) / k2);
        sx += w * points[j][0]; sy += w * points[j][1]; sw += w;
      }
      out[i] = [sx / sw, sy / sw];
    }
  }
  return out;
}

/** The Bézier segments a stroke is drawn with: smoothed, then a curve through every point. */
export function strokeCurve(points: Stroke): Bezier[] {
  return catmullRomSegments(smoothStroke(points));
}

/** Pen width changes are spread over this much path (CSS px), so the nib effect never flickers. */
const WIDTH_SIGMA = 6;

/**
 * Pen width at each point: thicker where the stroke runs vertically. The
 * direction is taken over 3 px of path on each side and the widths are then
 * averaged along the path (Gaussian, WIDTH_SIGMA), so the 0/45/90° steps of a
 * pixel chain never show as a flickering thickness. Pass smoothed points.
 */
export function penWidths(points: Stroke): number[] {
  const n = points.length;
  if (n === 0) return [];
  const s = [0];
  for (let i = 1; i < n; i++) s.push(s[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const raw: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = reachIndex(s, i, -1, 3), b = reachIndex(s, i, 1, 3);
    const dx = points[b][0] - points[a][0], dy = points[b][1] - points[a][1];
    const len = Math.hypot(dx, dy);
    const verticality = len > 1e-6 ? Math.abs(dy) / len : 0.5;
    raw.push(PEN_MIN_WIDTH + verticality * (PEN_MAX_WIDTH - PEN_MIN_WIDTH));
  }
  const reach = 3 * WIDTH_SIGMA, k2 = 2 * WIDTH_SIGMA * WIDTH_SIGMA;
  return raw.map((_, i) => {
    let sw = 0, sv = 0;
    for (let j = i; j >= 0 && s[i] - s[j] <= reach; j--) { const w = Math.exp(-((s[i] - s[j]) ** 2) / k2); sw += w; sv += w * raw[j]; }
    for (let j = i + 1; j < n && s[j] - s[i] <= reach; j++) { const w = Math.exp(-((s[j] - s[i]) ** 2) / k2); sw += w; sv += w * raw[j]; }
    return sv / sw;
  });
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
    const smooth = smoothStroke(pts);
    const widths = penWidths(smooth);
    catmullRomSegments(smooth).forEach((s, i) => {
      ctx.lineWidth = (widths[i] + widths[i + 1]) / 2;
      ctx.beginPath();
      ctx.moveTo(s.p0[0], s.p0[1]);
      ctx.bezierCurveTo(s.c1[0], s.c1[1], s.c2[0], s.c2[1], s.p1[0], s.p1[1]);
      ctx.stroke();
    });
  }
  ctx.restore();
}
