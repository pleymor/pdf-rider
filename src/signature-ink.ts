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
// The ink is a broad-nib pen at 30° (see NIB_ANGLE_DEG): thick and thin
// strokes follow the direction of the hand, like calligraphy.
//
// Coordinates are pad CSS pixels; the caller scales the context for the
// device pixel ratio or the export resolution.

export type InkPoint = [number, number];
export type Stroke = InkPoint[];

/** Points closer than this (CSS px) to the previous one add nothing. */
export const MIN_POINT_GAP = 0.35;
export const INK_COLOR = "#0f0f23";

/**
 * Broad-nib pen (calligraphy): a flat nib held at NIB_ANGLE_DEG, pointing up
 * and to the right. Moving along its edge draws a hairline, moving across it
 * draws its full width; in between, the thickness follows the angle.
 */
export const NIB_ANGLE_DEG = 30;
/**
 * The pen is sized for a pad this wide (CSS px) and scales with the pad
 * (penScaleFor): a bigger pad gives the hand more points per stroke, and the
 * signature keeps the same weight once stamped (150 pt wide, see
 * signatureStampSize): about 1.7 pt at full width, 0.5 pt for a hairline.
 */
export const PEN_REFERENCE_PAD_WIDTH = 410;
/** Nib width at the reference pad width (CSS px): the thickest a stroke gets. */
export const NIB_WIDTH = 4.6;
/** The thinnest a stroke gets at the reference pad width (CSS px), so a hairline never vanishes. */
export const HAIRLINE_WIDTH = 1.4;
const NIB_COS = Math.cos((NIB_ANGLE_DEG * Math.PI) / 180);
const NIB_SIN = Math.sin((NIB_ANGLE_DEG * Math.PI) / 180);

/** Pen scale for a pad `padWidth` CSS px wide. */
export function penScaleFor(padWidth: number): number {
  return padWidth > 0 ? padWidth / PEN_REFERENCE_PAD_WIDTH : 1;
}

/** Half of the nib, as a vector (screen coordinates: up and to the right). */
function nibHalf(scale: number): [number, number] {
  return [NIB_COS * NIB_WIDTH * scale / 2, -NIB_SIN * NIB_WIDTH * scale / 2];
}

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

/** Thickness (CSS px) the nib draws when moving in direction (dx, dy), screen coordinates. */
export function nibThickness(dx: number, dy: number, scale = 1): number {
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return HAIRLINE_WIDTH * scale;
  const [hx, hy] = nibHalf(scale);
  // |cross(direction, nib)| = nib width · |sin(angle between them)|
  const across = Math.abs(dx * hy - dy * hx) * 2 / len;
  return Math.max(HAIRLINE_WIDTH * scale, across);
}

/**
 * The area the nib sweeps between consecutive points of a path: one quad per
 * step, all wound the same way so that filling them together (nonzero) never
 * leaves a hole where the stroke turns back over itself.
 */
export function nibQuads(path: Stroke, scale = 1): InkPoint[][] {
  const [hx, hy] = nibHalf(scale);
  return quadsFor(path, hx, hy);
}

function quadsFor(path: Stroke, NIB_DX: number, NIB_DY: number): InkPoint[][] {
  const quads: InkPoint[][] = [];
  for (let i = 0; i + 1 < path.length; i++) {
    const [x0, y0] = path[i], [x1, y1] = path[i + 1];
    const q: InkPoint[] = [[x0 + NIB_DX, y0 + NIB_DY], [x1 + NIB_DX, y1 + NIB_DY], [x1 - NIB_DX, y1 - NIB_DY], [x0 - NIB_DX, y0 - NIB_DY]];
    let area = 0;
    for (let j = 0; j < 4; j++) { const p = q[j], r = q[(j + 1) % 4]; area += p[0] * r[1] - r[0] * p[1]; }
    quads.push(area < 0 ? q.reverse() : q);
  }
  return quads;
}

/** Points along the drawn curve, about every `step` px. */
function sampleSegments(segs: Bezier[], step = 0.5): InkPoint[] {
  const out: InkPoint[] = [];
  for (const g of segs) {
    const len = Math.hypot(g.c1[0] - g.p0[0], g.c1[1] - g.p0[1]) + Math.hypot(g.c2[0] - g.c1[0], g.c2[1] - g.c1[1]) + Math.hypot(g.p1[0] - g.c2[0], g.p1[1] - g.c2[1]);
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, u = 1 - t;
      out.push([
        u * u * u * g.p0[0] + 3 * u * u * t * g.c1[0] + 3 * u * t * t * g.c2[0] + t * t * t * g.p1[0],
        u * u * u * g.p0[1] + 3 * u * u * t * g.c1[1] + 3 * u * t * t * g.c2[1] + t * t * t * g.p1[1],
      ]);
    }
  }
  if (segs.length) out.push(segs[segs.length - 1].p1);
  return out;
}

/**
 * A drawn signature as vector geometry, so it can be drawn at any size (on
 * the page, in the PDF) without pixels. Units: the signature box's width is 1,
 * y grows downwards from its top edge (its height is the pad's height / width).
 */
export interface SignatureVector {
  /** The smoothed strokes, sampled along the curve (a single point is a tap). */
  paths: InkPoint[][];
  /** Half of the nib, as a vector. */
  nib: InkPoint;
  /** Hairline width. */
  hairline: number;
}

const round4 = (v: number): number => Math.round(v * 1e4) / 1e4;

/** Vector geometry of strokes drawn on a padW × padH pad (see SignatureVector). */
export function signatureVector(strokes: Stroke[], padW: number): SignatureVector {
  const k = 1 / padW, scale = penScaleFor(padW);
  const [hx, hy] = nibHalf(scale);
  return {
    paths: strokes.filter((st) => st.length > 0).map((st) =>
      (st.length === 1 ? st : sampleSegments(strokeCurve(st), 1)).map(([x, y]) => [round4(x * k), round4(y * k)] as InkPoint)),
    nib: [hx * k, hy * k],
    hairline: HAIRLINE_WIDTH * scale * k,
  };
}

/** Draw sampled paths with a nib (half-vector `nib`) and a hairline, in the context's current units. */
function drawNibPaths(ctx: CanvasRenderingContext2D, paths: InkPoint[][], nib: InkPoint, hairline: number): void {
  const [hx, hy] = nib;
  ctx.save();
  ctx.strokeStyle = INK_COLOR;
  ctx.fillStyle = INK_COLOR;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const path of paths) {
    if (path.length === 0) continue;
    if (path.length === 1) {
      // A tap (the dot of an i): the short slanted mark a flat nib leaves.
      const [x, y] = path[0];
      ctx.lineWidth = hairline * 1.5;
      ctx.beginPath();
      ctx.moveTo(x - hx, y - hy);
      ctx.lineTo(x + hx, y + hy);
      ctx.stroke();
      continue;
    }
    // The swept nib, filled as one shape (no seams between steps)...
    ctx.beginPath();
    for (const q of quadsFor(path, hx, hy)) {
      ctx.moveTo(q[0][0], q[0][1]);
      for (let j = 1; j < 4; j++) ctx.lineTo(q[j][0], q[j][1]);
      ctx.closePath();
    }
    ctx.fill("nonzero");
    // ...and the hairline along the middle, so strokes along the nib stay visible.
    ctx.lineWidth = hairline;
    ctx.beginPath();
    ctx.moveTo(path[0][0], path[0][1]);
    for (let i = 1; i < path.length; i++) ctx.lineTo(path[i][0], path[i][1]);
    ctx.stroke();
  }
  ctx.restore();
}

/** Draw a vector signature in the box whose top-left corner is (x, y) and width `width` (context units). */
export function drawSignatureVector(ctx: CanvasRenderingContext2D, v: SignatureVector, x: number, y: number, width: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(width, width);
  drawNibPaths(ctx, v.paths, v.nib, v.hairline);
  ctx.restore();
}

/**
 * Draw strokes (pad CSS px) with the broad nib on `ctx`, whose transform maps
 * CSS px to its pixels; `penScale` sizes the pen for the pad (penScaleFor).
 */
export function drawStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[], penScale = 1): void {
  const paths = strokes.filter((st) => st.length > 0).map((st) => (st.length === 1 ? st : sampleSegments(strokeCurve(st))));
  drawNibPaths(ctx, paths, nibHalf(penScale), HAIRLINE_WIDTH * penScale);
}
