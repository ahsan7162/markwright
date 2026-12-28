// What is in the shapes of a slide: tables, the look of text, links, and finding and replacing.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Deck } from "../files/slides/deck";
import { findAll, replaceIn } from "../files/slides/find";
import { toText } from "../files/slides/lines";
import { addressesToLinks, addressOf } from "../files/slides/links";
import { addSlide } from "../files/slides/ops";
import { giveLook, lookFrom, textLook } from "../files/slides/looks";
import { sceneOf } from "../files/slides/scene";
import { connected, findNode, insertShape, lineEnds, lineFrom, nodesOf, placesOf, sameSize, setPlaces, textBoxXml, walk, type Node } from "../files/slides/shapes";
import { snap, stopsOf } from "../files/slides/snap";
import { addColumn, addRow, cellAt, cellsIn, columnsOf, fillCells, isCovered, mergeCells, removeColumns, removeRows, rowsOf, splitCell, tableOf, tableXml, whole } from "../files/slides/table";
import { bodyOf, lookOf, paragraphsOf, plainText } from "../files/slides/text";
import { changeBody, NO_LOOK, setAlign, setBold, setBullet, setColor, setFont, setHighlight, setLevel, setLink, setSize, setSpacing, stateOfBody, type TextChange } from "../files/slides/text-change";
import { at, deep } from "../files/slides/xml";
import { sound } from "./slides-sound";

const RICH = readFileSync("test/office/slides-rich.pptx").toString("base64");
const OUT = process.env.SLIDES_OUT; // to open them with other programs
const keep = (name: string, deck: Deck) => {
  sound(deck.getText());
  if (OUT) mkdirSync(OUT, { recursive: true }), writeFileSync(`${OUT}/${name}.pptx`, Buffer.from(deck.getText(), "base64"));
};
const open = (index: number) => {
  const deck = new Deck(RICH);
  const { path } = deck.slides()[index]!;
  return { deck, path, scene: sceneOf(deck, path), nodes: () => nodesOf(sceneOf(deck, path)) };
};

describe("tables", () => {
  const start = () => {
    const one = open(3);
    const node = [...walk(one.nodes())].find(({ kind }) => kind === "table")!;
    const table = () => tableOf(findNode(one.nodes(), node.key)!.el)!;
    const change = (does: (frame: Element) => unknown) => one.deck.edit(() => {
      does(findNode(one.nodes(), node.key)!.el);
      one.deck.touch(one.path);
    });
    const shape = () => rowsOf(table()).map((_, y) => columnsOf(table()).map((__, x) => (isCovered(cellAt(table(), y, x)!) ? "." : plainText(at(cellAt(table(), y, x)!, "txBody")).replace(/\n/g, "+"))).join(" "));
    return { ...one, table, change, shape };
  };
  it("reads the merged cells", () => {
    expect(start().shape()).toEqual(["R1C1 R1C2 R1C3 R1C4", "R2C1 R2C2+R2C3+R3C2+R3C3 . R2C4", "R3C1 . . R3C4", "R4C1 R4C2 R4C3 R4C4"]);
  });
  // Row 2 and 3, column 2 and 3 are one cell: each change goes before it, through it and after it.
  for (const [name, does, rows, columns] of [
    ["row-above-first", (el: Element) => addRow(el, 0, false), 5, 4],
    ["row-in-merged", (el: Element) => addRow(el, 1, true), 5, 4],
    ["row-after-last", (el: Element) => addRow(el, 3, true), 5, 4],
    ["column-before-first", (el: Element) => addColumn(el, 0, false), 4, 5],
    ["column-in-merged", (el: Element) => addColumn(el, 1, true), 4, 5],
    ["column-after-last", (el: Element) => addColumn(el, 3, true), 4, 5],
    ["row-of-merged-gone", (el: Element) => removeRows(el, 1, 1), 3, 4],
    ["merged-gone", (el: Element) => removeRows(el, 1, 2), 2, 4],
    ["column-of-merged-gone", (el: Element) => removeColumns(el, 1, 1), 4, 3],
    ["columns-gone", (el: Element) => removeColumns(el, 1, 2), 4, 2],
  ] as const)
    it(name, () => {
      const { deck, change, table } = start();
      change(does);
      expect([rowsOf(table()).length, columnsOf(table()).length]).toEqual([rows, columns]);
      keep(`table-${name}`, deck);
      deck.undo();
      expect(deck.getText()).toBe(RICH);
    });
  it("a new row in a merged cell makes it higher", () => {
    const { change, shape } = start();
    change((el) => addRow(el, 1, true));
    expect(shape()[2]).toBe(" . . ");
  });
  it("splits, and merges again", () => {
    const { deck, change, shape, table } = start();
    change((el) => splitCell(el, 1, 1));
    expect(shape().join("|")).not.toContain(".");
    expect(whole(table(), { top: 0, left: 0, bottom: 0, right: 1 })).toEqual({ top: 0, left: 0, bottom: 0, right: 1 });
    change((el) => mergeCells(el, { top: 0, left: 0, bottom: 1, right: 1 }));
    expect(shape().slice(0, 2)).toEqual(["R1C1+R1C2+R2C1+R2C2+R2C3+R3C2+R3C3 . R1C3 R1C4", ". .  R2C4"]);
    expect(whole(table(), { top: 1, left: 1, bottom: 2, right: 2 })).toEqual({ top: 0, left: 0, bottom: 2, right: 2 });
    keep("table-merged", deck);
  });
  it("fills cells, and a new one is as large as asked", () => {
    const { deck, scene, change, nodes } = start();
    change((el) => fillCells(cellsIn(tableOf(el), { top: 0, left: 0, bottom: 1, right: 1 }), "#ff8800", scene));
    const key = deck.edit(() => insertShape(scene, tableXml(3, 5, { x: 100, y: 300, w: 500 })));
    const made = tableOf(findNode(nodes(), key)!.el);
    expect([rowsOf(made).length, columnsOf(made).length]).toEqual([3, 5]);
    keep("table-new", deck);
  });
});

describe("text", () => {
  const start = () => {
    const one = open(1);
    const node = () => one.nodes()[1]!;
    const body = () => bodyOf(node().el)!;
    const look = () => lookOf(node().el, sceneOf(one.deck, one.path));
    const change = (...changes: TextChange[]) => one.deck.edit(() => {
      for (const change of changes) changeBody(body(), change);
      addressesToLinks(body(), one.deck, one.path);
      one.deck.touch(one.path);
      one.deck.tidy(one.path);
    });
    return { ...one, body, look, change, state: () => stateOfBody(body(), look()) };
  };
  it("knows how it looks, with what it gets from the layout", () => {
    const { state } = start();
    expect(state()).toMatchObject({ bold: false, italic: false, bullet: "char", align: "left", size: null });
  });
  it("changes only what was asked, and keeps the words", () => {
    const { deck, scene, body, look, change, state } = start();
    const words = plainText(body());
    change(setBold(true), setSize(24), setFont("Georgia"), setColor("#336699", scene), setHighlight("#ffff00"), setAlign("center"), setSpacing(1.5), setBullet("auto", look()));
    expect(state()).toMatchObject({ bold: true, size: 24, font: "Georgia", highlight: "#ffff00", align: "center", spacing: 1.5, bullet: "auto" });
    expect(plainText(body())).toBe(words);
    keep("text-changed", deck);
    change(NO_LOOK, setBullet("none", look()));
    expect(state()).toMatchObject({ bold: false, highlight: null, bullet: "none" });
    keep("text-cleared", deck);
  });
  it("goes a level down and up", () => {
    const { body, change } = start();
    const levels = () => paragraphsOf(body()).map((p) => at(p, "pPr")?.getAttribute("lvl") ?? "0").join("");
    const before = levels();
    change(setLevel(1));
    expect(levels()).not.toBe(before);
    change(setLevel(-1));
    expect(levels()).toBe(before);
  });
  it("links to the web and to slides, once each, and leaves none behind", () => {
    const { deck, path, change, state } = start();
    const count = () => deck.rels(path).filter(({ type }) => /\/(hyperlink|slide)$/.test(type)).length;
    change(setLink("https://example.com/a?b=1&c=2"));
    expect([count(), state().link]).toEqual([1, "https://example.com/a?b=1&c=2"]);
    keep("text-link", deck);
    change(setLink(`#${deck.slides()[4]!.path}`));
    expect([count(), state().link]).toEqual([1, `#${deck.slides()[4]!.path}`]);
    keep("text-link-slide", deck);
    change(setLink(null));
    expect([count(), state().link]).toEqual([0, null]);
    keep("text-no-link", deck);
  });
  it("takes only addresses that can be opened safely", () => {
    expect(["example.com/x", "a@b.org", "https://x.y", "javascript:alert(1)", "file:///etc/passwd", "two words"].map(addressOf)).toEqual(["https://example.com/x", "mailto:a@b.org", "https://x.y", null, null, null]);
  });
});

describe("find and replace", () => {
  it("looks in shapes, groups, cells and notes", () => {
    const deck = new Deck(RICH);
    const where = (text: string, matchCase = false) => findAll(deck, { text, matchCase }).map(({ slide, key, cell }) => `${deck.slides().findIndex(({ id }) => id === slide) + 1}${key === null ? " notes" : cell ? ` cell ${cell}` : ""}`);
    expect(where("the plan")).toEqual(["1 notes"]);
    expect(where("R2C1")).toEqual(["4 cell 1,0"]);
    expect(where("g3")).toEqual(["3"]);
    expect(where("g3", true)).toEqual([]);
    expect(where("(")).toEqual([]);
  });
  it("replaces over runs, and keeps the look of the first", () => {
    const deck = new Deck(RICH);
    const [found] = findAll(deck, { text: "bold and r", matchCase: false });
    const p = () => paragraphsOf(found!.body)[found!.paragraph]!;
    const look = at(deep(p(), "r")[0]!, "rPr")!.getAttribute("b");
    deck.edit(() => {
      replaceIn(p(), found!.from, found!.to, "Big ");
      deck.touch(found!.part);
    });
    expect(plainText(found!.body).split("\n").pop()).toMatch(/^Big ed and a link/);
    expect(at(deep(p(), "r")[0]!, "rPr")!.getAttribute("b")).toBe(look);
    expect(findAll(deck, { text: "bold and r", matchCase: false })).toEqual([]);
    keep("replaced", deck);
  });
});

it("says in lines what is on the slides", () => {
  const text = toText(RICH);
  expect(text.split("\n").slice(0, 5)).toEqual(["Slide 1", "Quarterly review", "All teams", "Notes: Welcome everybody.", "Then the plan."]);
  expect(text).toContain("Slide 6 (hidden)");
  const deck = new Deck(RICH);
  deck.edit(() => {
    const id = addSlide(deck, 0, deck.layouts()[6]!.path);
    insertShape(sceneOf(deck, deck.slides().find((slide) => slide.id === id)!.path), textBoxXml({ x: 0, y: 0, w: 100, h: 40 }, "One\nTwo"));
  });
  expect(toText(deck.getText()).replace("Slide 2\nOne\nTwo\n\n", "").replace(/Slide \d/g, "")).toBe(text.replace(/Slide \d/g, ""));
});

it("a bent line keeps the way it leaves its shape", () => {
  const places: [[number, number], [number, number]][] = [[[0, 0], [30, 80]], [[30, 0], [0, 80]], [[0, 80], [30, 0]], [[30, 80], [0, 0]]];
  for (const [from, to] of places) for (const upright of [false, true]) {
    const ends = lineEnds(lineFrom(from, to, upright));
    ends.flat().forEach((value, i) => expect(value).toBeCloseTo([...from, ...to][i]!));
  }
  const { deck, scene, nodes } = open(2);
  const line = [...walk(nodes())].find((node: Node) => node.kind === "line" && deep(node.el, "stCxn").length)!;
  const before = placesOf(nodes());
  const shape = nodes().find(({ kind }) => kind === "shape")!;
  const place = before.get(shape.key)!;
  const next = new Map([[shape.key, { ...place, cy: place.cy + 50 }]]);
  const seen = connected(nodes(), before, placesOf(nodes(), next)).get(line.key);
  deck.edit(() => setPlaces(scene, next));
  const now = placesOf(nodes()).get(line.key)!;
  // What is shown while dragging is what is written.
  expect(seen).toBeTruthy();
  for (const name of ["cx", "cy", "w", "h"] as const) expect(now[name]).toBeCloseTo(seen![name], 1);
});

it("snaps to the nearest edge, and shows it", () => {
  const stops = stopsOf([{ left: 0, top: 0, right: 1000, bottom: 500 }]);
  const { x, y, guides } = snap({ left: 446, right: 546, top: 100, bottom: 150 }, stops, 6);
  expect([x, y]).toEqual([4, 0]);
  expect(guides).toEqual([{ upright: true, at: 500, from: 0, to: 500 }]);
  expect(snap({ left: 430, right: 530, top: 100, bottom: 150 }, stops, 6).guides).toEqual([]);
});

describe("looks", () => {
  it("go from one shape to others, and what is a part of the other slide stays there", () => {
    for (const from of [0, 1, 2, 4]) for (const to of [1, 2]) {
      const [one, other] = [open(from), open(to)];
      const { deck } = one;
      const target = () => [...walk(nodesOf(sceneOf(deck, other.path)))].filter(({ kind }) => ["shape", "line", "picture"].includes(kind));
      const sources = [...walk(one.nodes())].filter(({ kind }) => ["shape", "line", "picture"].includes(kind));
      for (const source of sources) {
        const look = lookFrom(source);
        deck.edit(() => {
          for (const node of target()) giveLook(node, look);
          deck.touch(other.path);
          deck.tidy(other.path);
        });
        sound(deck.getText());
        const fill = source.kind === "shape" && look.fill?.localName;
        if (fill && fill !== "blipFill") for (const { el, kind } of target()) if (kind === "shape") expect(at(el, "spPr", fill)?.outerHTML.replace(/ xmlns:?\w*="[^"]*"/g, "")).toBe(look.fill!.outerHTML.replace(/ xmlns:?\w*="[^"]*"/g, ""));
      }
      keep(`look-${from}-${to}`, deck);
    }
  });
  it("of a text is what is seen, not only what stands in it", () => {
    const { deck, scene, nodes, path } = open(1);
    const shapes = [...walk(nodes())].filter(({ kind, el }) => kind === "shape" && plainText(bodyOf(el)!));
    const [a, b] = [shapes[0]!, shapes.at(-1)!];
    const state = (node: Node) => stateOfBody(bodyOf(node.el)!, lookOf(node.el, scene));
    deck.edit(() => (changeBody(bodyOf(b.el)!, textLook(state(a), scene)), deck.touch(path)));
    const { bold, italic, size, font, color, align } = state(a);
    expect(state(b)).toMatchObject({ bold, italic, size, font, color, align });
  });
  it("makes shapes as large as the first, from the same corner", () => {
    const world = { cx: 10, cy: 10, w: 20, h: 20, rot: 0, flipH: false, flipV: false };
    const made = sameSize(new Map([["a", world], ["b", { ...world, cx: 105, w: 10 }]]), "w");
    expect(made.get("b")).toMatchObject({ cx: 110, cy: 10, w: 20, h: 20 });
    expect(made.get("a")).toEqual(world);
  });
});
