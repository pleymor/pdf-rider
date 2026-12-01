import { describe, it, expect } from "vitest";
import { lockedResize } from "../locked-resize";

// PDF coordinates: y grows upwards; the box is x..x+width, y..y+height.
const box = { x: 100, y: 200, width: 150, height: 60 };
const ratio = box.height / box.width;

describe("lockedResize (signatures keep their proportions)", () => {
  it("drags the south-east corner: top-left stays, proportions kept", () => {
    // anchor = fixed corner: left edge x=100, top edge y=260
    const r = lockedResize(box, "se", 100, 260, 400, 150, 10);
    expect(r.width / r.height).toBeCloseTo(1 / ratio);
    expect(r.x).toBe(100);
    expect(r.y + r.height).toBeCloseTo(260);
    expect(r.width).toBeCloseTo(300); // follows the pointer's larger move
  });

  it("drags the north-west corner: bottom-right stays", () => {
    const r = lockedResize(box, "nw", 250, 200, 200, 300, 10);
    expect(r.width / r.height).toBeCloseTo(1 / ratio);
    expect(r.x + r.width).toBeCloseTo(250);
    expect(r.y).toBe(200);
  });

  it("follows a mostly vertical drag too", () => {
    const r = lockedResize(box, "ne", 100, 200, 260, 400, 10); // pointer 200 pt above the bottom
    expect(r.height).toBeCloseTo(200);
    expect(r.width).toBeCloseTo(200 / ratio);
  });

  it("never gets smaller than the minimum, still in proportion", () => {
    const r = lockedResize(box, "se", 100, 260, 90, 300, 10);
    expect(r.height).toBeGreaterThanOrEqual(10 - 1e-9);
    expect(r.width / r.height).toBeCloseTo(1 / ratio);
  });
});
