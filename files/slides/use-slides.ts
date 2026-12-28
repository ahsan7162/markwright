// The state of the editor and all that can be done in it. The canvas, the small slides and the tools share it.
import { isText } from "../../opener/place";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { EditorProps } from "../editor";
import { NS, REL, imageType } from "../office/package";
import { Deck, type Place, type SlideRef } from "./deck";
import { measureText, writeFit } from "./fit";
import { addressesToLinks } from "./links";
import { addSlide, changeLayout, duplicateSlides, hideSlides, layoutOf, needNotes, setBackground } from "./ops";
import { colorXml, placeholderOf, sceneOf, typeOfPlaceholder, type Scene } from "./scene";
import { aligned, canGroup, copyShapes, distributed, findNode, groupShapes, insertShape, lineFrom, lineXml, nodesOf, nvOf, orderShapes, pasteShapes, pictureXml, placesOf, removeShapes, sameSize, setEnd, setPlaces, shapeXml, shownOf, textBoxXml, textOf, ungroupShapes, walk, type Copied, type Node, type World } from "./shapes";
import { giveLook, lookFrom, textLook, type Look } from "./looks";
import { cellLookOf, lookOfShape } from "./SlideView";
import { addColumn, addRow, cellsIn, columnsOf, fillCells, isCovered, mergeCells, removeColumns, removeRows, rowsOf, splitCell, tableOf, tableXml, whole, type Cells } from "./table";
import { cellLooks } from "./table-look";
import { bodyLook, bodyOf, inlinesOf, lookOf, paragraphsOf, plainText, type TextLook } from "./text";
import { changeBody, setAnchor, setFit, stateOfBody, type Anchor, type TextChange, type TextState } from "./text-change";
import type { TextHandle } from "./TextEdit";
import { A, at, deep, FILL_NAMES, make, need, num, part, put, strip, write } from "./xml";

export type Start = { x: number; y: number } | "all" | { typed: string };
/** The text that is being edited. */
export interface Editing {
  key: string;
  /** Of a table, such as `1,2`. */
  cell: string | null;
  start: Start;
}
/** What the next press on the canvas draws. */
export type Drawing = { kind: "shape"; preset: string; label: string } | { kind: "text" } | { kind: "line"; preset: string; label: string; arrow: boolean };
export interface LineEnd {
  key: string;
  site: number;
}
export type LineChange = { color?: string | null; width?: number; dash?: string; head?: string; tail?: string };

/** Also from one file to another. */
let clip: { id: string; copied: Copied } | null = null;
export const CLIP_TYPE = "application/x-markwright-shapes";

export function useSlides({ text, onDirty, onChat, onNotice, place: kept }: EditorProps) {
  const [deck] = useState(() => new Deck(text));
  const version = useSyncExternalStore(deck.onChange, () => deck.version);
  const slides = deck.slides();
  const [slideId, setSlideId] = useState<string | null>(() => (slides.find(({ id }) => id === kept.was("slide", isText)) ?? slides[0])?.id ?? null);
  const [chosen, setChosen] = useState<readonly string[]>(slideId ? [slideId] : []);
  useEffect(() => kept.keep({ slide: slideId ?? undefined }), [kept, slideId]);
  const [wanted, setKeys] = useState<readonly string[]>([]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [cells, setCells] = useState<Cells | null>(null);
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const look = useRef<Look | null>(null);
  const [painting, setPainting] = useState(false);
  const [handle, setHandle] = useState<TextHandle | null>(null);
  const [, setLooked] = useState(0);
  const quiet = useRef(false);

  const index = Math.max(0, slides.findIndex(({ id }) => id === slideId));
  const slide: SlideRef | null = slides[index] ?? null;
  const scene: Scene | null = slide && sceneOf(deck, slide.path);
  const nodes = scene ? nodesOf(scene) : [];
  const keys = useMemo(() => wanted.filter((key) => findNode(nodes, key)), [wanted, nodes]);
  const selected = useMemo(() => keys.map((key) => findNode(nodes, key)!), [keys, nodes]);
  deck.place = { slide: slide?.id ?? null, shapes: keys };

  useEffect(() => deck.onChange(() => void (quiet.current || onDirty())), [deck, onDirty]);
  useEffect(() => () => deck.dispose(), [deck]);

  const select = useCallback((next: readonly string[], more: { cells?: Cells | null; editing?: Editing | null } = {}) => {
    setKeys(next);
    setCells(more.cells ?? null);
    setEditing(more.editing ?? null);
  }, []);
  const goTo = useCallback((id: string | null, shapes: readonly string[] = []) => {
    setSlideId(id);
    setChosen(id ? [id] : []);
    select(shapes);
  }, [select]);
  const back = (place: Place | null, shapes = true) => {
    if (!place) return;
    if (editing && place.slide === slide?.id && findNode(nodesOf(sceneOf(deck, slide!.path)), editing.key)) return; // the text goes on
    const id = place.slide && deck.slides().some((one) => one.id === place.slide) ? place.slide : (deck.slides()[Math.min(index, deck.slides().length - 1)]?.id ?? null);
    goTo(id, shapes ? place.shapes : []);
  };

  // An error in an edit leaves the file as it was, and says so.
  const edit = <T,>(does: () => T, key = ""): T | null => {
    try {
      return deck.edit(does, key);
    } catch (cause) {
      onNotice(`That didn't work, and nothing was changed: ${cause instanceof Error ? cause.message : String(cause)}`);
      return null;
    }
  };

  // Texts. Without a caret in one, a change is for all of the chosen shapes.

  /** What has text in it: shapes, also in groups, and cells. */
  const texts = useMemo(() => {
    const out: { node: Node; body: Element; look: () => TextLook }[] = [];
    for (const node of walk(selected)) {
      if (node.parent?.kind === "locked" || node.kind === "locked") continue;
      const table = node.kind === "table" ? tableOf(shownOf(node)) : null;
      if (table) {
        const [rows, columns] = [rowsOf(table).length, columnsOf(table).length];
        const looks = cellLooks(table, node.scene, rows, columns);
        rowsOf(table).forEach((row, y) => Array.from(row.children).filter(({ localName }) => localName === "tc").forEach((cell, x) => {
          if (isCovered(cell) || (cells && (y < cells.top || y > cells.bottom || x < cells.left || x > cells.right))) return;
          const body = at(cell, "txBody");
          if (body) out.push({ node, body, look: () => { const { color, bold, italic } = looks(cell, y, x, num(cell, "rowSpan", 1), num(cell, "gridSpan", 1)); return cellLookOf(cell, node.scene, { color, font: null, bold, italic }); } });
        }));
        continue;
      }
      const body = bodyOf(shownOf(node));
      if (body && !out.some((one) => one.body === body)) out.push({ node, body, look: () => lookOf(shownOf(node), node.scene) });
    }
    return out;
  }, [selected, cells]);
  const unfit = useRef<{ keys: string[]; key: string } | null>(null);
  const steps = useRef(0);
  const changeText = (change: (look: TextLook) => TextChange) => {
    if (handle) {
      const own = texts.find(({ node }) => node.key === editing?.key);
      return handle.apply(change(own?.look() ?? lookOf(scene!.root, scene!)));
    }
    if (!texts.length || !scene) return;
    const key = `text ${(steps.current += 1)}`;
    edit(() => {
      for (const { body, look } of texts) {
        changeBody(body, change(look()));
        addressesToLinks(body, deck, scene.path);
      }
      deck.touch(scene.path);
      deck.tidy(scene.path);
    }, key);
    unfit.current = { keys: [...new Set(texts.map(({ node }) => node.key))], key };
  };
  /** Puts the caret in a text. A shape that never had one gets it. */
  const editText = (key: string, cell: string | null, start: Start) => {
    const node = findNode(nodes, key);
    if (!node || !scene || (node.kind !== "shape" && !cell)) return;
    const el = shownOf(node);
    if (!cell && !bodyOf(el)) edit(() => {
      put(el, part(el, `<p:txBody><a:bodyPr rtlCol="0" anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:endParaRPr lang="en-US"/></a:p></p:txBody>`));
      deck.touch(scene.path);
    });
    const [y, x] = (cell ?? "0,0").split(",").map(Number) as [number, number];
    select([key], { cells: cell ? whole(tableOf(el), { top: y, left: x, bottom: y, right: x }) : null, editing: { key, cell, start } });
  };
  /** The element the slide is in. */
  const paper = useRef<HTMLDivElement | null>(null);
  // Larger letters need a larger shape, or have to shrink. It is a part of the same step.
  useLayoutEffect(() => {
    const now = unfit.current;
    unfit.current = null;
    if (!now || !scene || !paper.current) return;
    for (const key of now.keys) {
      const node = findNode(nodesOf(scene), key);
      const inner = paper.current.querySelector<HTMLElement>(`[data-k="${CSS.escape(key)}"] > .bbmd-slide-text > div`);
      if (!node || node.kind !== "shape" || !inner) continue;
      const look = bodyLook(shownOf(node), scene);
      const size = measureText(inner, look);
      if (size) edit(() => { writeFit(scene, node, size, look); deck.touch(scene.path); }, now.key);
    }
  });
  const textState: TextState | null = useMemo(() => {
    if (handle) return null;
    const states = texts.slice(0, 40).map(({ body, look }) => stateOfBody(body, look()));
    if (!states.length) return null;
    const first = { ...states[0]! };
    for (const state of states.slice(1)) for (const name of Object.keys(first) as (keyof TextState)[]) if (first[name] !== state[name]) (first as Record<string, unknown>)[name] = typeof first[name] === "boolean" ? false : name === "bullet" ? "none" : null;
    return first;
  }, [handle, texts]);

  // Pictures

  const put_ = async (file: Blob, name: string, spot?: { x: number; y: number }) => {
    if (!scene || !slide) return;
    const picture = await toOffice(file).catch(() => null);
    if (!picture) return onNotice(`${name || "This"} isn't a picture Markwright can read.`);
    const { width, height } = deck.size();
    const [W, H] = [width / 9525, height / 9525];
    const hole = selected[0] && placeholderOf(shownOf(selected[0])) && plainText(bodyOf(shownOf(selected[0]))) === "" && /^(pic|obj)$/.test(typeOfPlaceholder(placeholderOf(shownOf(selected[0]))!)) ? selected[0] : null;
    const room = hole ? placesOf(nodes).get(hole.key)! : { cx: spot?.x ?? W / 2, cy: spot?.y ?? H / 2, w: W * 0.8, h: H * 0.8 };
    const by = Math.min(hole ? Infinity : 1, room.w / picture.width, room.h / picture.height);
    const [w, h] = [picture.width * by, picture.height * by];
    const key = edit(() => {
      const path = deck.addImage("ppt", picture.bytes, picture.type);
      const rel = deck.addRel(slide.path, `${REL}/image`, path);
      if (hole) removeShapes(scene, [hole.key]);
      return insertShape(scene, pictureXml(rel, name, { x: room.cx - w / 2, y: room.cy - h / 2, w, h }));
    });
    if (key) select([key]);
  };
  const replacePicture = async (file: Blob, name: string) => {
    const node = selected[0];
    if (node?.kind !== "picture" || !scene) return;
    const picture = await toOffice(file).catch(() => null);
    if (!picture) return onNotice(`${name || "This"} isn't a picture Markwright can read.`);
    const world = placesOf(nodes).get(node.key)!;
    edit(() => {
      const fill = at(node.el, "blipFill")!;
      const blip = need(fill, A, "blip");
      blip.setAttributeNS(NS.r, "r:embed", deck.addRel(scene.path, `${REL}/image`, deck.addImage("ppt", picture.bytes, picture.type)));
      // The old picture can be there a second time, in another format.
      strip(blip, "extLst");
      strip(fill, "srcRect");
      // It fills the same frame. What is too much of it is cut off at both sides.
      const [wide, frame] = [picture.width / picture.height, world.w / world.h];
      const [side, top] = wide > frame ? [Math.round((1 - frame / wide) * 50_000), 0] : [0, Math.round((1 - wide / frame) * 50_000)];
      if (side || top) {
        const crop = blip.ownerDocument.createElementNS(A, "a:srcRect");
        for (const [name, part] of [["l", side], ["t", top], ["r", side], ["b", top]] as const) if (part) crop.setAttribute(name, String(part));
        blip.after(crop);
      }
      deck.tidy(scene.path);
    });
  };

  // Shapes

  const bounds = { left: 0, top: 0, right: deck.size().width / 9525, bottom: deck.size().height / 9525 };
  const places = () => placesOf(nodes);
  const worldsOf = (list: readonly string[]) => new Map(list.map((key) => [key, places().get(key)!]));
  /** `sized`: texts have to fit again. */
  const move = (changed: ReadonlyMap<string, World>, key = "", sized = false) => {
    if (!scene || !changed.size) return;
    const step = key || `place ${(steps.current += 1)}`;
    edit(() => setPlaces(scene, changed), step);
    if (sized) unfit.current = { keys: [...changed.keys()], key: step };
  };
  const insert = (xml: string, start?: Start) => {
    if (!scene) return null;
    const key = edit(() => insertShape(scene, xml));
    if (key) select([key], { editing: start ? { key, cell: null, start } : null });
    setDrawing(null);
    return key;
  };
  const middle = (w: number, h: number) => ({ x: (bounds.right - w) / 2, y: (bounds.bottom - h) / 2, w, h });
  const draw = (what: Drawing, box: { x: number; y: number; w: number; h: number } | null, line?: World, ends: readonly (LineEnd | null)[] = []) => {
    if (what.kind === "text") return insert(textBoxXml(box ?? middle(bounds.right / 3, 40)), "all");
    if (what.kind === "line") {
      const world = line ?? lineFrom([bounds.right * 0.35, bounds.bottom / 2], [bounds.right * 0.65, bounds.bottom / 2]);
      setDrawing(null);
      const key = scene && edit(() => {
        const key = insertShape(scene, lineXml(what.preset, what.label, world, what.arrow));
        holdOn(key, ends);
        return key;
      });
      if (key) select([key]);
      return key;
    }
    return insert(shapeXml(what.preset, what.label, box ?? middle(bounds.bottom / 3, bounds.bottom / 3)));
  };
  const holdOn = (key: string, ends: readonly (LineEnd | null | undefined)[]) => {
    const node = findNode(nodesOf(scene!), key)!;
    ends.forEach((end, i) => end !== undefined && setEnd(node, i as 0 | 1, end));
    deck.touch(scene!.path);
  };
  /** `ends`: what they hold on to now. Undefined: as before. */
  const moveLine = (key: string, world: World, ends: readonly (LineEnd | null | undefined)[]) => scene && edit(() => {
    holdOn(key, ends);
    setPlaces(scene, new Map([[key, world]]));
  });
  const remove = () => {
    if (!scene || !keys.length) return;
    edit(() => removeShapes(scene, keys));
    select([]);
  };
  const copy = (): { text: string; id: string } | null => {
    if (!scene || !keys.length) return null;
    clip = { id: String(Math.random()), copied: copyShapes(scene, keys) };
    return { text: clip.copied.text, id: clip.id };
  };
  const pasteCopied = (copied: Copied, x: number, y = x) => {
    if (!scene) return;
    const made = edit(() => pasteShapes(scene, copied, { x, y }));
    if (made) select(made);
  };
  const paste = (id: string): boolean => {
    if (clip?.id !== id) return false;
    // On the same slide, not right on top of the first.
    pasteCopied(clip.copied, clip.copied.from.path === scene?.path && clip.copied.from.deck === deck ? 16 : 0);
    return true;
  };
  /** A copy of the chosen shapes, that far away. */
  const copyBy = (x: number, y: number) => scene && pasteCopied(copyShapes(scene, keys), x, y);
  const duplicate = () => scene && keys.length && pasteCopied(copyShapes(scene, keys), 16);
  const shapesToPaint = () => [...walk(selected)].filter(({ kind, parent }) => (kind === "shape" || kind === "line" || kind === "picture") && parent?.kind !== "locked");
  const setFill = (color: string | null) => {
    if (!scene) return;
    edit(() => {
      for (const node of walk(selected)) if (node.kind === "table") {
        const table = tableOf(shownOf(node))!;
        fillCells(cellsIn(table, cells ?? { top: 0, left: 0, bottom: rowsOf(table).length, right: columnsOf(table).length }), color, scene);
      }
      for (const { el, kind } of shapesToPaint()) {
        if (kind === "line") continue;
        const spPr = need(el, el.namespaceURI!, "spPr");
        const old = lookOfShape(el, scene).fill;
        strip(spPr, ...FILL_NAMES);
        put(spPr, color ? part(spPr, `<a:solidFill>${colorXml(color, scene, old.kind === "solid" ? old.color[3] : 1)}</a:solidFill>`) : make(spPr, A, "noFill"));
      }
      deck.touch(scene.path);
      deck.tidy(scene.path);
    });
  };
  const setOpacity = (share: number) => {
    if (!scene) return;
    edit(() => {
      for (const { el, kind } of shapesToPaint()) {
        if (kind === "picture") {
          const blip = at(el, "blipFill", "blip");
          if (!blip) continue;
          strip(blip, "alphaModFix");
          if (share < 1) blip.prepend(make(blip, A, "alphaModFix", { amt: share * 100000 }));
          continue;
        }
        const spPr = need(el, el.namespaceURI!, "spPr");
        let fill = at(spPr, "solidFill");
        const now = lookOfShape(el, scene).fill;
        if (!fill && now.kind === "solid") fill = put(spPr, part(spPr, `<a:solidFill>${colorXml(`#${now.color.slice(0, 3).map((one) => Math.round(one).toString(16).padStart(2, "0")).join("")}`, scene)}</a:solidFill>`));
        const colors = fill ? [fill.firstElementChild!] : deep(at(spPr, "gradFill", "gsLst") ?? spPr, "gs").map((gs) => gs.firstElementChild!);
        for (const color of colors) {
          strip(color, "alpha");
          if (share < 1) color.append(make(color, A, "alpha", { val: share * 100000 }));
        }
      }
      deck.touch(scene.path);
    }, "opacity");
  };
  const setLine = (change: LineChange) => {
    if (!scene) return;
    edit(() => {
      for (const { el } of shapesToPaint()) {
        const ln = need(need(el, el.namespaceURI!, "spPr"), A, "ln");
        if (change.color !== undefined) {
          strip(ln, "noFill", "solidFill", "gradFill", "pattFill");
          put(ln, change.color ? part(ln, `<a:solidFill>${colorXml(change.color, scene)}</a:solidFill>`) : make(ln, A, "noFill"));
        }
        if (change.width !== undefined) {
          write(ln, { w: change.width * 12700 });
          // A width for no line makes one.
          if (!lookOfShape(el, scene).line && !at(ln, "noFill")) put(ln, part(ln, `<a:solidFill>${colorXml(scene.theme.colors[scene.map.tx1!]!, scene)}</a:solidFill>`));
        }
        if (change.dash) {
          strip(ln, "prstDash", "custDash");
          put(ln, make(ln, A, "prstDash", { val: change.dash }));
        }
        for (const [name, value] of [["headEnd", change.head], ["tailEnd", change.tail]] as const) if (value !== undefined) {
          strip(ln, name);
          put(ln, make(ln, A, name, { type: value }));
        }
      }
      deck.touch(scene.path);
    });
  };
  /** On the shape itself, not its text. */
  const setShapeLink = (to: string | null) => {
    if (!scene) return;
    edit(() => {
      for (const node of selected) {
        const nv = nvOf(shownOf(node));
        if (!nv) continue;
        strip(nv, "hlinkClick");
        if (to === null) continue;
        const [own, target] = to.startsWith("#") ? [true, to.slice(1)] : [false, to];
        const link = put(nv, make(nv, A, "hlinkClick", { action: own ? "ppaction://hlinksldjump" : null }));
        link.setAttributeNS(NS.r, "r:id", deck.addRel(scene.path, `${REL}/${own ? "slide" : "hyperlink"}`, target, !own));
      }
      deck.touch(scene.path);
      deck.tidy(scene.path);
    });
  };
  /** The look of what is chosen, or of the text at the caret. */
  const copyLook = () => {
    const from = selected[0];
    if (!scene || (!handle && !from)) return;
    const paints = !handle && from && ["shape", "line", "picture"].includes(from.kind);
    look.current = { shape: paints ? lookFrom(from) : null, text: handle?.state() ?? textState };
  };
  const pasteLook = () => {
    const own = look.current;
    if (!own || !scene) return;
    const change = own.text && textLook(own.text, scene);
    if (handle) return void (change && handle.apply(change));
    if (!selected.length) return;
    const key = `look ${(steps.current += 1)}`;
    edit(() => {
      if (own.shape) for (const node of shapesToPaint()) giveLook(node, own.shape);
      if (change) for (const { body } of texts) changeBody(body, change);
      deck.touch(scene.path);
      deck.tidy(scene.path);
    }, key);
    unfit.current = { keys: [...new Set(texts.map(({ node }) => node.key))], key };
  };
  // After the brush was taken, the next thing that is chosen gets the look.
  const chosenKeys = keys.join();
  const brushed = useRef(chosenKeys);
  useEffect(() => {
    if (brushed.current === chosenKeys) return;
    brushed.current = chosenKeys;
    if (!painting || !chosenKeys) return;
    pasteLook();
    setPainting(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosenKeys, painting]);
  const setAlt = (words: string) => {
    const nv = selected[0] && nvOf(shownOf(selected[0]));
    if (nv && scene && (nv.getAttribute("descr") ?? "") !== words) edit(() => {
      write(nv, { descr: words || null });
      deck.touch(scene.path);
    });
  };
  const anchorText = (anchor: Anchor) => scene && edit(() => {
    for (const node of walk(selected)) {
      if (node.kind === "table") {
        const table = tableOf(shownOf(node))!;
        for (const cell of cellsIn(table, cells ?? { top: 0, left: 0, bottom: rowsOf(table).length, right: columnsOf(table).length })) write(need(cell, A, "tcPr"), { anchor });
      }
      const body = node.kind === "shape" && bodyOf(shownOf(node));
      if (body) setAnchor(body, anchor);
    }
    deck.touch(scene.path);
  });

  const changeFit = (fit: "none" | "shrink" | "grow") => {
    if (!scene) return;
    const list = [...walk(selected)].filter((node) => node.kind === "shape" && bodyOf(shownOf(node)));
    const key = `fit ${(steps.current += 1)}`;
    edit(() => {
      for (const node of list) setFit(bodyOf(shownOf(node))!, fit);
      deck.touch(scene.path);
    }, key);
    unfit.current = { keys: list.map((node) => node.key), key };
  };

  // Tables

  const table = selected.length === 1 && selected[0]!.kind === "table" ? selected[0]! : null;
  const changeTable = (does: (frame: Element, now: Cells) => Cells | null | void) => {
    if (!table || !scene) return;
    const now = cells ?? { top: 0, left: 0, bottom: 0, right: 0 };
    setEditing(null);
    const next = edit(() => {
      const next = does(shownOf(table), now);
      deck.touch(scene.path);
      return { next };
    });
    if (next) setCells(next.next === undefined ? now : next.next);
  };
  const tools = {
    row: (below: boolean) => changeTable((frame, now) => (addRow(frame, below ? now.bottom : now.top, below), { top: below ? now.bottom + 1 : now.top, bottom: below ? now.bottom + 1 : now.top, left: now.left, right: now.left })),
    column: (right: boolean) => changeTable((frame, now) => (addColumn(frame, right ? now.right : now.left, right), { left: right ? now.right + 1 : now.left, right: right ? now.right + 1 : now.left, top: now.top, bottom: now.top })),
    removeRows: () => {
      const t = table && tableOf(shownOf(table));
      if (cells && t && cells.bottom - cells.top + 1 >= rowsOf(t).length) return remove();
      changeTable((frame, now) => (removeRows(frame, now.top, now.bottom), null));
    },
    removeColumns: () => {
      const t = table && tableOf(shownOf(table));
      if (cells && t && cells.right - cells.left + 1 >= columnsOf(t).length) return remove();
      changeTable((frame, now) => (removeColumns(frame, now.left, now.right), null));
    },
    merge: () => changeTable((frame, now) => (mergeCells(frame, now), { ...now, bottom: now.top, right: now.left })),
    split: () => changeTable((frame, now) => splitCell(frame, now.top, now.left)),
    flag: (name: string, on: boolean) => changeTable((frame) => {
      write(need(tableOf(frame)!, A, "tblPr"), { [name]: on ? 1 : 0 });
      return cells;
    }),
    style: (id: string) => changeTable((frame) => {
      const tblPr = need(tableOf(frame)!, A, "tblPr");
      strip(tblPr, "tableStyle", "tableStyleId");
      put(tblPr, make(tblPr, A, "tableStyleId")).textContent = id;
      return cells;
    }),
    /** `widths`: of all columns, in pixels. */
    widths: (widths: readonly number[]) => changeTable((frame) => {
      columnsOf(tableOf(frame)).forEach((col, i) => write(col, { w: widths[i]! * 9525 }));
      const ext = at(frame, "xfrm", "ext");
      if (ext) write(ext, { cx: widths.reduce((sum, one) => sum + one, 0) * 9525 });
      return cells;
    }),
    /** `heights`: of all rows, in pixels. */
    heights: (heights: readonly number[]) => changeTable((frame) => {
      rowsOf(tableOf(frame)).forEach((row, i) => write(row, { h: heights[i]! * 9525 }));
      const ext = at(frame, "xfrm", "ext");
      if (ext) write(ext, { cy: heights.reduce((sum, one) => sum + one, 0) * 9525 });
      return cells;
    }),
    empty: () => changeTable((frame, now) => {
      for (const cell of cellsIn(tableOf(frame), now)) {
        const list = paragraphsOf(at(cell, "txBody"));
        list.slice(1).forEach((p) => p.remove());
        // It keeps the look of its text.
        const look = at(inlinesOf(list[0]!)[0] ?? null, "rPr");
        for (const el of inlinesOf(list[0]!)) el.remove();
        if (look && !at(list[0]!, "endParaRPr")) {
          const end = put(list[0]!, make(list[0]!, A, "endParaRPr"));
          for (const { name, value } of Array.from(look.attributes)) end.setAttribute(name, value);
          end.append(...Array.from(look.children).filter(({ localName }) => localName !== "hlinkClick").map((el) => el.cloneNode(true)));
        }
      }
      return now;
    }),
  };

  // Slides

  const paths = (ids: readonly string[]) => slides.filter(({ id }) => ids.includes(id)).map(({ path }) => path);
  const addNew = (layout?: string) => {
    const layouts = deck.layouts();
    // After a title comes a slide with content, as in PowerPoint.
    const now = slide && layoutOf(deck, slide.path);
    const at_ = layouts.findIndex(({ path }) => path === now);
    const type = now && deck.xml(now).documentElement.getAttribute("type");
    const next = layout ?? (type === "title" ? layouts[at_ + 1]?.path : now) ?? layouts[Math.min(1, layouts.length - 1)]?.path;
    if (!next) return onNotice("This file has no layouts, so a slide can't be added.");
    const id = edit(() => addSlide(deck, slides.length ? index : -1, next));
    if (id) goTo(id);
  };
  const duplicateChosen = () => {
    const made = chosen.length && edit(() => duplicateSlides(deck, chosen));
    if (made) {
      goTo(made[0]!);
      setChosen(made);
    }
  };
  const removeChosen = () => {
    if (!chosen.length) return;
    const next = slides.slice(index).find(({ id }) => !chosen.includes(id)) ?? [...slides].reverse().find(({ id }) => !chosen.includes(id));
    if (edit(() => (deck.removeSlides(chosen), true))) goTo(next?.id ?? null);
  };

  return {
    deck, version, slides, slide, index, scene, nodes, keys, selected, chosen, setChosen, editing, setEditing, cells, setCells, drawing, setDrawing, handle, setHandle, paper, bounds,
    looked: useCallback(() => setLooked((n) => n + 1), []),
    textState: (): TextState | null => handle?.state() ?? textState,
    hasText: texts.length > 0, table, tools, quiet,
    select, goTo, back, edit, editText, changeText, move, moveLine, insert, draw, remove, copy, paste, copyBy, duplicate, canPaste: clip !== null, pasteLast: () => clip && paste(clip.id), setFill, setOpacity, setLine, setShapeLink, setAlt, copyLook, pasteLook, painting,
    paint: (on: boolean) => {
      if (on) copyLook();
      setPainting(on);
    },
    anchorText, setFit: changeFit,
    addPicture: put_, replacePicture,
    /** Words from the clipboard, in a box of their own. */
    addText: (words: string) => insert(textBoxXml(middle(bounds.right / 2, 40), words)),
    /** Letters are typed that aren't in the file yet. */
    typed: useCallback(() => onDirty(), [onDirty]),
    /** To another slide. */
    step: (by: number) => {
      const next = slides[index + by];
      if (next) goTo(next.id);
    },
    undo: () => back(deck.undo()),
    redo: () => back(deck.redo()),
    order: (to: Parameters<typeof orderShapes>[2]) => scene && edit(() => orderShapes(scene, keys, to)),
    canGroup: canGroup(selected),
    group: () => {
      const key = scene && canGroup(selected) && edit(() => groupShapes(scene, keys));
      if (key) select([key]);
    },
    ungroup: () => {
      const made = scene && selected.some(({ kind }) => kind === "group") && edit(() => ungroupShapes(scene, keys));
      if (made) select([...keys.filter((key) => findNode(nodesOf(scene!), key)), ...made]);
    },
    align: (edge: Parameters<typeof aligned>[1]) => move(aligned(worldsOf(keys), edge, bounds)),
    sameSize: (what: Parameters<typeof sameSize>[1]) => move(sameSize(worldsOf(keys), what), "", true),
    distribute: (down: boolean) => move(distributed(worldsOf(keys), down)),
    addTable: (rows: number, columns: number) => insert(tableXml(rows, columns, { ...middle(bounds.right * 0.8, rows * 39) })),
    addSlide: addNew, duplicateSlides: duplicateChosen, removeSlides: removeChosen,
    moveSlides: (to: number) => edit(() => deck.moveSlides(chosen, to)),
    hideSlides: () => edit(() => hideSlides(deck, paths(chosen), !paths(chosen).every((path) => deck.isHidden(path)))),
    setLayout: (layout: string) => {
      select([]);
      edit(() => paths(chosen).forEach((path) => changeLayout(deck, path, layout)));
    },
    setBackground: (color: string | null) => edit(() => paths(chosen).forEach((path) => setBackground(deck, path, color))),
    needNotes: () => slide && edit(() => needNotes(deck, slide.path)),
    setWholeCells: (next: Cells) => table && setCells(whole(tableOf(shownOf(table)), next)),
    /** For the chat: the words of what is chosen, or of the slide. */
    quote: (ask: boolean) => {
      if (!slide) return;
      const words = handle?.selected() || (selected.length ? selected.map((node) => textOf(node) || `[${node.name || "Shape"}]`).join("\n") : nodes.map(textOf).filter(Boolean).join("\n"));
      const which = selected.map((node) => {
        const nv = nvOf(shownOf(node));
        return `“${node.name || "Shape"}” (id ${nv?.getAttribute("id") ?? "?"})`;
      });
      const cell = cells && which.length === 1 ? `, row ${cells.top + 1}, column ${cells.left + 1}` : "";
      onChat(`slide ${index + 1}${which.length ? `, ${which.length === 1 ? "shape" : "shapes"} ${which.join(", ")}` : ""}${cell}`, words, ask);
    },
    worldOf: (key: string) => places().get(key),
  };
}
export type Slides = ReturnType<typeof useSlides>;

/** Office reads PNG, JPEG and GIF everywhere. Other pictures become a PNG. */
async function toOffice(file: Blob): Promise<{ bytes: Uint8Array; type: string; width: number; height: number }> {
  const type = file.type || imageType((file as File).name ?? "") || "";
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const [width, height] = [image.naturalWidth || 300, image.naturalHeight || 200];
    if (/^image\/(png|jpeg|gif)$/.test(type)) return { bytes: new Uint8Array(await file.arrayBuffer()), type, width, height };
    const by = type === "image/svg+xml" ? Math.max(1, 1200 / width) : 1; // it has no pixels of its own
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(width * by), height: Math.round(height * by) });
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    return { bytes: new Uint8Array(await png!.arrayBuffer()), type: "image/png", width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}
