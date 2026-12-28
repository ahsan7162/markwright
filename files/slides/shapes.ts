// The shapes of a slide: where they are, in groups too, and what can be done with them. Sizes here are in pixels.
import { EMU_PER_PX } from "../office/package";
import { type Deck } from "./deck";
import { sitesOf } from "./geometry";
import { ancestorsOf, placeholderOf, type Scene } from "./scene";
import { plainText } from "./text";
import { A, all, at, deep, esc, flag, kids, make, need, num, P, part, put, rid, strip, write } from "./xml";

/** In its parent: a slide, or the inside of a group. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Degrees, clockwise. */
  rot: number;
  flipH: boolean;
  flipV: boolean;
}
/** On the slide, whatever groups it is in. */
export interface World {
  cx: number;
  cy: number;
  w: number;
  h: number;
  rot: number;
  flipH: boolean;
  flipV: boolean;
}
export type Kind = "shape" | "line" | "picture" | "table" | "chart" | "group" | "locked";
export interface Node {
  /** The id in the file, which programs should not use twice, but do. */
  key: string;
  el: Element;
  kind: Kind;
  name: string;
  scene: Scene;
  box: Box;
  /** The inside of a group, which its box is drawn from. */
  inside: { x: number; y: number; w: number; h: number } | null;
  nodes: Node[];
  parent: Node | null;
  hidden: boolean;
  /** Where its place is written: an element with `xfrm` in it, or that gets one. */
  holders: { parent: Element; ns: string }[];
}

export const nvOf = (el: Element) => at(kids(el).find(({ localName }) => /^nv/.test(localName)), "cNvPr");
export const spPrOf = (el: Element) => at(el, "spPr") ?? at(el, "grpSpPr");
const xfrmOf = (el: Element) => (el.localName === "graphicFrame" ? at(el, "xfrm") : at(spPrOf(el), "xfrm"));
const px = (value: number) => value / EMU_PER_PX;
const emu = (value: number) => Math.round(value * EMU_PER_PX);
const holderOf = (el: Element) => (el.localName === "graphicFrame" ? { parent: el, ns: P } : { parent: spPrOf(el) ?? el, ns: A });

function boxOf(el: Element, scene: Scene): Box {
  const xfrm = [el, ...ancestorsOf(el, scene)].map(xfrmOf).find((one) => at(one, "off")) ?? null;
  const [off, ext] = [at(xfrm, "off"), at(xfrm, "ext")];
  return { x: px(num(off, "x")), y: px(num(off, "y")), w: px(num(ext, "cx")), h: px(num(ext, "cy")), rot: num(xfrm, "rot") / 60000, flipH: flag(xfrm, "flipH"), flipV: flag(xfrm, "flipV") };
}
const DRAWN = new Set(["sp", "cxnSp", "pic", "graphicFrame", "grpSp", "AlternateContent", "contentPart"]);
const uriOf = (el: Element) => at(el, "graphic", "graphicData")?.getAttribute("uri") ?? "";

export const nodesOf = (scene: Scene): readonly Node[] => scene.deck.memo("nodes", scene.path, () => read(at(scene.root, "cSld", "spTree") ?? at(scene.root, "spTree"), scene, null, new Map(), ""));

function read(tree: Element | null, scene: Scene, parent: Node | null, seen: Map<string, number>, before: string): Node[] {
  return kids(tree).filter(({ localName }) => DRAWN.has(localName)).flatMap((el): Node[] => {
    // Shapes of newer versions are there twice: as they are, and as older ones see them.
    const alternatives = el.localName === "AlternateContent" ? [at(el, "Fallback"), at(el, "Choice")].flatMap(kids).filter(({ localName }) => DRAWN.has(localName)) : [];
    const shown = alternatives[0] ?? el;
    if (shown.localName === "AlternateContent") return [];
    const nv = nvOf(shown);
    const id = nv?.getAttribute("id") ?? "0";
    const times = (seen.get(id) ?? 0) + 1;
    seen.set(id, times);
    const uri = uriOf(shown);
    const kind: Kind =
      alternatives.length || shown.localName === "contentPart" ? "locked"
      : shown.localName === "sp" ? "shape"
      : shown.localName === "cxnSp" ? "line"
      : shown.localName === "pic" ? "picture"
      : shown.localName === "grpSp" ? "group"
      : at(shown, "graphic", "graphicData", "tbl") ? "table"
      : uri.endsWith("/chart") ? "chart"
      : "locked";
    const node: Node = { key: `${before}${times > 1 ? `${id}~${times}` : id}`, el, kind, name: nv?.getAttribute("name") || "", scene, box: boxOf(shown, scene), inside: null, nodes: [], parent, hidden: flag(nv, "hidden"), holders: (alternatives.length ? alternatives : [shown]).map(holderOf) };
    if (kind === "group") {
      const xfrm = xfrmOf(shown);
      const [off, ext] = [at(xfrm, "chOff"), at(xfrm, "chExt")];
      node.inside = ext ? { x: px(num(off, "x")), y: px(num(off, "y")), w: px(num(ext, "cx")), h: px(num(ext, "cy")) } : { ...node.box };
      node.nodes = read(shown, scene, node, seen, before);
    } else if (kind === "locked" && uri.endsWith("/diagram")) {
      // SmartArt: PowerPoint keeps a drawing of it beside its data.
      const drawing = drawingOf(shown, scene);
      if (drawing) {
        node.inside = { x: 0, y: 0, w: node.box.w, h: node.box.h };
        node.nodes = read(at(drawing.root, "spTree"), drawing, node, new Map(), `${node.key}/`);
      }
    }
    return [node];
  });
}
function drawingOf(el: Element, scene: Scene): Scene | null {
  const data = scene.deck.relOf(scene.path, rid(at(el, "graphic", "graphicData", "relIds"), "dm"));
  const id = data && scene.deck.has(data.target) ? deep(scene.deck.xml(data.target), "dataModelExt")[0]?.getAttribute("relId") : null;
  const rel = id ? scene.deck.relOf(scene.path, id) : null;
  return rel && scene.deck.has(rel.target) ? { ...scene, path: rel.target, root: scene.deck.xml(rel.target).documentElement } : null;
}
/** What is drawn for it: itself, or what older programs show. */
export const shownOf = (node: Node): Element => (node.el.localName === "AlternateContent" ? (kids(at(node.el, "Fallback")).find(({ localName }) => DRAWN.has(localName)) ?? kids(at(node.el, "Choice")).find(({ localName }) => DRAWN.has(localName))!) : node.el);

const above = (el: Element, name: string): Element | null => (!el.parentElement || el.parentElement.localName === name ? el.parentElement : above(el.parentElement, name));

export function* walk(nodes: readonly Node[]): Generator<Node> {
  for (const node of nodes) {
    yield node;
    yield* walk(node.nodes);
  }
}
export const findNode = (nodes: readonly Node[], key: string): Node | null => {
  for (const node of walk(nodes)) if (node.key === key) return node;
  return null;
};
/** The group at the top that it is in, or itself. */
export const topOf = (node: Node): Node => (node.parent ? topOf(node.parent) : node);

// From the inside of a group to the slide, and back

const turn = (x: number, y: number, degrees: number): [number, number] => {
  if (!degrees) return [x, y];
  const angle = (degrees / 180) * Math.PI;
  return [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];
};
const scaleOf = (group: World, inside: NonNullable<Node["inside"]>) => ({ sx: inside.w ? group.w / inside.w : 1, sy: inside.h ? group.h / inside.h : 1 });
const round = (degrees: number) => ((degrees % 360) + 360) % 360;

export function toWorld(box: Box, parent: World | null, inside: Node["inside"]): World {
  const [mx, my] = [box.x + box.w / 2, box.y + box.h / 2];
  if (!parent || !inside) return { cx: mx, cy: my, w: box.w, h: box.h, rot: box.rot, flipH: box.flipH, flipV: box.flipV };
  const { sx, sy } = scaleOf(parent, inside);
  const [u, v] = [(mx - inside.x) * sx - parent.w / 2, (my - inside.y) * sy - parent.h / 2];
  const [x, y] = turn(parent.flipH ? -u : u, parent.flipV ? -v : v, parent.rot);
  return { cx: parent.cx + x, cy: parent.cy + y, w: box.w * sx, h: box.h * sy, rot: round(parent.rot + (parent.flipH !== parent.flipV ? -box.rot : box.rot)), flipH: box.flipH !== parent.flipH, flipV: box.flipV !== parent.flipV };
}
export function toBox(world: World, parent: World | null, inside: Node["inside"]): Box {
  if (!parent || !inside) return { x: world.cx - world.w / 2, y: world.cy - world.h / 2, w: world.w, h: world.h, rot: world.rot, flipH: world.flipH, flipV: world.flipV };
  const { sx, sy } = scaleOf(parent, inside);
  const [x, y] = turn(world.cx - parent.cx, world.cy - parent.cy, -parent.rot);
  const [u, v] = [parent.flipH ? -x : x, parent.flipV ? -y : y];
  const [w, h] = [world.w / (sx || 1), world.h / (sy || 1)];
  const rot = round(world.rot - parent.rot);
  return { x: (u + parent.w / 2) / (sx || 1) + inside.x - w / 2, y: (v + parent.h / 2) / (sy || 1) + inside.y - h / 2, w, h, rot: parent.flipH !== parent.flipV ? round(-rot) : rot, flipH: world.flipH !== parent.flipH, flipV: world.flipV !== parent.flipV };
}
/** Of every shape, by its key. `live`: places while the user drags, before they are in the file. */
export function placesOf(nodes: readonly Node[], live?: ReadonlyMap<string, World>): Map<string, World> {
  const out = new Map<string, World>();
  const go = (list: readonly Node[], parent: World | null, inside: Node["inside"]) => {
    for (const node of list) {
      const world = live?.get(node.key) ?? toWorld(node.box, parent, inside);
      out.set(node.key, world);
      if (node.nodes.length) go(node.nodes, world, node.inside);
    }
  };
  go(nodes, null, null);
  return out;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
/** The upright box around it. */
export function boundsOf({ cx, cy, w, h, rot }: World): Rect {
  const angle = (rot / 180) * Math.PI;
  const [cos, sin] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))];
  const [x, y] = [(w * cos + h * sin) / 2, (w * sin + h * cos) / 2];
  return { left: cx - x, top: cy - y, right: cx + x, bottom: cy + y };
}
export const union = (rects: readonly Rect[]): Rect => rects.reduce((a, b) => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) }));
export const pointIn = ({ cx, cy, rot }: World, x: number, y: number) => turn(x - cx, y - cy, -rot);
export const pointOut = ({ cx, cy, rot }: World, x: number, y: number): [number, number] => {
  const [a, b] = turn(x, y, rot);
  return [cx + a, cy + b];
};

// Changes. Each is called in `deck.edit`, and ends with `touch`.

export function writeBox(node: Node, box: Box) {
  for (const { parent, ns } of node.holders) {
    let xfrm = at(parent, "xfrm");
    if (!xfrm) {
      xfrm = make(parent, ns, "xfrm");
      if (parent.localName === "graphicFrame") parent.insertBefore(xfrm, at(parent, "graphic"));
      else put(parent, xfrm);
    }
    write(xfrm, { rot: Math.round(box.rot * 60000) % 21600000 || null, flipH: box.flipH ? 1 : null, flipV: box.flipV ? 1 : null });
    const [off, ext] = [at(xfrm, "off") ?? make(xfrm, A, "off"), at(xfrm, "ext") ?? make(xfrm, A, "ext")];
    const old = { w: num(ext, "cx"), h: num(ext, "cy") };
    write(off, { x: emu(box.x), y: emu(box.y) });
    write(ext, { cx: Math.max(0, emu(box.w)), cy: Math.max(0, emu(box.h)) });
    xfrm.prepend(off, ext);
    if (node.kind === "table") stretchTable(node.el, emu(box.w) / (old.w || 1), emu(box.h) / (old.h || 1));
  }
}
function stretchTable(el: Element, byWidth: number, byHeight: number) {
  const table = at(el, "graphic", "graphicData", "tbl");
  if (Math.abs(byWidth - 1) > 1e-4) for (const col of all(at(table, "tblGrid"), "gridCol")) write(col, { w: num(col, "w") * byWidth });
  if (Math.abs(byHeight - 1) > 1e-4) for (const row of all(table, "tr")) write(row, { h: num(row, "h") * byHeight });
}

/** Writes new places. Groups around them fit again, and connectors stay at the shapes they hold on to. */
export function setPlaces(scene: Scene, changed: ReadonlyMap<string, World>) {
  const nodes = nodesOf(scene);
  const before = placesOf(nodes);
  const groups = new Set<Node>();
  for (const [key, world] of changed) {
    const node = findNode(nodes, key);
    if (!node) continue;
    writeBox(node, toBox(world, node.parent ? before.get(node.parent.key)! : null, node.parent?.inside ?? null));
    if (node.parent) groups.add(node.parent);
  }
  scene.deck.touch(scene.path);
  for (const group of groups) fitGroup(scene, group.key);
  followConnectors(scene, before);
}
/** A group is as large as what is in it. */
function fitGroup(scene: Scene, key: string) {
  const nodes = nodesOf(scene);
  const group = findNode(nodes, key);
  if (!group?.inside || !group.nodes.length) return;
  const all = union(group.nodes.map((node) => boundsOf(toWorld(node.box, null, null))));
  const world = placesOf(nodes).get(key)!;
  const { sx, sy } = scaleOf(world, group.inside);
  const middle = toWorld({ x: all.left, y: all.top, w: all.right - all.left, h: all.bottom - all.top, rot: 0, flipH: false, flipV: false }, world, group.inside);
  const next: World = { ...world, cx: middle.cx, cy: middle.cy, w: (all.right - all.left) * sx, h: (all.bottom - all.top) * sy };
  writeBox(group, toBox(next, group.parent ? placesOf(nodes).get(group.parent.key)! : null, group.parent?.inside ?? null));
  const xfrm = need(spPrOf(group.el)!, A, "xfrm");
  strip(xfrm, "chOff", "chExt");
  xfrm.append(make(xfrm, A, "chOff", { x: emu(all.left), y: emu(all.top) }), make(xfrm, A, "chExt", { cx: emu(all.right - all.left), cy: emu(all.bottom - all.top) }));
  scene.deck.touch(scene.path);
  if (group.parent) fitGroup(scene, group.parent.key);
}

const idOf = (key: string) => key.split("~")[0]!;
const endsOf = (el: Element) => [at(el, "nvCxnSpPr", "cNvCxnSpPr", "stCxn"), at(el, "nvCxnSpPr", "cNvCxnSpPr", "endCxn")] as const;
export const presetOf = (el: Element, scene: Scene) => [el, ...ancestorsOf(el, scene)].map((one) => at(spPrOf(one), "prstGeom")?.getAttribute("prst")).find(Boolean) ?? "rect";
/** On the slide: the places of a shape where a connector can hold on. */
export function sitePoints(node: Node, world: World): [number, number][] {
  return sitesOf(node.kind === "shape" ? presetOf(node.el, node.scene) : "rect").map(([x, y]) => pointOut(world, (world.flipH ? 0.5 - x : x - 0.5) * world.w, (world.flipV ? 0.5 - y : y - 0.5) * world.h));
}
/** Where a line starts and ends. */
export const lineEnds = (world: World): [[number, number], [number, number]] => {
  const [x, y] = [((world.flipH ? 1 : -1) * world.w) / 2, ((world.flipV ? 1 : -1) * world.h) / 2];
  return [pointOut(world, x, y), pointOut(world, -x, -y)];
};
/** `upright`: a bent line leaves up or down, and not to the side. PowerPoint turns it for that. */
export const lineFrom = ([x1, y1]: readonly [number, number], [x2, y2]: readonly [number, number], upright = false): World => {
  const [cx, cy, wide, high] = [(x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1), Math.abs(y2 - y1)];
  return upright ? { cx, cy, w: high, h: wide, rot: 90, flipH: y2 < y1, flipV: x2 > x1 } : { cx, cy, w: wide, h: high, rot: 0, flipH: x2 < x1, flipV: y2 < y1 };
};
export const isUpright = ({ rot }: World) => Math.abs((rot % 180) - 90) < 45;

/** The connectors that hold on to shapes that are somewhere else now, and where they go. */
export function connected(nodes: readonly Node[], before: ReadonlyMap<string, World>, places: ReadonlyMap<string, World>): Map<string, World> {
  const lines = [...walk(nodes)].filter(({ kind, el }) => kind === "line" && endsOf(el).some(Boolean));
  const out = new Map<string, World>();
  if (!lines.length) return out;
  const byId = new Map([...walk(nodes)].map((node) => [idOf(node.key), node]));
  for (const node of lines) {
    const ends = lineEnds(places.get(node.key)!);
    let moved = false;
    endsOf(node.el).forEach((end, i) => {
      const other = end ? byId.get(end.getAttribute("id") ?? "") : undefined;
      if (!other) return;
      const [was, now] = [before.get(other.key), places.get(other.key)!];
      if (was && JSON.stringify(was) === JSON.stringify(now)) return;
      const point = sitePoints(other, now)[num(end, "idx")];
      if (!point) return;
      ends[i] = point;
      moved = true;
    });
    if (moved) out.set(node.key, lineFrom(...ends, isUpright(places.get(node.key)!)));
  }
  return out;
}
function followConnectors(scene: Scene, before: ReadonlyMap<string, World>) {
  const nodes = nodesOf(scene);
  const places = placesOf(nodes);
  const moved = connected(nodes, before, places);
  for (const [key, world] of moved) {
    const node = findNode(nodes, key)!;
    writeBox(node, toBox(world, node.parent ? places.get(node.parent.key)! : null, node.parent?.inside ?? null));
  }
  if (moved.size) scene.deck.touch(scene.path);
}
/** `to`: the shape and the number of its place. Null: it holds on to nothing. */
export function setEnd(node: Node, end: 0 | 1, to: { key: string; site: number } | null) {
  const holder = at(node.el, "nvCxnSpPr", "cNvCxnSpPr");
  if (!holder) return;
  const name = end ? "endCxn" : "stCxn";
  strip(holder, name);
  if (to) put(holder, make(holder, A, name, { id: idOf(to.key), idx: to.site }));
}

export const treeOf = (scene: Scene) => at(scene.root, "cSld", "spTree")!;
export const freeId = (root: Element) => Math.max(1, ...deep(root, "cNvPr").map((el) => num(el, "id"))) + 1;

/** Puts a new shape on top of the others, and returns its key. `xml` has `ID` where its number goes. */
export function insertShape(scene: Scene, xml: string): string {
  const id = freeId(scene.root);
  const tree = treeOf(scene);
  tree.insertBefore(part(tree, xml.replaceAll("ID", String(id))), at(tree, "extLst"));
  scene.deck.touch(scene.path);
  return String(id);
}
const place = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => `<a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/>`;
const STYLE = (line: number, fill: number, font: string) => `<p:style><a:lnRef idx="${line}"><a:schemeClr val="accent1">${line > 1 ? '<a:shade val="50000"/>' : ""}</a:schemeClr></a:lnRef><a:fillRef idx="${fill}"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="${font}"/></a:fontRef></p:style>`;
export const shapeXml = (preset: string, name: string, box: { x: number; y: number; w: number; h: number }) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="ID" name="${esc(name)} ID"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>${place(box)}</a:xfrm><a:prstGeom prst="${preset}"><a:avLst/></a:prstGeom></p:spPr>${STYLE(2, 1, "lt1")}<p:txBody><a:bodyPr rtlCol="0" anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`;
export const textBoxXml = (box: { x: number; y: number; w: number; h: number }, text = "") =>
  `<p:sp><p:nvSpPr><p:cNvPr id="ID" name="TextBox ID"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>${place(box)}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" rtlCol="0"><a:spAutoFit/></a:bodyPr><a:lstStyle/>${text.split(/\r?\n/).map((line) => `<a:p>${line ? `<a:r><a:rPr lang="en-US"/><a:t>${esc(line)}</a:t></a:r>` : '<a:endParaRPr lang="en-US"/>'}</a:p>`).join("")}</p:txBody></p:sp>`;
export const lineXml = (preset: string, name: string, world: World, arrow: boolean) =>
  `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="ID" name="${esc(name)} ID"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm${world.flipH ? ' flipH="1"' : ""}${world.flipV ? ' flipV="1"' : ""}>${place({ x: world.cx - world.w / 2, y: world.cy - world.h / 2, w: world.w, h: world.h })}</a:xfrm><a:prstGeom prst="${preset}"><a:avLst/></a:prstGeom><a:ln w="19050">${arrow ? '<a:tailEnd type="triangle"/>' : ""}</a:ln></p:spPr>${STYLE(1, 0, "tx1")}</p:cxnSp>`;
export const pictureXml = (rel: string, name: string, box: { x: number; y: number; w: number; h: number }) =>
  `<p:pic><p:nvPicPr><p:cNvPr id="ID" name="Picture ID" descr="${esc(name)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm>${place(box)}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;

/** Takes out shapes, with their animations, and the pictures, charts and links nothing else uses. */
export function removeShapes(scene: Scene, keys: readonly string[]) {
  const nodes = nodesOf(scene);
  const ids = new Set<string>();
  const parents = new Set<string>();
  for (const key of keys) {
    const node = findNode(nodes, key);
    if (!node) continue;
    for (const el of deep(node.el, "cNvPr")) ids.add(el.getAttribute("id") ?? "");
    node.el.remove();
    if (node.parent) parents.add(node.parent.key);
  }
  dropAnimations(scene.root, ids);
  for (const el of [...deep(scene.root, "stCxn"), ...deep(scene.root, "endCxn")]) if (ids.has(el.getAttribute("id") ?? "")) el.remove();
  scene.deck.touch(scene.path);
  for (const key of parents) {
    // A group without anything in it goes, too.
    const group = findNode(nodesOf(scene), key);
    if (group && !group.nodes.length) removeShapes(scene, [key]);
    else fitGroup(scene, key);
  }
  scene.deck.tidy(scene.path);
}
/** An effect for a shape that is gone makes PowerPoint repair the file. */
function dropAnimations(root: Element, ids: ReadonlySet<string>) {
  const timing = at(root, "timing");
  if (!timing) return;
  for (const target of deep(timing, "spTgt")) {
    if (!ids.has(target.getAttribute("spid") ?? "")) continue;
    let step: Element | null = target.parentElement;
    while (step && step !== timing && !(step.localName === "par" && at(step, "cTn")?.hasAttribute("presetID"))) step = step.parentElement;
    if (step === timing) step = above(target, "par");
    // Then what is empty without it.
    while (step && step !== timing) {
      const up: Element | null = step.parentElement;
      step.remove();
      const holder: Element | null = up?.localName === "childTnLst" && !up.children.length ? (up.parentElement?.parentElement ?? null) : null;
      if (holder?.localName === "seq" || holder?.localName === "par") step = holder;
      else break;
    }
  }
  const builds = at(timing, "bldLst");
  for (const build of kids(builds)) if (ids.has(build.getAttribute("spid") ?? "")) build.remove();
  if (builds && !builds.children.length) builds.remove();
  if (!deep(timing, "tgtEl").length) timing.remove();
}

/** `to`: to the front or the back, or one step. */
export function orderShapes(scene: Scene, keys: readonly string[], to: "front" | "forward" | "backward" | "back") {
  const nodes = keys.map((key) => findNode(nodesOf(scene), key)).filter((node): node is Node => node !== null);
  const isShape = (el: Element | null) => el !== null && DRAWN.has(el.localName);
  const inOrder = [...nodes].sort((a, b) => (a.el.compareDocumentPosition(b.el) & 4 ? -1 : 1)).map(({ el }) => el);
  if (to === "back" || to === "forward") inOrder.reverse();
  for (const el of inOrder) {
    const siblings = kids(el.parentElement).filter(isShape);
    const index = siblings.indexOf(el);
    if (to === "front") siblings[siblings.length - 1]!.after(el);
    else if (to === "back") siblings[0]!.before(el);
    else {
      const next = siblings[index + (to === "forward" ? 1 : -1)];
      if (!next || inOrder.includes(next)) continue;
      if (to === "forward") next.after(el);
      else next.before(el);
    }
  }
  scene.deck.touch(scene.path);
}

export const canGroup = (nodes: readonly Node[]) => nodes.length > 1 && nodes.every((node) => node.parent === nodes[0]!.parent && node.kind !== "table" && !placeholderOf(shownOf(node)));
export function groupShapes(scene: Scene, keys: readonly string[]): string {
  const nodes = [...walk(nodesOf(scene))].filter(({ key }) => keys.includes(key));
  const box = union(nodes.map((node) => boundsOf(toWorld(node.box, null, null))));
  const id = freeId(scene.root);
  const size = place({ x: box.left, y: box.top, w: box.right - box.left, h: box.bottom - box.top });
  const group = part(scene.root, `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${id}" name="Group ${id}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm>${size}${size.replace("a:off", "a:chOff").replace("a:ext", "a:chExt")}</a:xfrm></p:grpSpPr></p:grpSp>`);
  nodes[nodes.length - 1]!.el.after(group);
  group.append(...nodes.map(({ el }) => el));
  scene.deck.touch(scene.path);
  return String(id);
}
/** Returns the keys of what was in them. */
export function ungroupShapes(scene: Scene, keys: readonly string[]): string[] {
  const nodes = nodesOf(scene);
  const out: string[] = [];
  const ids = new Set<string>();
  for (const key of keys) {
    const group = findNode(nodes, key);
    if (group?.kind !== "group") continue;
    // In the space of the group's own parent.
    const world = toWorld(group.box, null, null);
    for (const node of group.nodes) {
      writeBox(node, toBox(toWorld(node.box, world, group.inside), null, null));
      group.el.before(node.el);
      out.push(node.key);
    }
    ids.add(idOf(group.key));
    group.el.remove();
  }
  dropAnimations(scene.root, ids);
  scene.deck.touch(scene.path);
  return out;
}

// Copies

const XMLNS = "http://www.w3.org/2000/xmlns/";
interface Copied {
  /** The shapes as text, in the order of the slide. */
  xml: string[];
  worlds: World[];
  rels: { id: string; type: string; target: string; external: boolean }[];
  /** Each part they need, with its own relationships. */
  parts: Map<string, { bytes: Uint8Array; type: string; rels: { id: string; type: string; target: string; external: boolean }[] }>;
  from: { deck: Deck; path: string };
  text: string;
}
export type { Copied };
export function copyShapes(scene: Scene, keys: readonly string[]): Copied {
  const { deck, path } = scene;
  const nodes = [...walk(nodesOf(scene))].filter(({ key }) => keys.includes(key));
  const places = placesOf(nodesOf(scene));
  const used = new Set(nodes.flatMap(({ el }) => [el, ...deep(el, "*")]).flatMap((el) => Array.from(el.attributes).filter(({ namespaceURI }) => namespaceURI?.endsWith("/relationships")).map(({ value }) => value)));
  const copied: Copied = { xml: [], worlds: [], rels: deck.rels(path).filter(({ id }) => used.has(id)), parts: new Map(), from: { deck, path }, text: nodes.map((node) => textOf(node)).filter(Boolean).join("\n") };
  for (const node of nodes) {
    const el = node.el.cloneNode(true) as Element;
    // Away from its layout, it needs its place in itself.
    writeBox({ ...node, el, holders: node.el.localName === "AlternateContent" ? kids(el).flatMap(kids).filter(({ localName }) => DRAWN.has(localName)).map(holderOf) : [holderOf(el)] }, toBox(places.get(node.key)!, null, null));
    // Alone, it has to say itself what its prefixes mean, also those that are only named in `Requires`.
    const prefixes = new Set([el, ...deep(el, "*")].flatMap((one) => [one.prefix, ...Array.from(one.attributes, ({ prefix }) => prefix), ...(one.getAttribute("Requires") ?? "").split(/\s+/)]));
    for (const prefix of prefixes) {
      const uri = prefix && !/^xml(ns)?$/.test(prefix) && node.el.lookupNamespaceURI(prefix);
      if (uri) el.setAttributeNS(XMLNS, `xmlns:${prefix}`, uri);
    }
    copied.xml.push(new XMLSerializer().serializeToString(el));
    copied.worlds.push(places.get(node.key)!);
  }
  const take = (target: string) => {
    if (copied.parts.has(target) || !deck.has(target)) return;
    const rels = deck.rels(target);
    copied.parts.set(target, { bytes: deck.bytes(target), type: deck.typeOf(target) ?? "application/xml", rels });
    for (const rel of rels) if (!rel.external) take(rel.target);
  };
  // A link to a slide only works in its own file.
  for (const rel of copied.rels) if (!rel.external && !rel.type.endsWith("/slide")) take(rel.target);
  return copied;
}
/** Returns the keys of the new shapes. `by`: moved by this much. */
export function pasteShapes(scene: Scene, copied: Copied, by: { x: number; y: number }): string[] {
  const { deck, path } = scene;
  const made = new Map<string, string>();
  const add = (target: string): string => {
    const known = made.get(target);
    if (known) return known;
    const source = copied.parts.get(target)!;
    // The same picture is only once in a file.
    if (/\/media\//.test(target)) {
      const image = deck.has(target) && deck === copied.from.deck ? target : source.type.startsWith("image/") ? deck.addImage("ppt", source.bytes, source.type) : null;
      if (image) return made.set(target, image) && image;
    }
    const [, before = target, after = ""] = /^(.*?)\d*(\.[^./]+)$/.exec(target) ?? [];
    const copy = deck.free(before, after);
    made.set(target, copy);
    deck.add(copy, source.bytes, source.type);
    if (source.rels.length) {
      const rows = source.rels.map((rel) => `<Relationship Id="${esc(rel.id)}" Type="${esc(rel.type)}" Target="${esc(rel.external ? rel.target : copied.parts.has(rel.target) ? `/${add(rel.target)}` : `/${rel.target}`)}"${rel.external ? ' TargetMode="External"' : ""}/>`);
      deck.set(copy.replace(/([^/]+)$/, "_rels/$1.rels"), `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rows.join("")}</Relationships>`);
    }
    return copy;
  };
  const ids = new Map<string, string>();
  for (const rel of copied.rels) {
    const own = deck === copied.from.deck && deck.has(rel.target) && rel.type.endsWith("/slide");
    if (rel.external || own || copied.parts.has(rel.target)) ids.set(rel.id, deck.addRel(path, rel.type, rel.external || own ? rel.target : add(rel.target), rel.external));
  }
  const tree = treeOf(scene);
  let free = freeId(scene.root);
  const numbers = new Map<string, string>();
  const elements = copied.xml.map((xml) => part(tree, xml));
  for (const el of elements) for (const { name, localName, namespaceURI, value } of Array.from(el.attributes)) if (namespaceURI === XMLNS && tree.lookupNamespaceURI(localName) === value) el.removeAttribute(name);
  const places = new Set(deep(tree, "ph").map((ph) => `${ph.getAttribute("type")} ${ph.getAttribute("idx")}`));
  for (const el of elements) {
    for (const one of deep(el, "cNvPr")) {
      const id = one.getAttribute("id") ?? "";
      // The two forms of a newer shape have the same number.
      if (!numbers.has(id) || !above(one, "AlternateContent")) numbers.set(id, String(free++));
      one.setAttribute("id", numbers.get(id)!);
    }
    for (const one of [el, ...deep(el, "*")]) {
      for (const attribute of Array.from(one.attributes)) {
        if (!attribute.namespaceURI?.endsWith("/relationships")) continue;
        const id = ids.get(attribute.value);
        if (id) attribute.value = id;
        else if (/^hlink/.test(one.localName)) one.remove();
      }
    }
    // The layout has one place for each placeholder; a second one keeps its look, but not its place.
    const ph = placeholderOf(el);
    if (ph && places.has(`${ph.getAttribute("type")} ${ph.getAttribute("idx")}`)) ph.setAttribute("idx", "4294967295");
  }
  for (const el of elements) for (const end of [...deep(el, "stCxn"), ...deep(el, "endCxn")]) {
    const id = numbers.get(end.getAttribute("id") ?? "");
    if (id) end.setAttribute("id", id);
    else end.remove();
  }
  for (const el of elements) {
    tree.insertBefore(el, at(tree, "extLst"));
    for (const one of el.localName === "AlternateContent" ? kids(el).flatMap(kids).filter(({ localName }) => DRAWN.has(localName)) : [el]) {
      const off = at(xfrmOf(one), "off");
      if (off && (by.x || by.y)) write(off, { x: num(off, "x") + emu(by.x), y: num(off, "y") + emu(by.y) });
    }
  }
  deck.touch(path);
  return elements.map((el) => nvOf(el.localName === "AlternateContent" ? kids(el).flatMap(kids).find(({ localName }) => DRAWN.has(localName))! : el)?.getAttribute("id") ?? "").filter(Boolean);
}

/** What people can read in it. */
export function textOf(node: Node): string {
  if (node.nodes.length) return node.nodes.map(textOf).filter(Boolean).join("\n");
  const table = at(node.el, "graphic", "graphicData", "tbl");
  if (table) return all(table, "tr").map((row) => all(row, "tc").map((cell) => plainText(at(cell, "txBody")).replace(/\n/g, " ")).join(" | ")).join("\n");
  return plainText(at(shownOf(node), "txBody"));
}

/** `edge`: to the edge or the middle of the selection, or of the slide when only one is chosen. */
export function aligned(worlds: ReadonlyMap<string, World>, edge: "left" | "center" | "right" | "top" | "middle" | "bottom", slide: Rect): Map<string, World> {
  const box = worlds.size > 1 ? union([...worlds.values()].map(boundsOf)) : slide;
  return new Map([...worlds].map(([key, world]) => {
    const own = boundsOf(world);
    const dx = edge === "left" ? box.left - own.left : edge === "right" ? box.right - own.right : edge === "center" ? (box.left + box.right - own.left - own.right) / 2 : 0;
    const dy = edge === "top" ? box.top - own.top : edge === "bottom" ? box.bottom - own.bottom : edge === "middle" ? (box.top + box.bottom - own.top - own.bottom) / 2 : 0;
    return [key, { ...world, cx: world.cx + dx, cy: world.cy + dy }];
  }));
}
/** As wide, or as high, as the first one. The top left corner stays, unless the shape is turned. */
export function sameSize(worlds: ReadonlyMap<string, World>, what: "w" | "h" | "both"): Map<string, World> {
  const [first] = worlds.values();
  return new Map([...worlds].map(([key, world]) => {
    const w = what === "h" ? world.w : first!.w;
    const h = what === "w" ? world.h : first!.h;
    return [key, { ...world, w, h, ...(world.rot % 360 ? {} : { cx: world.cx + (w - world.w) / 2, cy: world.cy + (h - world.h) / 2 }) }];
  }));
}
/** The same gap between all of them. */
export function distributed(worlds: ReadonlyMap<string, World>, down: boolean): Map<string, World> {
  const [from, to] = down ? (["top", "bottom"] as const) : (["left", "right"] as const);
  const list = [...worlds].map(([key, world]) => ({ key, world, own: boundsOf(world) })).sort((a, b) => a.own[from] + a.own[to] - b.own[from] - b.own[to]);
  const all = union(list.map(({ own }) => own));
  const gap = (all[to] - all[from] - list.reduce((sum, { own }) => sum + own[to] - own[from], 0)) / Math.max(1, list.length - 1);
  let place = all[from];
  return new Map(list.map(({ key, world, own }) => {
    const by = place - own[from];
    place += own[to] - own[from] + gap;
    return [key, { ...world, ...(down ? { cy: world.cy + by } : { cx: world.cx + by }) }];
  }));
}
