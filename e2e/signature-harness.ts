// End-to-end harness: mounts the real Sign sheet (markup from index.html, the
// app's CSS, SignatureModal and SignatureStore) so a browser driver can draw
// on the pad with real pointer events, then measure how far the ink on the
// pad, in the placed PNG and in a stamped PDF strays from the input path.
// Not part of the app build.
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { SignatureModal } from "../src/signature-modal";
import { SignatureStore } from "../src/signature-store";
import { signatureStampSize, strokeCurve } from "../src/signature-ink";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

type Pt = [number, number];

/** Pixels whose alpha (or darkness on opaque images) passes this count as ink. */
const INK = 110;

interface Raster { w: number; h: number; data: Uint8ClampedArray }

/**
 * Compare ink in `r` with the input polyline (pad CSS px).
 * Image pixel (u, v) maps to CSS ((u + .5) / k + ox, (v + .5) / ky + oy).
 *  - miss: the farthest any point of the input path is from the nearest ink
 *    (loops collapsed and corners cut show up here);
 *  - stray: the farthest any ink pixel is from the input path
 *    (overshoot, distortion, stretch show up here).
 */
function measure(r: Raster, k: number, ky: number, ox: number, oy: number, path: Pt[]) {
  const ink: Pt[] = [];
  for (let v = 0; v < r.h; v++) {
    for (let u = 0; u < r.w; u++) {
      const i = (v * r.w + u) * 4;
      const a = r.data[i + 3];
      const dark = 255 - (r.data[i] + r.data[i + 1] + r.data[i + 2]) / 3;
      if (a > INK && dark > INK) {
        ink.push([(u + 0.5) / k + ox, (v + 0.5) / ky + oy]);
      }
    }
  }
  // Spatial hash of ink, 4 CSS px cells.
  const cell = 4;
  const grid = new Map<string, Pt[]>();
  for (const p of ink) {
    const key = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`;
    (grid.get(key) ?? grid.set(key, []).get(key)!).push(p);
  }
  const nearestInk = (x: number, y: number): number => {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    let best = Infinity;
    for (let ring = 0; ring <= 4 && best > ring * cell - cell; ring++) {
      for (let gx = cx - ring; gx <= cx + ring; gx++) {
        for (let gy = cy - ring; gy <= cy + ring; gy++) {
          if (Math.max(Math.abs(gx - cx), Math.abs(gy - cy)) !== ring) continue;
          for (const p of grid.get(`${gx},${gy}`) ?? []) {
            best = Math.min(best, Math.hypot(p[0] - x, p[1] - y));
          }
        }
      }
    }
    return Math.min(best, 20);
  };
  const segDist = (x: number, y: number): number => {
    let best = Infinity;
    for (let i = 0; i + 1 < path.length; i++) {
      const [ax, ay] = path[i], [bx, by] = path[i + 1];
      const dx = bx - ax, dy = by - ay;
      const L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx - x, ay + t * dy - y));
    }
    return best;
  };
  let miss = 0, missAt: Pt = [0, 0];
  for (let i = 0; i + 1 < path.length; i++) {
    const [ax, ay] = path[i], [bx, by] = path[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.5));
    for (let s = 0; s <= n; s++) {
      const x = ax + ((bx - ax) * s) / n, y = ay + ((by - ay) * s) / n;
      const d = nearestInk(x, y);
      if (d > miss) { miss = d; missAt = [x, y]; }
    }
  }
  let stray = 0, strayAt: Pt = [0, 0];
  for (const p of ink) {
    const d = segDist(p[0], p[1]);
    if (d > stray) { stray = d; strayAt = p; }
  }
  return { miss, missAt, stray, strayAt, inkPixels: ink.length };
}

function turning(pts: Pt[]): number {
  let sum = 0, prev: number | null = null;
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1];
    if (Math.hypot(dx, dy) < 1e-6) continue;
    const a = Math.atan2(dy, dx);
    if (prev !== null) {
      let d = a - prev;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      sum += Math.abs(d);
    }
    prev = a;
  }
  return sum;
}

function rasterOf(canvas: HTMLCanvasElement): Raster {
  const d = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  return { w: d.width, h: d.height, data: d.data };
}

async function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  await new Promise<void>((ok, ko) => { img.onload = () => ok(); img.onerror = () => ko(new Error("image")); img.src = src; });
  return img;
}

async function rasterOfPng(b64: string): Promise<Raster> {
  const img = await loadImage(`data:image/png;base64,${b64}`);
  const c = document.createElement("canvas");
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  c.getContext("2d")!.drawImage(img, 0, 0);
  return rasterOf(c);
}

const html = await (await fetch("/index.html")).text();
const doc = new DOMParser().parseFromString(html, "text/html");
const sheet = doc.getElementById("signature-modal")!;
document.body.appendChild(document.importNode(sheet, true));

localStorage.clear();
const store = new SignatureStore();
const modal = new SignatureModal(store);
const canvas = document.getElementById("signature-canvas") as HTMLCanvasElement;

const harness = {
  ready: true,
  placed: null as string | null,
  /** Vector geometry emitted with the placed signature (drawn signatures). */
  placedVector: null as unknown,
  open: () => modal.open(),
  /** Save a 410 × 188 signature PNG like v0.2.34 did; returns its data URL. */
  addLegacySaved(): string {
    const c = document.createElement("canvas");
    c.width = 410; c.height = 188;
    const g = c.getContext("2d")!;
    g.strokeStyle = "#0f0f23"; g.lineWidth = 3; g.beginPath();
    g.moveTo(60, 120); g.bezierCurveTo(120, 20, 200, 180, 350, 60); g.stroke();
    const url = c.toDataURL("image/png");
    store.add(url);
    return url;
  },
  /** Pad size in CSS px, remembered while the sheet is open (it is 0 × 0 once closed). */
  padW: 0,
  padH: 0,
  padRect() {
    const r = canvas.getBoundingClientRect();
    harness.padW = r.width; harness.padH = r.height;
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  },
  /** Size the app gives a placed signature, in PDF points. */
  stampSize: (imgW: number, imgH: number) => signatureStampSize(imgW, imgH),
  /**
   * Total absolute turning (radians) of the curve the pad draws for its last
   * captured stroke: a pixel staircase turns at every step.
   */
  lastStrokeTurning(): number {
    const strokes = (modal as unknown as { strokes: [number, number][][] }).strokes;
    const segs = strokeCurve(strokes[strokes.length - 1]);
    const pts: Pt[] = [];
    for (const g of segs) {
      for (let k = 0; k < 8; k++) {
        const t = k / 8, u = 1 - t;
        pts.push([0, 1].map((i) => u * u * u * g.p0[i] + 3 * u * u * t * g.c1[i] + 3 * u * t * t * g.c2[i] + t * t * t * g.p1[i]) as Pt);
      }
    }
    if (segs.length) pts.push(segs[segs.length - 1].p1);
    return turning(pts);
  },
  turning: (path: Pt[]) => turning(path),
  measurePad(path: Pt[]) {
    harness.padRect();
    const k = canvas.width / harness.padW, ky = canvas.height / harness.padH;
    return { ...measure(rasterOf(canvas), k, ky, 0, 0, path), w: canvas.width, h: canvas.height };
  },
  padPng: () => canvas.toDataURL("image/png"),
  async measurePlaced(path: Pt[]) {
    const r = await rasterOfPng(harness.placed!);
    const k = r.w / harness.padW, ky = r.h / harness.padH;
    return { ...measure(r, k, ky, 0, 0, path), w: r.w, h: r.h };
  },
  /**
   * Render page 1 of a stamped PDF at `pxPerPt`, and measure the ink against
   * the path with ONE scale (stamp width / pad width): a stamp squeezed into
   * the wrong aspect ratio strays.
   */
  async measureStamp(url: string, box: { x: number; y: number; width: number; height: number }, path: Pt[], pxPerPt: number) {
    const pdf = await pdfjs.getDocument(url).promise;
    const page = await pdf.getPage(1);
    const vp = page.getViewport({ scale: pxPerPt });
    const c = document.createElement("canvas");
    c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    await page.render({ canvasContext: c.getContext("2d")!, viewport: vp }).promise;
    const pageH = vp.height / pxPerPt;
    const ptPerCss = box.width / harness.padW;
    const k = pxPerPt * ptPerCss; // render px per pad CSS px
    const left = box.x, top = pageH - (box.y + box.height);
    const raster = rasterOf(c);
    const res = measure(raster, k, k, -left / ptPerCss, -top / ptPerCss, path);
    // Edge softness: grey (anti-aliased) pixels per solid ink pixel. A vector
    // stays crisp when zoomed in; an enlarged image gets wide blurry edges.
    let grey = 0, solid = 0;
    for (let i = 0; i < raster.data.length; i += 4) {
      const dark = 255 - (raster.data[i] + raster.data[i + 1] + raster.data[i + 2]) / 3;
      if (dark > 200) solid++; else if (dark > 30) grey++;
    }
    // Crop of the stamp for the evidence images.
    const crop = document.createElement("canvas");
    crop.width = Math.ceil(box.width * pxPerPt); crop.height = Math.ceil(box.height * pxPerPt);
    const cctx = crop.getContext("2d")!;
    cctx.fillStyle = "#fff"; cctx.fillRect(0, 0, crop.width, crop.height);
    cctx.drawImage(c, -left * pxPerPt, -top * pxPerPt);
    return { ...res, softness: solid ? grey / solid : 0, png: crop.toDataURL("image/png") };
  },
};

declare global { interface Window { sigHarness: typeof harness } }
window.sigHarness = harness;
modal.onSignatureReady((b64, _w, _h, vector) => { harness.placed = b64; harness.placedVector = vector ?? null; });
modal.open();
