import { expect, it } from "vitest";
import { fit, zoomAt } from "../editor/diagram-view";

it("fits a diagram in the middle, and zooms around the pointer", () => {
  const spot = fit({ width: 1000, height: 200 }, { width: 548, height: 448 });
  expect(spot).toEqual({ scale: 0.5, x: 24, y: 174 });
  const next = zoomAt(spot, 2, 124, 224); // the point (200, 100) of the picture is there
  expect(next.scale).toBe(1);
  expect([next.x + 200, next.y + 100]).toEqual([124, 224]);
  expect(zoomAt(spot, 1e9, 0, 0).scale).toBe(16);
  expect(fit({ width: 0, height: 0 }, { width: 500, height: 500 }).scale).toBe(1);
});
