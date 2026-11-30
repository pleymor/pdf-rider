// Small page images for the side sheets: the first page of each file in the
// Merge list, and the pages of each file the Split preview will create.
// Rendered with pdf.js (the viewer already sets up its worker).

import * as pdfjs from "pdfjs-dist";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { convertFileSrc } from "@tauri-apps/api/core";

/** Renders `pageNum` of `doc` to a PNG data URL `width` CSS pixels wide (2× for sharpness). */
export async function renderPageThumbnail(doc: PDFDocumentProxy, pageNum: number, width: number): Promise<string> {
  const page = await doc.getPage(pageNum);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: (width * 2) / base.width });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  page.cleanup();
  return canvas.toDataURL("image/png");
}

const fileThumbs = new Map<string, Promise<string | null>>();

/** Forgets the thumbnails (a new Merge list starts, files may have changed). */
export function clearFileThumbnails(): void {
  fileThumbs.clear();
}

/** First page of the PDF at `path`, or null if it can't be read (e.g. password). */
export function fileThumbnail(path: string, width = 38): Promise<string | null> {
  let p = fileThumbs.get(path);
  if (!p) {
    p = (async () => {
      let doc: PDFDocumentProxy | null = null;
      try {
        // Bypass the WebView cache: the file may have been saved since.
        doc = await pdfjs.getDocument({ url: `${convertFileSrc(path)}?t=${Date.now()}` }).promise;
        return await renderPageThumbnail(doc, 1, width);
      } catch {
        return null;
      } finally {
        void doc?.destroy();
      }
    })();
    fileThumbs.set(path, p);
  }
  return p;
}
