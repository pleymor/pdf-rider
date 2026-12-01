// Resizing a box from a corner while keeping its proportions (signatures).
// PDF coordinates: y grows upwards; the box spans x..x+width, y..y+height.

export type Corner = "nw" | "ne" | "se" | "sw";
export interface Box { x: number; y: number; width: number; height: number }

/**
 * New box when `corner` is dragged to (mx, my), the opposite corner staying at
 * (anchorX, anchorY). The size follows whichever of the pointer's horizontal
 * or vertical moves asks for the bigger box, and never goes below `min` on
 * its shorter side.
 */
export function lockedResize(orig: Box, corner: Corner, anchorX: number, anchorY: number, mx: number, my: number, min: number): Box {
  const ratio = orig.height / orig.width;
  const east = corner === "ne" || corner === "se";
  const north = corner === "ne" || corner === "nw";
  const fromX = east ? mx - anchorX : anchorX - mx;
  const fromY = (north ? my - anchorY : anchorY - my) / ratio;
  const minW = ratio >= 1 ? min : min / ratio;
  const width = Math.max(minW, fromX, fromY);
  const height = width * ratio;
  return {
    x: east ? anchorX : anchorX - width,
    y: north ? anchorY : anchorY - height,
    width,
    height,
  };
}
