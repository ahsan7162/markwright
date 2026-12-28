// Where a shape clicks into place while it is dragged: the edges and the middle of the slide and of the other shapes.
import type { Rect } from "./shapes";

/** A line to show, on the slide. */
export interface Guide {
  /** Up and down, at this x. Otherwise from side to side, at this y. */
  upright: boolean;
  at: number;
  from: number;
  to: number;
}
interface Stop {
  at: number;
  from: number;
  to: number;
}
export interface Stops {
  x: Stop[];
  y: Stop[];
}
const three = (from: number, to: number) => [from, (from + to) / 2, to];
export const stopsOf = (rects: readonly Rect[]): Stops => ({
  x: rects.flatMap(({ left, right, top, bottom }) => three(left, right).map((at) => ({ at, from: top, to: bottom }))),
  y: rects.flatMap(({ left, right, top, bottom }) => three(top, bottom).map((at) => ({ at, from: left, to: right }))),
});

function nearest(values: readonly number[], stops: readonly Stop[], near: number): number {
  let best = Infinity;
  for (const value of values) for (const { at } of stops) if (Math.abs(at - value) < Math.abs(best)) best = at - value;
  return Math.abs(best) <= near ? best : 0;
}
/** How far `rect` has to go. `xs` and `ys`: which of its lines can snap; all three of them for a move. */
export function snap(rect: Rect, stops: Stops, near: number, xs = three(rect.left, rect.right), ys = three(rect.top, rect.bottom)): { x: number; y: number; guides: Guide[] } {
  const [x, y] = [nearest(xs, stops.x, near), nearest(ys, stops.y, near)];
  const guides: Guide[] = [];
  const show = (upright: boolean, values: readonly number[], list: readonly Stop[], from: number, to: number) => {
    for (const value of values) {
      const hit = list.filter(({ at }) => Math.abs(at - value) < 0.05);
      if (hit.length) guides.push({ upright, at: value, from: Math.min(from, ...hit.map((one) => one.from)), to: Math.max(to, ...hit.map((one) => one.to)) });
    }
  };
  show(true, xs.map((value) => value + x), stops.x, rect.top + y, rect.bottom + y);
  show(false, ys.map((value) => value + y), stops.y, rect.left + x, rect.right + x);
  return { x, y, guides };
}
