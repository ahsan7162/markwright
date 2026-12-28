// Texts that shrink to fit their shape, and shapes that grow with their text. Only the browser knows how high a text is.
import type { Scene } from "./scene";
import { nodesOf, placesOf, pointOut, setPlaces, shownOf, type Node, type World } from "./shapes";
import { bodyOf, type BodyLook } from "./text";
import { A, at, make, put, strip } from "./xml";

export interface TextSize {
  width: number;
  height: number;
  scale: number;
}
/** As PowerPoint has them. */
const SCALES = [1, 0.925, 0.85, 0.775, 0.7, 0.625, 0.55, 0.475, 0.4, 0.325, 0.25];

/** `inner`: the element with the paragraphs, in the box for the text. */
export function measureText(inner: HTMLElement, look: BodyLook): TextSize | null {
  if (look.fit === "none") return null;
  let scale = 1;
  if (look.fit === "shrink") {
    const room = inner.parentElement!.clientHeight - look.insets[1] - look.insets[3];
    for (scale of SCALES) {
      inner.style.setProperty("--fit", String(scale));
      if (inner.offsetHeight <= room + 1) break;
    }
  }
  return { width: inner.offsetWidth + look.insets[0] + look.insets[2], height: inner.offsetHeight + look.insets[1] + look.insets[3], scale };
}
/** The shape as large as its text. Its top stays where it is. */
export function grown(world: World, size: { width: number; height: number }, look: BodyLook): World {
  if (look.fit !== "grow" || look.vertical) return world;
  const w = look.wrap ? world.w : size.width;
  const [dy, dx] = [(size.height - world.h) / 2, look.wrap ? 0 : (w - world.w) / 2];
  const [x, y] = pointOut({ ...world, cx: 0, cy: 0 }, dx, dy);
  return Math.abs(dy) < 0.5 && Math.abs(dx) < 0.5 ? world : { ...world, cx: world.cx + x, cy: world.cy + y, w, h: size.height };
}
export function writeFit(scene: Scene, node: Node, size: TextSize, look: BodyLook) {
  if (look.fit === "grow") {
    const world = placesOf(nodesOf(scene)).get(node.key);
    const next = world && grown(world, size, look);
    if (next && next !== world) setPlaces(scene, new Map([[node.key, next]]));
    return;
  }
  const bodyPr = at(bodyOf(shownOf(node)), "bodyPr");
  if (look.fit !== "shrink" || !bodyPr || (size.scale === look.scale && !look.tighter)) return;
  strip(bodyPr, "normAutofit");
  put(bodyPr, make(bodyPr, A, "normAutofit", { fontScale: size.scale < 1 ? size.scale * 100000 : null }));
}
