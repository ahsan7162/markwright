// Whole slides: what an edit changes in the file, and that nothing is left behind or missing after it.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OfficePackage, toBase64 } from "../files/office/package";
import { Deck } from "../files/slides/deck";
import { addSlide, changeLayout, duplicateSlides, hideSlides, needNotes, notesOf, notesShape, setBackground } from "../files/slides/ops";
import { sceneOf } from "../files/slides/scene";
import { copyShapes, findNode, groupShapes, insertShape, nodesOf, orderShapes, pasteShapes, placesOf, removeShapes, setPlaces, shapeXml, textOf, ungroupShapes, walk } from "../files/slides/shapes";
import { deep } from "../files/slides/xml";
import { sound } from "./slides-sound";

const read = (name: string) => readFileSync(`test/office/${name}`).toString("base64");
export const RICH = read("slides-rich.pptx");
const PLAIN = read("python-pptx.pptx");
const OUT = process.env.SLIDES_OUT; // to open them with other programs
const keep = (name: string, deck: Deck) => {
  sound(deck.getText());
  if (OUT) mkdirSync(OUT, { recursive: true }), writeFileSync(`${OUT}/${name}.pptx`, Buffer.from(deck.getText(), "base64"));
};
const changed = (before: string, after: string) => {
  const [a, b] = [new OfficePackage(before), new OfficePackage(after)];
  return [...new Set([...a.paths(), ...b.paths()])].filter((path) => !a.has(path) || !b.has(path) || toBase64(a.bytes(path)) !== toBase64(b.bytes(path))).sort();
};
const titles = (deck: Deck) => deck.slides().map(({ path }) => nodesOf(sceneOf(deck, path)).map(textOf).find(Boolean)?.split("\n")[0] ?? "");

it("starts with sound files", () => {
  sound(RICH);
  sound(PLAIN);
});

it("gives the same file when nothing changed, and after an undo", () => {
  const deck = new Deck(RICH);
  for (const { path } of deck.slides()) placesOf(nodesOf(sceneOf(deck, path)));
  expect(deck.getText()).toBe(RICH);
  const [first, second] = deck.slides();
  deck.edit(() => hideSlides(deck, [first!.path], true));
  deck.edit(() => deck.removeSlides([second!.id]));
  expect(deck.slides()).toHaveLength(5);
  const two = deck.getText();
  deck.undo();
  expect(deck.slides()).toHaveLength(6);
  deck.undo();
  expect(deck.getText()).toBe(RICH);
  expect(deck.undo()).toBeNull();
  deck.redo();
  deck.redo();
  expect(changed(two, deck.getText())).toEqual([]);
});

it("an edit changes its slide and nothing else", () => {
  const deck = new Deck(RICH);
  const path = deck.slides()[2]!.path;
  const scene = sceneOf(deck, path);
  const node = nodesOf(scene).find(({ kind }) => kind === "shape")!;
  const place = placesOf(nodesOf(scene)).get(node.key)!;
  deck.edit(() => setPlaces(scene, new Map([[node.key, { ...place, cx: place.cx + 10 }]])));
  expect(changed(RICH, deck.getText())).toEqual([path]);
  keep("moved", deck);
});

it("goes back when an edit fails", () => {
  const deck = new Deck(RICH);
  expect(() => deck.edit(() => {
    hideSlides(deck, [deck.slides()[0]!.path], true);
    throw new Error("no");
  })).toThrow("no");
  expect(deck.getText()).toBe(RICH);
  expect(deck.isHidden(deck.slides()[0]!.path)).toBe(false);
});

describe("slides", () => {
  it("adds one for each layout", () => {
    const deck = new Deck(RICH);
    const layouts = deck.layouts();
    expect(layouts).toHaveLength(11);
    layouts.forEach(({ path }, i) => deck.edit(() => addSlide(deck, i, path)));
    expect(deck.slides()).toHaveLength(17);
    expect(titles(deck)[0]).toBe("Quarterly review");
    keep("added", deck);
  });

  it("copies them with notes, charts and workbooks of their own", () => {
    const deck = new Deck(RICH);
    const ids = deck.slides().map(({ id }) => id);
    const made = deck.edit(() => duplicateSlides(deck, [ids[0]!, ids[4]!, ids[5]!]));
    expect(deck.slides().map(({ id }) => id)).toEqual([...ids, ...made]);
    const [copy, charts] = [deck.slides()[6]!.path, deck.slides()[7]!.path];
    const notes = notesOf(deck, copy)!;
    expect(notes).not.toBe(notesOf(deck, deck.slides()[0]!.path));
    expect(deck.linked(notes, "slide")).toBe(copy);
    const parts = (path: string) => deck.rels(path).filter(({ type }) => type.endsWith("/chart")).map(({ target }) => target);
    expect(parts(charts)).toHaveLength(6);
    for (const chart of parts(charts)) {
      expect(parts(deck.slides()[4]!.path)).not.toContain(chart);
      expect(deck.linked(chart, "package")).toMatch(/embeddings/);
    }
    keep("copied", deck);
    deck.edit(() => deck.removeSlides(made));
    expect(changed(RICH, deck.getText()).filter((path) => !/presentation\.xml|Content_Types/.test(path))).toEqual([]);
  });

  it("takes out what only a deleted slide used, and what pointed at it", () => {
    for (let i = 0; i < 6; i += 1) {
      const deck = new Deck(RICH);
      deck.edit(() => deck.removeSlides([deck.slides()[i]!.id]));
      expect(deck.slides()).toHaveLength(5);
      keep(`without-${i + 1}`, deck);
    }
    const deck = new Deck(RICH);
    deck.edit(() => deck.removeSlides(deck.slides().map(({ id }) => id)));
    expect(deck.slides()).toHaveLength(0);
    expect(deck.paths().filter((path) => /\/(slides|charts|embeddings|media|notesSlides)\//.test(path))).toEqual([]);
    keep("empty", deck);
    deck.edit(() => addSlide(deck, -1, deck.layouts()[0]!.path));
    keep("first", deck);
  });

  it("moves them, and their sections follow", () => {
    const deck = new Deck(RICH);
    const names = titles(deck);
    const ids = deck.slides().map(({ id }) => id);
    deck.edit(() => deck.moveSlides([ids[0]!, ids[2]!], 6));
    expect(titles(deck)).toEqual([names[1], names[3], names[4], names[5], names[0], names[2]]);
    keep("reordered", deck);
    deck.edit(() => deck.moveSlides([ids[5]!], 0));
    expect(titles(deck)[0]).toBe("Hidden one");
    keep("reordered-again", deck);
  });

  it("changes the layout and keeps what has no place there", () => {
    const deck = new Deck(RICH);
    const layout = (name: string) => deck.layouts().find((one) => one.name === name)!.path;
    const path = deck.slides()[1]!.path;
    const before = placesOf(nodesOf(sceneOf(deck, path)));
    deck.edit(() => changeLayout(deck, path, layout("Title Only")));
    const nodes = nodesOf(sceneOf(deck, path));
    expect(nodes.map(textOf).join()).toContain("Second point");
    const body = nodes.find((node) => textOf(node).startsWith("First point"))!;
    expect(placesOf(nodes).get(body.key)).toEqual(before.get(body.key));
    deck.edit(() => changeLayout(deck, path, layout("Two Content")));
    expect(nodesOf(sceneOf(deck, path))).toHaveLength(4); // the title, two places, the text box
    keep("layout", deck);
  });

  it("makes notes, and all they need", () => {
    const deck = new Deck(PLAIN);
    // As from a program that writes no notes at all.
    const master = deck.linked(deck.presentation, "notesMaster")!;
    deck.edit(() => {
      const notes = notesOf(deck, deck.slides()[0]!.path)!;
      deck.removeRel(deck.slides()[0]!.path, deck.rels(deck.slides()[0]!.path).find(({ target }) => target === notes)!.id);
      deck.removeRel(deck.presentation, deck.rels(deck.presentation).find(({ target }) => target === master)!.id);
      deck.sweep([notes]);
      deck.sweep([master]);
    });
    expect(deck.has(master)).toBe(false);
    keep("no-notes", deck);
    const notes = deck.edit(() => needNotes(deck, deck.slides()[2]!.path));
    expect(notesShape(deck, notes)).not.toBeNull();
    expect(notesOf(deck, deck.slides()[2]!.path)).toBe(notes);
    keep("new-notes", deck);
  });

  it("sets a background", () => {
    const deck = new Deck(RICH);
    deck.edit(() => setBackground(deck, deck.slides()[0]!.path, "#ff0000"));
    keep("background", deck);
  });
});

describe("shapes", () => {
  const open = (index: number) => {
    const deck = new Deck(RICH);
    const scene = () => sceneOf(deck, deck.slides()[index]!.path);
    return { deck, scene, nodes: () => nodesOf(scene()), places: () => placesOf(nodesOf(scene())) };
  };

  it("keeps everything in its place through groups, moves and undone groups", () => {
    const { deck, scene, nodes, places } = open(2);
    const group = nodes().find(({ kind }) => kind === "group")!;
    const before = places();
    // Turned and mirrored, then taken apart: nothing may move.
    deck.edit(() => setPlaces(scene(), new Map([[group.key, { ...before.get(group.key)!, rot: 30, flipH: true, w: before.get(group.key)!.w * 1.5 }]])));
    const turned = places();
    const leaves = [...walk(nodes())].filter(({ kind, parent }) => kind === "shape" && parent).map(({ key }) => key);
    const near = (a: ReturnType<typeof places>, keys: string[]) => keys.forEach((key) => {
      const [one, other] = [a.get(key)!, turned.get(key)!];
      for (const name of ["cx", "cy", "w", "h", "rot"] as const) expect(one[name], `${key} ${name}`).toBeCloseTo(other[name], 1);
      expect([one.flipH, one.flipV]).toEqual([other.flipH, other.flipV]);
    });
    const child = [...walk(nodes())].find(({ kind, parent }) => kind === "shape" && parent?.parent)!;
    deck.edit(() => setPlaces(scene(), new Map([[child.key, { ...turned.get(child.key)!, cx: turned.get(child.key)!.cx + 200, cy: turned.get(child.key)!.cy - 60 }]])));
    near(places(), leaves.filter((key) => key !== child.key));
    expect(places().get(child.key)!.cx).toBeCloseTo(turned.get(child.key)!.cx + 200, 1);
    keep("in-group", deck);
    deck.undo();
    deck.edit(() => ungroupShapes(scene(), [group.key]));
    near(places(), leaves);
    keep("ungrouped", deck);
    const [one, two] = nodes().filter(({ kind }) => kind === "shape");
    const id = deck.edit(() => groupShapes(scene(), [one!.key, two!.key]));
    near(places(), leaves);
    expect(findNode(nodes(), id)!.nodes).toHaveLength(2);
    keep("grouped", deck);
  });

  it("connectors stay at their shapes", () => {
    const { deck, scene, nodes, places } = open(2);
    const line = nodes().find(({ kind }) => kind === "line")!;
    const first = nodes()[0]!;
    const before = places();
    const right = (key: string) => before.get(key)!.cx - before.get(key)!.w / 2;
    const start = right(line.key);
    deck.edit(() => setPlaces(scene(), new Map([[first.key, { ...before.get(first.key)!, cx: before.get(first.key)!.cx + 50, cy: before.get(first.key)!.cy + 30 }]])));
    const now = places().get(line.key)!;
    expect(now.cx - now.w / 2).toBeCloseTo(start + 50, 0);
  });

  it("deletes with animations, pictures and links", () => {
    const { deck, scene, nodes } = open(5);
    const jump = nodes().find(({ name }) => name === "Jump")!;
    deck.edit(() => removeShapes(scene(), [jump.key]));
    expect(deep(scene().root, "timing")).toHaveLength(0);
    keep("no-jump", deck);
    deck.edit(() => removeShapes(scene(), nodes().map(({ key }) => key)));
    expect(nodes()).toHaveLength(0);
    keep("no-shapes", deck);
  });

  it("copies to other slides and other files", () => {
    for (const index of [2, 3, 4, 5]) {
      const { deck, scene, nodes } = open(index);
      const copied = copyShapes(scene(), nodes().map(({ key }) => key));
      const own = deck.edit(() => pasteShapes(scene(), copied, { x: 10, y: 10 }));
      expect(own).toHaveLength(copied.xml.length);
      const next = sceneOf(deck, deck.slides()[0]!.path);
      deck.edit(() => pasteShapes(next, copied, { x: 0, y: 0 }));
      keep(`pasted-${index}`, deck);
      const other = new Deck(PLAIN);
      const there = sceneOf(other, other.slides()[2]!.path);
      const keys = other.edit(() => pasteShapes(there, copied, { x: 0, y: 0 }));
      expect(keys.map((key) => findNode(nodesOf(there), key)!.kind)).toEqual(nodes().slice(0, keys.length).map(({ kind }) => kind));
      keep(`pasted-elsewhere-${index}`, other);
    }
  });

  it("puts new ones on top, and changes their order", () => {
    const { deck, scene, nodes } = open(2);
    const key = deck.edit(() => insertShape(scene(), shapeXml("cloud", "Cloud", { x: 1, y: 2, w: 30, h: 40 })));
    const order = () => nodes().map((node) => node.key);
    const before = order();
    expect(before[before.length - 1]).toBe(key);
    deck.edit(() => orderShapes(scene(), [key], "back"));
    expect(order()).toEqual([key, ...before.slice(0, -1)]);
    deck.edit(() => orderShapes(scene(), [key, before[0]!], "forward"));
    expect(order().slice(0, 3)).toEqual([before[1], key, before[0]]);
    deck.edit(() => orderShapes(scene(), [key, before[0]!], "front"));
    expect(order().slice(-2)).toEqual([key, before[0]]);
    keep("order", deck);
  });
});

it("takes another version as one step, and joins changes to other slides", () => {
  const theirs = new Deck(RICH);
  theirs.edit(() => hideSlides(theirs, [theirs.slides()[3]!.path], true));
  theirs.edit(() => addSlide(theirs, 5, theirs.layouts()[0]!.path));
  const deck = new Deck(RICH);
  deck.take(theirs.getText());
  expect(deck.getText()).toBe(theirs.getText());
  expect(deck.slides()).toHaveLength(7);
  deck.undo();
  expect(deck.getText()).toBe(RICH);
  deck.edit(() => hideSlides(deck, [deck.slides()[0]!.path], true));
  expect(deck.merge(RICH, theirs.getText())).toBe(true);
  expect(deck.slides().map(({ path }) => deck.isHidden(path))).toEqual([true, false, false, true, false, true, false]);
  keep("merged", deck);
  const other = new Deck(RICH);
  other.edit(() => other.removeSlides([other.slides()[3]!.id]));
  expect(other.merge(RICH, theirs.getText())).toBe(false);
  expect(other.slides()).toHaveLength(5);
});
