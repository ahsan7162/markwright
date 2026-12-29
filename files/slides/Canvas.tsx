// The slide that is being worked on: choosing, moving, sizing and turning shapes, drawing new ones, and typing in them.
import { Suspense, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as Press, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { grown, writeFit, type TextSize } from "./fit";
import { geometryOf } from "./geometry";
import { later } from "../kit/later";
import { placeholderOf, type Scene } from "./scene";
import { boundsOf, connected, findNode, isUpright, lineEnds, lineFrom, placesOf, pointIn, pointOut, presetOf, shownOf, sitePoints, topOf, union, walk, type Node, type Rect, type World } from "./shapes";
import { areaOf, boxStyle, cellLookOf, innerStyle, lookOfShape, revisionOf, SlideView } from "./SlideView";
import { snap, stopsOf, type Guide } from "./snap";
import { cellAt, columnsOf, isCovered, rowsOf, tableOf, type Cells } from "./table";
import { cellLooks } from "./table-look";
import { bodyLook, bodyOf, lookOf, paragraphsOf, plainText } from "./text";
import { CLIP_TYPE, type LineEnd, type Slides } from "./use-slides";
import { at, flag, num } from "./xml";

export const loadTextEdit = () => import("./TextEdit");
export const TextEdit = later(() => loadTextEdit().then((all) => all.TextEdit));

/** What is only on the screen while the pointer is down. */
interface View {
  places?: ReadonlyMap<string, World>;
  guides?: readonly Guide[];
  /** To choose what is in it, or where a new shape goes. */
  box?: Rect;
  line?: World;
  /** Where a line can hold on. */
  sites?: readonly [number, number][];
  /** A border of a table: how far it was pulled. */
  pull?: { upright: boolean; at: number };
  turned?: number;
}
const IDLE: View = {};
export const ZOOMS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
const CURSORS = ["ns-resize", "nesw-resize", "ew-resize", "nwse-resize"];
const side = (name: string): [number, number] => [name.includes("e") ? 1 : name.includes("w") ? -1 : 0, name.includes("s") ? 1 : name.includes("n") ? -1 : 0];
const toRect = (x1: number, y1: number, x2: number, y2: number): Rect => ({ left: Math.min(x1, x2), top: Math.min(y1, y2), right: Math.max(x1, x2), bottom: Math.max(y1, y2) });
const toBoxOf = ({ left, top, right, bottom }: Rect) => ({ x: left, y: top, w: right - left, h: bottom - top });
/** A shape in a drawing of SmartArt is only there to be looked at. */
const reachable = (nodes: readonly Node[]) => [...walk(nodes)].filter((node) => !node.hidden && node.parent?.kind !== "locked");

export interface CanvasProps {
  s: Slides;
  zoom: number | "fit";
  onZoom(zoom: number): void;
  onScale(scale: number): void;
  onMenu(at: { x: number; y: number }): void;
  openLink(to: string): void;
  onLink(): void;
  children?: ReactNode;
}

export function Canvas({ s, zoom, onZoom, onScale, onMenu, openLink, onLink, children }: CanvasProps) {
  const { deck, scene, slide, nodes, keys, selected, editing, cells } = s;
  const stage = useRef<HTMLDivElement>(null);
  const { paper } = s;
  const [room, setRoom] = useState<{ w: number; h: number } | null>(null);
  const [view, setView] = useState<View>(IDLE);
  const [typed, setTyped] = useState<{ key: string; world: World } | null>(null);
  const size = deck.size();
  const [W, H] = [size.width / 9525, size.height / 9525];
  const edge = room && room.w < 560 ? 12 : 28;
  const scale = zoom === "fit" ? (room ? Math.max(0.05, Math.min((room.w - 2 * edge) / W, (room.h - 2 * edge) / H)) : 0.5) : zoom;

  useLayoutEffect(() => {
    const element = stage.current!;
    const measure = () => setRoom({ w: element.clientWidth, h: element.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(measure);
    seen.observe(element);
    return () => seen.disconnect();
  }, []);
  useEffect(() => onScale(scale), [onScale, scale]);

  // Pinching, or the wheel with ⌃: what is under the pointer stays there.
  const pin = useRef<{ x: number; y: number; at: [number, number] } | null>(null);
  const zoomBy = useRef((_by: number, _x: number, _y: number) => {});
  zoomBy.current = (by, x, y) => {
    pin.current = { x, y, at: toSlide({ clientX: x, clientY: y }) };
    onZoom(Math.min(4, Math.max(0.1, scale * by)));
  };
  useEffect(() => {
    const element = stage.current!;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      zoomBy.current(Math.exp(-event.deltaY / 100), event.clientX, event.clientY);
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);
  useLayoutEffect(() => {
    const now = pin.current;
    pin.current = null;
    if (!now) return;
    const box = paper.current!.getBoundingClientRect();
    stage.current!.scrollLeft += box.left + now.at[0] * scale - now.x;
    stage.current!.scrollTop += box.top + now.at[1] * scale - now.y;
  }, [scale]);

  // The editor for text is a file of its own. It is there before the first letter.
  const hasText = s.hasText;
  useEffect(() => void (hasText && loadTextEdit()), [hasText]);
  // Typing makes some shapes grow.
  if (typed && (!editing || editing.key !== typed.key)) setTyped(null);

  const live = view.places ?? (typed ? new Map([[typed.key, typed.world]]) : undefined);
  const places = placesOf(nodes, live);
  // The next slide comes in from the side it is on. Not while a key is held down.
  const was = useRef({ id: slide?.id, index: s.index, when: 0 });
  useLayoutEffect(() => {
    const old = was.current;
    was.current = { id: slide?.id, index: s.index, when: old.id === slide?.id ? old.when : performance.now() };
    if (old.id === slide?.id || !paper.current?.animate || was.current.when - old.when < 120 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const by = s.index < old.index ? -26 : 26;
    paper.current.animate([{ opacity: 0.1, translate: paper.current.closest("[data-narrow]") ? `${by}px 0` : `0 ${by}px` }, { opacity: 1, translate: "0 0" }], { duration: 200, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
  });
  const toSlide = ({ clientX, clientY }: { clientX: number; clientY: number }): [number, number] => {
    const box = paper.current!.getBoundingClientRect();
    return [(clientX - box.left) / scale, (clientY - box.top) / scale];
  };

  // A press that goes on. `move` is called at most once a frame.
  const track = (event: Press, move: (x: number, y: number, event: PointerEvent) => void, end: (moved: boolean, event: PointerEvent) => void) => {
    const element = stage.current!;
    const { clientX, clientY, pointerId } = event;
    element.setPointerCapture?.(pointerId);
    let [moved, frame] = [false, 0];
    let last: PointerEvent | null = null;
    const run = () => {
      frame = 0;
      if (last) move(...toSlide(last), last);
    };
    const onMove = (next: PointerEvent) => {
      if (!moved && Math.hypot(next.clientX - clientX, next.clientY - clientY) < 4) return;
      moved = true;
      last = next;
      frame ||= requestAnimationFrame(run);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("pointerup", onUp);
      element.removeEventListener("pointercancel", stop);
      document.removeEventListener("keydown", onKey, true);
      if (element.hasPointerCapture?.(pointerId)) element.releasePointerCapture(pointerId);
      setView(IDLE);
    };
    const onUp = (next: PointerEvent) => {
      if (moved) {
        last = next;
        run();
      }
      stop();
      end(moved, next);
    };
    const onKey = (key: KeyboardEvent) => {
      if (key.key !== "Escape") return;
      key.preventDefault();
      key.stopPropagation();
      stop();
    };
    element.addEventListener("pointermove", onMove);
    element.addEventListener("pointerup", onUp);
    element.addEventListener("pointercancel", stop);
    document.addEventListener("keydown", onKey, true);
  };

  const near = 6 / scale;
  /** The slide, and all shapes that stay where they are. */
  const stops = () => {
    const tops = new Set(selected.map(topOf));
    return stopsOf([s.bounds, ...nodes.filter((node) => !node.hidden && node.kind !== "line" && !tops.has(node)).map((node) => boundsOf(places.get(node.key)!))]);
  };
  /** With the connectors that hold on to what moves. */
  const show = (next: Map<string, World>, before: ReadonlyMap<string, World>, more: View = {}) => {
    const lines = connected(nodes, before, placesOf(nodes, next));
    setView({ ...more, places: lines.size ? new Map([...lines, ...next]) : next });
  };

  const startMove = (event: Press, list: readonly string[], click: (event: PointerEvent) => void) => {
    const before = placesOf(nodes);
    const from = toSlide(event);
    const start = union(list.map((key) => boundsOf(before.get(key)!)));
    const fixed = stops();
    let next = new Map<string, World>();
    let by: [number, number] = [0, 0];
    track(event, (x, y, now) => {
      let [dx, dy] = [x - from[0], y - from[1]];
      if (now.shiftKey) [dx, dy] = Math.abs(dx) > Math.abs(dy) ? [dx, 0] : [0, dy];
      const free = now.metaKey || now.ctrlKey;
      const found = free ? { x: 0, y: 0, guides: [] } : snap({ left: start.left + dx, right: start.right + dx, top: start.top + dy, bottom: start.bottom + dy }, fixed, near);
      by = [now.shiftKey && !dx ? 0 : dx + found.x, now.shiftKey && !dy ? 0 : dy + found.y];
      next = new Map(list.map((key) => [key, { ...before.get(key)!, cx: before.get(key)!.cx + by[0], cy: before.get(key)!.cy + by[1] }]));
      show(next, before, { guides: found.guides });
    }, (moved, now) => (!moved ? click(now) : now.altKey ? s.copyBy(...by) : s.move(next)));
  };

  const startSize = (event: Press, name: string) => {
    const before = placesOf(nodes);
    const one = selected.length === 1 ? selected[0]! : null;
    const all = one ? null : union(keys.map((key) => boundsOf(before.get(key)!)));
    const base: World = one ? before.get(one.key)! : { cx: (all!.left + all!.right) / 2, cy: (all!.top + all!.bottom) / 2, w: all!.right - all!.left, h: all!.bottom - all!.top, rot: 0, flipH: false, flipV: false };
    const [hx, hy] = side(name);
    const lock = one?.kind === "picture" && flag(at(one.el, "nvPicPr", "cNvPicPr", "picLocks"), "noChangeAspect");
    const grab = pointIn(base, ...toSlide(event));
    const off = [grab[0] - (hx * base.w) / 2, grab[1] - (hy * base.h) / 2] as const;
    const fixed = stops();
    let next = new Map<string, World>();
    track(event, (x, y, now) => {
      const corner = hx !== 0 && hy !== 0;
      const even = corner && now.shiftKey !== Boolean(lock);
      let guides: readonly Guide[] = [];
      if (!base.rot && !even && !now.metaKey && !now.ctrlKey) {
        const point = { left: x - off[0], right: x - off[0], top: y - off[1], bottom: y - off[1] };
        const found = snap(point, fixed, near, hx ? [point.left] : [], hy ? [point.top] : []);
        [x, y, guides] = [x + found.x, y + found.y, found.guides];
      }
      const [lx, ly] = pointIn(base, x, y);
      const both = now.altKey; // from its middle
      let w = hx ? Math.max(1, hx * (lx - off[0]) * (both ? 2 : 1) + (both ? 0 : base.w / 2)) : base.w;
      let h = hy ? Math.max(1, hy * (ly - off[1]) * (both ? 2 : 1) + (both ? 0 : base.h / 2)) : base.h;
      if (even && base.w && base.h) {
        const by = Math.max(w / base.w, h / base.h);
        [w, h] = [base.w * by, base.h * by];
      }
      const [cx, cy] = both ? [base.cx, base.cy] : pointOut(base, (hx * (w - base.w)) / 2, (hy * (h - base.h)) / 2);
      if (one) next = new Map([[one.key, { ...base, cx, cy, w, h }]]);
      else {
        const [kx, ky] = [w / (base.w || 1), h / (base.h || 1)];
        next = new Map(keys.map((key) => {
          const world = before.get(key)!;
          const lying = isUpright(world);
          return [key, { ...world, cx: cx + (world.cx - base.cx) * kx, cy: cy + (world.cy - base.cy) * ky, w: world.w * (lying ? ky : kx), h: world.h * (lying ? kx : ky) }];
        }));
      }
      show(next, before, { guides });
    }, (moved) => moved && s.move(next, "", true));
  };

  const startTurn = (event: Press, node: Node) => {
    const before = placesOf(nodes);
    const base = before.get(node.key)!;
    let next = new Map<string, World>();
    track(event, (x, y, now) => {
      let rot = (Math.atan2(y - base.cy, x - base.cx) / Math.PI) * 180 + 90;
      const step = now.shiftKey ? 15 : Math.abs(rot - Math.round(rot / 45) * 45) < 3 ? 45 : 1;
      rot = (Math.round(rot / step) * step + 360) % 360;
      next = new Map([[node.key, { ...base, rot }]]);
      show(next, before, { turned: rot });
    }, (moved) => moved && s.move(next));
  };

  // Lines hold on to the sides of shapes.
  const siteAt = (x: number, y: number, but?: string): { end: LineEnd | null; point: [number, number]; sites: [number, number][]; upright: boolean } => {
    const far = 14 / scale;
    let best = { end: null as LineEnd | null, point: [x, y] as [number, number], sites: [] as [number, number][], upright: false };
    let least = far;
    for (const node of reachable(nodes)) {
      if (node.key === but || node.kind === "line" || node.kind === "group") continue;
      const world = places.get(node.key)!;
      const { left, top, right, bottom } = boundsOf(world);
      if (x < left - far || x > right + far || y < top - far || y > bottom + far) continue;
      const sites = sitePoints(node, world);
      if (!best.end) best = { ...best, sites };
      sites.forEach((point, site) => {
        const distance = Math.hypot(point[0] - x, point[1] - y);
        if (distance < least) {
          least = distance;
          best = { end: { key: node.key, site }, point, sites, upright: Math.abs(point[1] - world.cy) * (right - left) > Math.abs(point[0] - world.cx) * (bottom - top) };
        }
      });
    }
    return best;
  };
  const straight = ([x, y]: readonly [number, number], [ox, oy]: readonly [number, number]): [number, number] => {
    const angle = (Math.round(Math.atan2(y - oy, x - ox) / (Math.PI / 4)) * Math.PI) / 4;
    const far = Math.hypot(x - ox, y - oy);
    return [ox + Math.cos(angle) * far, oy + Math.sin(angle) * far];
  };
  const startEnd = (event: Press, node: Node, i: 0 | 1) => {
    const ends = lineEnds(places.get(node.key)!);
    const other = ends[1 - i]!;
    let world = places.get(node.key)!;
    const [was, bends] = [isUpright(world), /^(bent|curved)/.test(presetOf(node.el, node.scene))];
    let end: LineEnd | null = null;
    track(event, (x, y, now) => {
      const found = siteAt(...(now.shiftKey ? straight([x, y], other) : ([x, y] as [number, number])), node.key);
      end = found.end;
      const upright = !i && found.end ? bends && found.upright : was;
      world = i ? lineFrom(other, found.point, upright) : lineFrom(found.point, other, upright);
      setView({ places: new Map([[node.key, world]]), sites: found.sites });
    }, (moved) => moved && s.moveLine(node.key, world, i ? [undefined, end] : [end, undefined]));
  };

  const startDraw = (event: Press) => {
    const what = s.drawing!;
    const from = toSlide(event);
    if (what.kind === "line") {
      const start = siteAt(...from);
      let world: World | undefined;
      let end: LineEnd | null = null;
      track(event, (x, y, now) => {
        const found = siteAt(...(now.shiftKey ? straight([x, y], start.point) : ([x, y] as [number, number])));
        end = found.end;
        world = lineFrom(start.point, found.point, start.upright && /^(bent|curved)/.test(what.preset));
        setView({ line: world, sites: found.sites });
      }, () => void s.draw(what, null, world ?? lineFrom(from, [from[0] + 160, from[1]]), [start.end, end]));
      return;
    }
    const fixed = stops();
    let box: Rect | null = null;
    track(event, (x, y, now) => {
      const found = now.metaKey || now.ctrlKey ? { x: 0, y: 0, guides: [] } : snap({ left: x, right: x, top: y, bottom: y }, fixed, near, [x], [y]);
      let [dx, dy] = [x + found.x - from[0], y + found.y - from[1]];
      if (now.shiftKey) {
        const most = Math.max(Math.abs(dx), Math.abs(dy));
        [dx, dy] = [Math.sign(dx || 1) * most, Math.sign(dy || 1) * most];
      }
      box = toRect(from[0], from[1], from[0] + dx, from[1] + dy);
      setView({ box, guides: found.guides });
    }, () => {
      const [w, h] = what.kind === "text" ? [W / 3, 40] : [H / 4, H / 4];
      s.draw(what, box ? toBoxOf(box) : { x: from[0] - (what.kind === "text" ? 0 : w / 2), y: from[1] - h / 2, w, h });
    });
  };

  const startChoose = (event: Press, add: boolean) => {
    const from = toSlide(event);
    const old = add ? keys : [];
    let box: Rect | null = null;
    track(event, (x, y) => setView({ box: (box = toRect(...from, x, y)) }), () => {
      if (!box) return;
      const { left, top, right, bottom } = box;
      const inside = nodes.filter((node) => {
        const one = boundsOf(places.get(node.key)!);
        return !node.hidden && one.left < right && one.right > left && one.top < bottom && one.bottom > top;
      });
      s.select([...new Set([...old, ...inside.map(({ key }) => key)])]);
    });
  };

  const cellOf = (target: Element | null): [number, number] | null => (target?.closest("[data-cell]")?.getAttribute("data-cell")?.split(",").map(Number) as [number, number] | undefined) ?? null;
  const startCells = (event: Press, node: Node, from: [number, number]) => {
    const click = { x: event.clientX, y: event.clientY };
    track(event, (_x, _y, now) => {
      const to = cellOf(document.elementFromPoint(now.clientX, now.clientY));
      if (to) s.setWholeCells({ top: Math.min(from[0], to[0]), left: Math.min(from[1], to[1]), bottom: Math.max(from[0], to[0]), right: Math.max(from[1], to[1]) });
    }, (moved) => !moved && s.editText(node.key, from.join(","), click));
  };
  // A table is as high as its texts make it, which only the browser knows.
  const [rows, setRows] = useState<readonly number[]>([]);
  useLayoutEffect(() => {
    const own = s.table ? Array.from(paper.current!.querySelectorAll<HTMLElement>(`[data-k="${CSS.escape(s.table.key)}"] tr`), (row) => row.offsetHeight) : [];
    if (own.join() !== rows.join()) setRows(own);
  });
  const startBorder = (event: Press, name: string) => {
    const world = places.get(s.table!.key)!;
    const table = tableOf(shownOf(s.table!));
    const [, kind, index] = /^(col|row)-(\d+)$/.exec(name)!;
    const upright = kind === "col";
    const wide = columnsOf(table).map((col) => num(col, "w"));
    const all = wide.reduce((sum, one) => sum + one, 0) || 1;
    const sizes = upright ? wide.map((one) => (one / all) * world.w) : [...rows];
    const i = Number(index);
    const start = sizes.slice(0, i + 1).reduce((sum, one) => sum + one, 0);
    const from = toSlide(event)[upright ? 0 : 1];
    let by = 0;
    track(event, (x, y) => {
      by = Math.max(12 - sizes[i]!, (upright ? x : y) - from);
      setView({ pull: { upright, at: start + by } });
    }, (moved) => {
      if (!moved) return;
      sizes[i]! += by;
      // The row has a least height, too: the one its text needs.
      if (upright) s.tools.widths(sizes);
      else s.tools.heights(sizes);
    });
  };

  const onPointerDown = (event: Press<HTMLDivElement>) => {
    const target = event.target as Element;
    const element = stage.current!;
    if (event.button !== 0 || target.closest(".ProseMirror, [data-popup-child], .bbmd-popup")) return;
    const box = element.getBoundingClientRect();
    if (target === element && (event.clientX - box.left > element.clientWidth || event.clientY - box.top > element.clientHeight)) return; // a scroll bar
    deck.live?.();
    if (!scene) return;
    if (s.drawing) return startDraw(event);
    const handle = target.closest("[data-handle]")?.getAttribute("data-handle");
    const one = selected[0];
    if (handle === "move") return startMove(event, keys, () => {});
    if (handle === "turn") return startTurn(event, one!);
    if (handle === "end0" || handle === "end1") return startEnd(event, one!, handle === "end0" ? 0 : 1);
    if (handle && /^(col|row)-/.test(handle)) return startBorder(event, handle);
    if (handle) return startSize(event, handle);

    const add = event.shiftKey || event.metaKey || event.ctrlKey;
    const link = target.closest("[data-to]")?.getAttribute("data-to");
    if (link && (event.metaKey || event.ctrlKey)) return openLink(link);
    const leaf = findNode(nodes, target.closest("[data-k]")?.getAttribute("data-k") ?? "");
    if (!leaf) {
      if (!add) s.select([]);
      return startChoose(event, add);
    }
    const chain: Node[] = [];
    for (let node: Node | null = leaf; node; node = node.parent) chain.unshift(node);
    // In a group that was opened, its shapes are chosen one by one.
    const open = chain.map((node) => node.parent !== null && selected.some(({ parent }) => parent === node.parent)).lastIndexOf(true);
    const node = chain[Math.max(0, open)]!;
    const was = keys.includes(node.key);
    if (add) return s.select(was ? keys.filter((key) => key !== node.key) : [...keys, node.key]);
    const cell = node.kind === "table" ? cellOf(target) : null;
    if (cell && was && keys.length === 1) return startCells(event, node, cell);
    if (!was) s.select([node.key]);
    const words = target.closest(".bbmd-slide-p") !== null;
    const click = { x: event.clientX, y: event.clientY };
    startMove(event, was ? keys : [node.key], () => {
      const deeper = chain[chain.indexOf(node) + 1];
      if (cell) s.editText(node.key, cell.join(","), click);
      else if (node.kind === "shape" && placeholderOf(shownOf(node)) && plainText(bodyOf(shownOf(node))) === "") s.editText(node.key, null, click);
      else if (!was) return;
      else if (keys.length > 1) s.select([node.key]);
      else if (deeper) s.select([deeper.key]);
      else if (words && node.kind === "shape") s.editText(node.key, null, click);
    });
  };
  const onDoubleClick = (event: React.MouseEvent) => {
    // The press was captured (track), so the event says it was on the stage.
    const target = document.elementFromPoint(event.clientX, event.clientY) ?? (event.target as Element);
    if (target.closest(".ProseMirror, [data-handle]") || editing) return;
    const node = findNode(nodes, target.closest("[data-k]")?.getAttribute("data-k") ?? "");
    if (node?.kind === "shape") s.editText(node.key, null, { x: event.clientX, y: event.clientY });
  };

  // Keys, when the slide has the focus and not a text on it.
  const anchor = useRef<[number, number]>([0, 0]);
  const goCell = (dy: number, dx: number, more: boolean) => {
    const table = tableOf(shownOf(s.table!));
    const now = cells!;
    const least = more ? [now.top === anchor.current[0] ? now.bottom : now.top, now.left === anchor.current[1] ? now.right : now.left] : [dy > 0 ? now.bottom : now.top, dx > 0 ? now.right : now.left];
    const [y, x] = [Math.min(rowsOf(table).length - 1, Math.max(0, least[0]! + dy)), Math.min(columnsOf(table).length - 1, Math.max(0, least[1]! + dx))];
    if (!more) anchor.current = [y, x];
    const [ay, ax] = anchor.current;
    s.setWholeCells({ top: Math.min(ay, y), bottom: Math.max(ay, y), left: Math.min(ax, x), right: Math.max(ax, x) });
  };
  const nextCell = (back: boolean): boolean => {
    if (!s.table || !cells) return false;
    const table = tableOf(shownOf(s.table));
    const [high, wide] = [rowsOf(table).length, columnsOf(table).length];
    let i = cells.top * wide + cells.left;
    do i += back ? -1 : 1;
    while (i >= 0 && i < high * wide && isCovered(cellAt(table, Math.floor(i / wide), i % wide)!));
    if (i < 0) return true;
    if (i >= high * wide) s.tools.row(true); // Tab in the last cell makes a new row
    s.editText(s.table.key, `${Math.floor(i / wide)},${i % wide}`, "all");
    return true;
  };
  const startTyping = (text: string | null) => {
    const one = selected.length === 1 ? selected[0]! : null;
    if (one?.kind === "table") s.editText(one.key, cells ? `${cells.top},${cells.left}` : "0,0", text === null ? "all" : { typed: text });
    else if (one?.kind === "shape") s.editText(one.key, null, text === null ? "all" : { typed: text });
    else return false;
    return true;
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.target !== stage.current) return;
    const { key, shiftKey } = event;
    const command = event.metaKey || event.ctrlKey;
    const arrow = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[key];
    const run = (): boolean => {
      if (command) {
        const letter = key.toLowerCase();
        if (letter === "a") s.select(nodes.filter((node) => !node.hidden).map((node) => node.key));
        else if (letter === "d" && keys.length) s.duplicate();
        else if (letter === "g") shiftKey ? s.ungroup() : s.group();
        else if (letter === "]" || letter === "}") s.order(shiftKey ? "front" : "forward");
        else if (letter === "[" || letter === "{") s.order(shiftKey ? "back" : "backward");
        else if (letter === "k" && keys.length) onLink();
        else return false;
        return true;
      }
      if (arrow) {
        const [dx, dy] = arrow as [number, number];
        if (cells) goCell(dy, dx, shiftKey);
        else if (keys.length) {
          const by = shiftKey ? 10 : 1;
          s.move(new Map(keys.map((one) => [one, { ...places.get(one)!, cx: places.get(one)!.cx + dx * by, cy: places.get(one)!.cy + dy * by }])), `nudge ${keys.join()}`);
        } else s.step(dx + dy);
        return true;
      }
      if (key === "PageDown" || key === "PageUp") return s.step(key === "PageDown" ? 1 : -1), true;
      if (key === "Delete" || key === "Backspace") return cells ? s.tools.empty() : s.remove(), true;
      if (key === "Escape") {
        if (s.drawing) s.setDrawing(null);
        else if (s.painting) s.paint(false);
        else if (cells) s.setCells(null);
        else if (selected[0]?.parent) s.select([selected[0].parent.key]);
        else if (keys.length) s.select([]);
        else return false;
        return true;
      }
      if (key === "Tab") {
        if (cells) return nextCell(shiftKey);
        const siblings = (selected[0]?.parent?.nodes ?? nodes).filter((node) => !node.hidden);
        const now = siblings.findIndex((node) => node.key === keys[0]);
        const next = siblings[now < 0 ? (shiftKey ? siblings.length - 1 : 0) : now + (shiftKey ? -1 : 1)];
        s.select(next ? [next.key] : []);
        return next !== undefined; // after the last one, the focus goes on
      }
      if (key === "Enter" || key === "F2") return selected[0]?.kind === "group" ? (s.select([selected[0].nodes[0]!.key]), true) : startTyping(null);
      if (key === "Process") return startTyping(""), false;
      return key.length === 1 && !event.altKey && startTyping(key);
    };
    if (run()) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const inText = (target: EventTarget) => (target as Element).closest?.(".ProseMirror, input, textarea") !== null;
  const onCopy = (event: React.ClipboardEvent, cut: boolean) => {
    if (inText(event.target)) return;
    const copied = s.copy();
    if (!copied) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", copied.text);
    event.clipboardData.setData(CLIP_TYPE, copied.id);
    if (cut) s.remove();
  };
  const onPaste = (event: React.ClipboardEvent) => {
    if (inText(event.target)) return;
    const { clipboardData: data } = event;
    event.preventDefault();
    if (s.paste(data.getData(CLIP_TYPE))) return;
    const pictures = Array.from(data.files).filter(({ type }) => type.startsWith("image/"));
    if (pictures.length) return pictures.forEach((file) => void s.addPicture(file, file.name));
    const text = data.getData("text/plain");
    if (text.trim()) s.addText(text);
  };

  const cursorOf = (name: (typeof HANDLES)[number], rot: number) => CURSORS[(((HANDLES.indexOf(name) - 1 + Math.round(rot / 45)) % 4) + 4) % 4];
  const handles = (world: World, turns: boolean) => {
    const [w, h] = [world.w * scale, world.h * scale];
    return (
      <>
        {HANDLES.filter((name) => name.length === 2 || (name === "n" || name === "s" ? w > 34 : h > 34)).map((name) => {
          const [x, y] = side(name);
          return <i key={name} data-handle={name} className="bbmd-slide-handle" style={{ left: ((x + 1) / 2) * w, top: ((y + 1) / 2) * h, cursor: cursorOf(name, world.rot) }} />;
        })}
        {turns ? <i data-handle="turn" className="bbmd-slide-turn" data-tip="Turn (⇧: in steps)" style={{ left: w / 2 }} /> : null}
      </>
    );
  };
  const frame = (world: World, height = world.h): CSSProperties => ({ width: world.w * scale, height: height * scale, transform: `translate(${(world.cx - world.w / 2) * scale}px, ${(world.cy - world.h / 2) * scale}px) rotate(${world.rot}deg)` });
  const tableHeight = s.table && rows.length ? rows.reduce((sum, one) => sum + one, 0) : null;
  const all = selected.length > 1 ? union(keys.map((key) => boundsOf(places.get(key)!))) : null;
  const said = editing ? "Editing text" : drawingText(s) ?? (selected.length === 1 ? `${selected[0]!.name || selected[0]!.kind} selected` : selected.length ? `${selected.length} shapes selected` : "");

  return (
    <div ref={stage} tabIndex={0} role="group" aria-roledescription="slide" aria-label={slide ? `Slide ${s.index + 1}` : "No slides"} className="bbmd-slide-stage" data-draws={s.drawing ? "" : undefined} onPointerDownCapture={() => paper.current?.getAnimations?.().forEach((one) => one.finish())} onPointerDown={onPointerDown} onDoubleClick={onDoubleClick} onKeyDown={onKeyDown} onCopy={(event) => onCopy(event, false)} onCut={(event) => onCopy(event, true)} onPaste={onPaste}
      onContextMenu={(event) => {
        const target = event.target as Element;
        if (target.closest(".ProseMirror") && !editing?.cell) return; // the browser's own has the spelling
        event.preventDefault();
        const byKey = event.clientX === 0 && event.clientY === 0;
        const node = findNode(nodes, target.closest("[data-k]")?.getAttribute("data-k") ?? "");
        const cell = cellOf(target);
        const box = paper.current!.getBoundingClientRect();
        if (!target.closest("[data-handle]") && !byKey) {
          const chosen = node && (keys.includes(node.key) ? node : topOf(node));
          if (!chosen) s.select([]);
          else if (!keys.includes(chosen.key)) s.select([chosen.key]);
          if (cell && node && !(keys.includes(node.key) && cells && cell[0] >= cells.top && cell[0] <= cells.bottom && cell[1] >= cells.left && cell[1] <= cells.right)) s.select([node.key], { cells: { top: cell[0], left: cell[1], bottom: cell[0], right: cell[1] } });
        }
        onMenu(byKey ? { x: box.left + 40, y: box.top + 40 } : { x: event.clientX, y: event.clientY });
      }}
      onDragOver={(event) => event.dataTransfer.types.includes("Files") && event.preventDefault()}
      onDrop={(event) => {
        const pictures = Array.from(event.dataTransfer.files).filter(({ type }) => type.startsWith("image/"));
        if (!pictures.length) return;
        event.preventDefault();
        const [x, y] = toSlide(event);
        pictures.forEach((file, i) => void s.addPicture(file, file.name, { x: x + i * 20, y: y + i * 20 }));
      }}
    >
      {slide && scene && room ? (
        <div className="bbmd-slide-mat" style={{ padding: edge }}>
          <div ref={paper} className="bbmd-slide-paper" style={{ width: W * scale, height: H * scale }}>
            <div style={{ position: "absolute", width: W, height: H, transform: `scale(${scale})`, transformOrigin: "0 0" }}>
              <SlideView deck={deck} path={slide.path} revision={revisionOf(deck, slide.path)} mode="edit" live={live} busy={editing} number={s.index + 1} />
              {editing ? <Typing key={`${slide.id} ${editing.key} ${editing.cell}`} s={s} scene={scene} places={places} paper={paper} onSize={(world) => setTyped({ key: editing.key, world })} onTab={nextCell} onLink={onLink} onDone={() => stage.current?.focus({ preventScroll: true })} /> : null}
            </div>
            <div className="bbmd-slide-over">
              {selected.map((node) => {
                const world = places.get(node.key)!;
                if (node.kind === "line" && selected.length === 1) return lineEnds(world).map(([x, y], i) => <i key={i} data-handle={`end${i}`} className="bbmd-slide-handle bbmd-slide-end" style={{ left: x * scale, top: y * scale }} />);
                const alone = selected.length === 1;
                const height = node === s.table && tableHeight ? tableHeight : world.h;
                return (
                  <div key={node.key} className="bbmd-slide-frame" data-editing={editing ? "" : undefined} style={{ ...frame(world, height), transformOrigin: "50% 50%" }}>
                    {["n", "e", "s", "w"].map((name) => <i key={name} data-handle="move" data-side={name} className="bbmd-slide-side" />)}
                    {node === s.table ? <TableOver node={node} world={world} rows={rows} cells={editing ? null : cells} scale={scale} /> : null}
                    {alone ? handles({ ...world, h: height }, node.kind !== "table" && node.kind !== "chart") : null}
                  </div>
                );
              })}
              {all ? <div className="bbmd-slide-frame bbmd-slide-frame-all" style={frame({ cx: (all.left + all.right) / 2, cy: (all.top + all.bottom) / 2, w: all.right - all.left, h: all.bottom - all.top, rot: 0, flipH: false, flipV: false })}>{handles({ cx: 0, cy: 0, w: all.right - all.left, h: all.bottom - all.top, rot: 0, flipH: false, flipV: false }, false)}</div> : null}
              {view.guides?.map(({ upright, at: place, from, to }, i) => <i key={i} className="bbmd-slide-guide" style={upright ? { left: place * scale, top: from * scale, width: 1, height: (to - from) * scale } : { top: place * scale, left: from * scale, height: 1, width: (to - from) * scale }} />)}
              {view.box ? <i className="bbmd-slide-choose" style={{ left: view.box.left * scale, top: view.box.top * scale, width: (view.box.right - view.box.left) * scale, height: (view.box.bottom - view.box.top) * scale }} /> : null}
              {view.line ? <svg className="bbmd-slide-new-line"><line {...(([[x1, y1], [x2, y2]]) => ({ x1: x1 * scale, y1: y1 * scale, x2: x2 * scale, y2: y2 * scale }))(lineEnds(view.line))} /></svg> : null}
              {view.sites?.map(([x, y], i) => <i key={i} className="bbmd-slide-site" style={{ left: x * scale, top: y * scale }} />)}
              {view.pull && s.table ? (({ cx, cy, w, h }) => <i className="bbmd-slide-guide" style={view.pull!.upright ? { left: (cx - w / 2 + view.pull!.at) * scale, top: (cy - h / 2) * scale, width: 1, height: (tableHeight ?? h) * scale } : { left: (cx - w / 2) * scale, top: (cy - h / 2 + view.pull!.at) * scale, height: 1, width: w * scale }} />)(places.get(s.table.key)!) : null}
              {view.turned !== undefined ? <span className="bbmd-slide-angle">{Math.round(view.turned)}°</span> : null}
            </div>
          </div>
        </div>
      ) : null}
      {children}
      <span role="status" className="sr-only">{said}</span>
    </div>
  );
}
const drawingText = (s: Slides) => (s.drawing ? `Drag on the slide to draw: ${s.drawing.kind === "text" ? "text box" : s.drawing.label}` : null);

function TableOver({ node, world, rows, cells, scale }: { node: Node; world: World; rows: readonly number[]; cells: Cells | null; scale: number }) {
  const table = tableOf(shownOf(node));
  const wide = columnsOf(table).map((col) => num(col, "w"));
  const all = wide.reduce((sum, one) => sum + one, 0) || 1;
  const sum = (list: readonly number[], to: number) => list.slice(0, to).reduce((a, b) => a + b, 0);
  const x = (column: number) => (sum(wide, column) / all) * world.w * scale;
  const y = (row: number) => sum(rows, row) * scale;
  return (
    <>
      {cells ? <i className="bbmd-slide-cells" style={{ left: x(cells.left), top: y(cells.top), width: x(cells.right + 1) - x(cells.left), height: y(cells.bottom + 1) - y(cells.top) }} /> : null}
      {wide.map((_, i) => <i key={`c${i}`} data-handle={`col-${i}`} className="bbmd-slide-border" style={{ left: x(i + 1) - 3, top: 0, width: 6, height: "100%", cursor: "col-resize", display: i === wide.length - 1 ? "none" : undefined }} />)}
      {rows.map((_, i) => <i key={`r${i}`} data-handle={`row-${i}`} className="bbmd-slide-border" style={{ top: y(i + 1) - 3, left: 0, height: 6, width: "100%", cursor: "row-resize", display: i === rows.length - 1 ? "none" : undefined }} />)}
    </>
  );
}

/** The text that has the caret, where it is on the slide. */
function Typing({ s, scene, places, paper, onSize, onTab, onLink, onDone }: { s: Slides; scene: Scene; places: ReadonlyMap<string, World>; paper: React.RefObject<HTMLElement | null>; onSize(world: World): void; onTab(back: boolean): boolean; onLink(): void; onDone(): void }) {
  const { key, cell, start } = s.editing!;
  const [td, setTd] = useState<Element | null>(null);
  const node = findNode(s.nodes, key);
  const el = node && shownOf(node);
  const table = cell && el ? tableOf(el) : null;
  const [y, x] = (cell ?? "0,0").split(",").map(Number) as [number, number];
  const box = table ? cellAt(table, y, x) : null;
  const body = !el ? null : cell ? at(box, "txBody") : bodyOf(el);
  const gone = body === null;
  const { select } = s;
  useEffect(() => void (gone && select([])), [gone, select]);
  useLayoutEffect(() => {
    if (cell) setTd(paper.current!.querySelector(`[data-k="${CSS.escape(key)}"] [data-cell="${cell}"]`));
  }, [cell, key, paper, s.version]);
  if (!node || !el || !body) return null;
  const world = places.get(key)!;
  const same = {
    deck: s.deck, scene, body, start,
    label: `Text of ${node.name || "the shape"}`,
    onReady: s.setHandle, onSelection: s.looked, onType: s.typed, onLink,
    onUndo: (redo: boolean) => (redo ? s.redo() : s.undo()),
    onDone: () => {
      s.setEditing(null);
      onDone();
    },
  };
  if (table) {
    if (!box || !td?.isConnected) return null;
    const { color, bold, italic } = cellLooks(table, scene, rowsOf(table).length, columnsOf(table).length)(box, y, x, num(box, "rowSpan", 1), num(box, "gridSpan", 1));
    return createPortal(<Suspense><TextEdit {...same} look={cellLookOf(box, scene, { color, font: null, bold, italic })} onTab={onTab} /></Suspense>, td);
  }
  const [look, text] = [bodyLook(el, scene), lookOf(el, scene)];
  const { cx, cy, w, h, rot, flipH, flipV } = world;
  return (
    <div className="bbmd-slide-shape bbmd-slide-typing" style={{ width: w, height: h, transform: `translate(${cx - w / 2}px, ${cy - h / 2}px)${rot ? ` rotate(${rot}deg)` : ""}` }}>
      <div className="bbmd-slide-text" style={boxStyle(look, areaOf(geometryOf(lookOfShape(el, scene).form, w, h), w, h, flipH), flipV)}>
        <Suspense>
          <TextEdit {...same} look={text} fit={look} style={innerStyle(look, paragraphsOf(body)[0] ?? null, text)}
            onSize={(size: TextSize) => {
              const own = placesOf(s.nodes).get(key)!;
              const next = grown(own, size, look);
              if (next !== own || places.get(key) !== own) onSize(next);
            }}
            onWrite={(size: TextSize) => writeFit(scene, node, size, look)}
          />
        </Suspense>
      </div>
    </div>
  );
}
