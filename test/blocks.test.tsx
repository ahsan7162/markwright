// The handle beside a block, and the keys that do the same: what moving, copying, deleting and turning
// a block writes to the file, what goes along with it, and the handle itself with its mouse and keys.
import { readdirSync, readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState, NodeSelection, type Transaction } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import type { EditorView } from "@tiptap/pm/view";
import { createRef, type MutableRefObject } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { blockMenu, turnInto, turnsInto } from "../editor/block-menu";
import { blockAt, deleteBlock, duplicateBlock, isList, moveBlock, neighborAt, placeBeside, stepFrom } from "../editor/blocks";
import { createExtensions } from "../editor/extensions";
import { placesOf, setPlaces } from "../editor/notes";
import { RichEditor } from "../editor/RichEditor";
import { openDocument, saveWithProof } from "../fidelity/document";
import type { Writer } from "../opener/document-session";
import { after, codec, openText } from "./edit";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
// jsdom has no layout.
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
Element.prototype.scrollIntoView = () => {};
window.PointerEvent ??= MouseEvent as unknown as typeof PointerEvent; // jsdom has none

/** The block with these words. A number: the top-level block at that index. */
const find = (doc: PMNode, block: string | number) => {
  if (typeof block === "string") return blockAt(doc.resolve(after(doc, block)));
  let at = 0;
  for (let i = 0; i < block; i += 1) at += doc.child(i).nodeSize;
  return at;
};

/** Save `text` after `change`. */
function edit(text: string, change: (tr: Transaction) => unknown): string {
  const { doc, baseline } = openText(text);
  const tr = EditorState.create({ doc }).tr;
  change(tr);
  tr.doc.check();
  const saved = saveWithProof(tr.doc, baseline, codec);
  expect(saved.proven).toBe(true);
  return saved.text;
}
const move = (text: string, block: string | number, where: "above" | "below" | "past", near: string) =>
  edit(text, (tr) => {
    const from = find(tr.doc, block);
    const to = placeBeside(tr.doc, from, find(tr.doc, near), where !== "above", where === "past");
    if (to !== null) moveBlock(tr, from, to);
  });

describe("moving, copying and deleting a block", () => {
  it("writes the block as it was, in its new place", () => {
    expect(move("# T\ntext\n## U\nmore\n", "more", "below", "T")).toBe("# T\nmore\n\ntext\n## U\n");
    expect(move("| a |\n|---|\n| b |\n\ntext\n", "a", "below", "text")).toBe("text\n\n| a |\n|---|\n| b |\n");
    expect(move("a\n\n***\nTitle\n===\n", 1, "below", "Title")).toBe("a\n\nTitle\n===\n\n***\n");
    expect(move("a\n\n    code\n\nb\n", 1, "above", "a")).toBe("    code\n\na\n\nb\n");
    expect(move("one\n\ntwo", "two", "above", "one")).toBe("two\n\none");
    expect(move("one\n\ntwo\n", "two", "below", "one")).toBe("one\n\ntwo\n"); // it's there already
  });

  it("puts an item into another list, and makes one where there is none", () => {
    const tasks = "- [ ] a\n  - [ ] a1\n  - [ ] a2\n- [x] b\n\n## Done\n\n- [x] c\n";
    expect(move(tasks, "b", "above", "c")).toBe("- [ ] a\n  - [ ] a1\n  - [ ] a2\n\n## Done\n\n- [x] b\n- [x] c\n");
    expect(move(tasks, "a1", "below", "b")).toBe("- [ ] a\n  - [ ] a2\n- [x] b\n- [ ] a1\n\n## Done\n\n- [x] c\n");
    expect(move(tasks, "b", "below", "a")).toBe("- [ ] a\n  - [x] b\n  - [ ] a1\n  - [ ] a2\n\n## Done\n\n- [x] c\n");
    expect(move(tasks, "c", "past", "a")).toBe("- [ ] a\n  - [ ] a1\n  - [ ] a2\n- [x] c\n- [x] b\n\n## Done\n");
    expect(move(tasks, "a", "below", "a1")).toBe(tasks); // not into itself
    expect(move(tasks, "a", "below", "Done")).toBe("- [x] b\n\n## Done\n\n- [ ] a\n  - [ ] a1\n  - [ ] a2\n- [x] c\n");
    expect(move("* a\n* b\n\ntext\n", "a", "below", "text")).toBe("* b\n\ntext\n\n* a\n");
    expect(move("* a\n* b\n\n+ c\n", "a", "below", "c")).toBe("* b\n\n+ c\n+ a\n");
    expect(move("- a\n\ntext\n\n1. b\n", "a", "below", "text")).toBe("text\n\n- a\n\n1. b\n"); // it stays a bullet
  });

  it("joins two lists that nothing is between any more", () => {
    expect(edit("1. a\n\nmid\n\n1. c\n", (tr) => deleteBlock(tr, find(tr.doc, "mid")))).toBe("1. a\n2. c\n");
    expect(move("- a\n\nmid\n\n- c\n\nend\n", "mid", "below", "end")).toBe("- a\n- c\n\nend\n\nmid\n");
    expect(edit("- a\n\nmid\n\n* c\n", (tr) => deleteBlock(tr, find(tr.doc, "mid")))).toBe("- a\n\n* c\n");
  });

  it("leaves no empty list, and copies with all that is in it", () => {
    expect(edit("- a\n  - only\n- b\n", (tr) => deleteBlock(tr, find(tr.doc, "only")))).toBe("- a\n- b\n");
    expect(edit("- only\n", (tr) => deleteBlock(tr, find(tr.doc, "only")))).toBe("");
    expect(edit("- [ ] a\n  - [x] n\n- [ ] b\n", (tr) => duplicateBlock(tr, find(tr.doc, "a")))).toBe("- [ ] a\n  - [x] n\n- [ ] a\n  - [x] n\n- [ ] b\n");
    expect(edit("Title\n===\n\n```js\nx\n```\n", (tr) => (duplicateBlock(tr, find(tr.doc, "x")), duplicateBlock(tr, 0)))).toBe("Title\n===\n\nTitle\n===\n\n```js\nx\n```\n\n```js\nx\n```\n");
  });

  it("never makes front matter out of a line at the top", () => {
    const text = move("top\n\n---\n\nmid\n\n---\n\nend\n", 1, "above", "top");
    expect(text).toBe("\n---\n\ntop\n\nmid\n\n---\n\nend\n");
    expect(openText(text).doc.childCount).toBe(5);
    expect(edit("---\na: 1\n---\n\none\n\n---\n", (tr) => moveBlock(tr, tr.doc.child(0).nodeSize, 0))).toBe("---\na: 1\n---\n\n---\n\none\n");
  });

  it("is safe in real files, and rewrites nothing else", { timeout: 60_000 }, () => {
    const root = `${process.cwd()}/node_modules/`;
    const every = Number(process.env.EVERY ?? 8);
    const files = readdirSync(root).filter((name) => !/^[.@]/.test(name)).flatMap((name) => readdirSync(root + name).filter((file) => /^readme\.md$/i.test(file)).map((file) => `${name}/${file}`)).sort().filter((_, i) => i % every === 0);
    const wrong: string[] = [];
    let done = 0;
    for (const name of files) {
      const text = readFileSync(root + name, "utf8");
      const opened = openDocument(text, codec);
      if (!opened.ok || text.length > 25_000 || text.includes("\r")) continue;
      const { doc, baseline } = opened;
      let seed = [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) & 0x7fffffff, 7);
      const random = (below: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), (seed >> 8) % below);
      const anywhere = () => doc.resolve(random(doc.content.size + 1));
      for (let i = 0; i < 8; i += 1) {
        const from = blockAt(anywhere());
        const node = doc.nodeAt(from)!;
        const { tr } = EditorState.create({ doc });
        const does = (["move", "move", "copy", "delete"] as const)[i % 4]!;
        if (does === "move") {
          const $near = anywhere();
          const to = placeBeside(doc, from, neighborAt($near, from), random(2) === 1, random(2) === 1);
          if (to === null) continue;
          moveBlock(tr, from, to);
        } else if (does === "copy") duplicateBlock(tr, from);
        else deleteBlock(tr, from);
        done += 1;
        tr.doc.check();
        let count = 0;
        tr.doc.descendants((other) => void (other === node && (count += 1)));
        if (count !== { move: 1, copy: 2, delete: 0 }[does]) wrong.push(`${name} ${does}: ${count} of it`);
        const saved = saveWithProof(tr.doc, baseline, codec);
        if (!saved.proven) wrong.push(`${name} ${does}: not proven`);
        const own = doc.child(doc.resolve(from).index(0));
        // A list can have got or lost an item, and two indented code blocks side by side would be one. All else stays as it is written.
        for (const { raw, nodes } of baseline.segments) if (!nodes.some((other) => other.eq(own) || isList(other)) && !/^ {4}/.test(raw) && !saved.text.includes(raw.trim())) wrong.push(`${name} ${does}: ${raw}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(done).toBeGreaterThan(100);
  });
});

describe("turning a block into another kind", () => {
  const change = (text: string, words: string, id: string) => {
    const { doc, baseline } = openText(text);
    const editor = new Editor({ element: document.createElement("div"), extensions: createExtensions(), content: doc.toJSON() });
    turnInto(editor, find(editor.state.doc, words), id);
    const now = codec.schema.nodeFromJSON(editor.state.doc.toJSON());
    editor.destroy();
    const saved = saveWithProof(now, baseline, codec);
    return { doc, now, ...saved };
  };
  const BLOCKS = [
    "Here **b** and [l](x.md)", "Here is\nmore", "Here [a][b] ![i](i.png) &mdash;\n\n[b]: x", "## Here `c`", "Here\n===", "```js\nHere = 1;\nb\n```", "    Here\n    b",
    "> Here\n>\n> two", "> - Here\n>   - i", "- Here\n- z", "- a\n- Here\n  - n1\n  - n2\n- z", "- a\n  - Here\n  - n2\n- z", "- a\n\n- Here\n\n  second\n\n- z",
    "1. a\n2. Here\n3. z", "- [ ] a\n- [x] Here\n  - [ ] n1\n- [ ] z", "- [x] Here", "* [ ] a\n  1. Here\n     - deep", "+ > Here",
  ];
  const words = (doc: PMNode) => doc.textBetween(0, doc.content.size, " ", " ").split(/\s+/).filter(Boolean);
  const atoms = (doc: PMNode) => {
    const all: string[] = [];
    doc.descendants((node) => void (node.isInline && !node.isText && node.type.name !== "hardBreak" && all.push(JSON.stringify(node.attrs))));
    return all;
  };

  it.each(BLOCKS)("loses nothing of %j", (block) => {
    const text = `Top\n\n${block}\n\nEnd\n`;
    const { doc } = openText(text);
    for (const id of turnsInto(doc, find(doc, "Here"))) {
      const { now, doc: before, proven, text: saved } = change(text, "Here", id);
      expect([id, proven, now.eq(before), words(now), atoms(now)]).toEqual([id, true, false, words(before), atoms(before)]);
      expect(saved.startsWith("Top\n\n") && saved.endsWith("\n\nEnd\n")).toBe(true);
    }
  });

  it("is what the user picked", () => {
    const list = "- a\n- Here\n  - n\n- z\n";
    expect(change("Here\n", "Here", "h2").text).toBe("## Here\n");
    expect(change("Here is\nmore **than\none** line\n", "Here", "h2").text).toBe("## Here is more **than one** line\n"); // a heading is one line
    expect(change("Here is\nmore\n", "Here", "h3").text).toBe("### Here is more\n");
    expect(change("- Here is\n  more\n", "Here", "h1").text).toBe("# Here is more\n");
    expect(change("Here\n", "Here", "checklist").text).toBe("- [ ] Here\n");
    expect(change("## Here\n", "Here", "bullet").text).toBe("- Here\n");
    expect(change("> Here\n>\n> two\n", "Here", "text").text).toBe("Here\n\ntwo\n");
    expect(change(list, "Here", "h2").text).toBe("- a\n\n## Here\n\n- n\n- z\n");
    expect(change(list, "Here", "numbered").text).toBe("1. a\n2. Here\n   - n\n3. z\n"); // a list is of one kind
    expect(change("- [ ] a\n  - [x] Here\n", "Here", "numbered").text).toBe("- [ ] a\n  1. Here\n");
  });

  it("offers only what is possible", () => {
    const offers = (text: string, block: string | number = "Here") => turnsInto(openText(text).doc, find(openText(text).doc, block)).join();
    expect(offers("Here\n")).toBe("h1,h2,h3,quote,bullet,numbered,checklist,code");
    expect(offers("## Here\n")).toBe("text,h1,h3,quote,bullet,numbered,checklist,code");
    expect(offers("- Here\n")).toBe("text,h1,h2,h3,numbered,checklist,code");
    expect(offers("Here ![i](i.png)\n")).not.toContain("code"); // the image would be gone
    expect(offers("```\nHere\nb\n```\n")).toBe("text,quote,bullet,numbered,checklist"); // a heading is one line
    expect(offers("> Here\n")).toBe("text");
    for (const text of ["> [!NOTE]\n> Here\n", "| Here |\n|---|\n", "```mermaid\nHere\n```\n"]) expect(offers(text)).toBe("");
    expect(offers("---\n\n<p>x</p>\n", 0) + offers("---\n\n<p>x</p>\n", 1)).toBe("");
    expect(blockMenu(openText("- Here\n").doc, 1).map(({ group, id }) => `${group}: ${id}`)).toEqual(["Block: duplicate", "Block: delete", "Turn into: text", "Turn into: h1", "Turn into: h2", "Turn into: h3", "Turn into: code", "Turn the list into: numbered", "Turn the list into: checklist"]);
  });
});

describe("one step up or down", () => {
  /** The file after each press, until nothing happens. */
  const steps = (text: string, block: string | number, down: boolean) => {
    const files: string[] = [];
    const { doc, baseline } = openText(text);
    let from = find(doc, block);
    let state = EditorState.create({ doc });
    for (let to = stepFrom(doc, from, down); to !== null; to = stepFrom(state.doc, from, down)) {
      const node = state.doc.nodeAt(from);
      const tr = moveBlock(state.tr, from, to);
      tr.doc.check();
      from += tr.getMeta("bbmdMoved").by;
      expect(tr.doc.nodeAt(from)).toBe(node);
      state = state.apply(tr);
      const saved = saveWithProof(state.doc, baseline, codec);
      expect(saved.proven).toBe(true);
      files.push(saved.text);
      if (files.length > 500) throw new Error("no end");
    }
    return files;
  };

  it("goes past the block beside it, and stops at the end", () => {
    expect(steps("one\n\n| a |\n|---|\n\n---\n", "one", true)).toEqual(["| a |\n|---|\n\none\n\n---\n", "| a |\n|---|\n\n---\n\none\n"]);
    expect(steps("one\n\n- a\n- b\n\ntwo\n", "two", false)).toEqual(["one\n\ntwo\n\n- a\n- b\n", "two\n\none\n\n- a\n- b\n"]);
    for (const text of ["x\n\none\n", "x\n\n- one\n", "x\n\n| one |\n|---|\n", "x\n\n```\none\n```\n"]) expect(steps(text, "one", true)).toEqual([]);
  });

  it("takes an item through its list, out of it, and into the next", () => {
    const tasks = "- [ ] a\n  - [ ] a1\n- [x] b\n\n## Done\n\n- [x] c\n";
    expect(steps(tasks, "a1", true)).toEqual([
      "- [ ] a\n- [ ] a1\n- [x] b\n\n## Done\n\n- [x] c\n",
      "- [ ] a\n- [x] b\n- [ ] a1\n\n## Done\n\n- [x] c\n",
      "- [ ] a\n- [x] b\n\n## Done\n\n- [ ] a1\n- [x] c\n",
      "- [ ] a\n- [x] b\n\n## Done\n\n- [x] c\n- [ ] a1\n",
    ]);
    // Past the items inside another one, not in between.
    expect(steps(tasks, "b", false)).toEqual(["- [x] b\n- [ ] a\n  - [ ] a1\n\n## Done\n\n- [x] c\n"]);
    expect(steps("text\n\n- a\n- b\n", "a", false)).toEqual(["- a\n\ntext\n\n- b\n"]);
    expect(steps("- a\n\n* b\n* c\n", "a", true)).toEqual(["* a\n* b\n* c\n", "* b\n* a\n* c\n", "* b\n* c\n* a\n"]);
    expect(steps("- a\n- b\n\n* c\n", "c", false)[0]).toBe("- a\n- b\n- c\n");
  });

  it("keeps the kind of an item", () => {
    expect(steps("1. a\n   - Why\n2. b\n", "Why", true)).toEqual([]);
    expect(steps("- [ ] a\n  - Files\n  - Check\n- [ ] b\n", "Files", true)).toEqual(["- [ ] a\n  - Check\n  - Files\n- [ ] b\n"]);
    expect(steps("- a\n  - [ ] t\n    - deep\n- b\n", "deep", true)[0]).toBe("- a\n  - [ ] t\n- deep\n- b\n");
    expect(steps("- a\n\n1. b\n", "a", true)).toEqual(["1. b\n\n- a\n"]);
  });

  it("comes to an end in real files, down and up", { timeout: 60_000 }, () => {
    const root = `${process.cwd()}/node_modules/`;
    const every = Number(process.env.EVERY ?? 16);
    const files = readdirSync(root).filter((name) => !/^[.@]/.test(name)).flatMap((name) => readdirSync(root + name).filter((file) => /^readme\.md$/i.test(file)).map((file) => `${name}/${file}`)).sort().filter((_, i) => i % every === 0);
    let pressed = 0;
    /** Saved, or not to be written: lists side by side, one kept as source, would be one, also with an empty paragraph between them. And an item takes in indented HTML below it. */
    const safe = (doc: PMNode, from: number, baseline: Parameters<typeof saveWithProof>[1]) => {
      const blocks = doc.children.filter((node) => node.type.name !== "paragraph" || node.content.size);
      const at = blocks.indexOf(doc.child(doc.resolve(from).index(0)));
      const raw = (node: PMNode | null | undefined) => !!node?.type.name.startsWith("raw");
      return saveWithProof(doc, baseline, codec).proven || [at - 1, at + 1].some((i) => raw(blocks[i]) || (raw(blocks[at]) && isList(blocks[i])));
    };
    for (const name of files) {
      const text = readFileSync(root + name, "utf8");
      const opened = openDocument(text, codec);
      if (!opened.ok || text.length > 12_000) continue;
      const lists: number[] = [];
      opened.doc.descendants((node, pos, parent) => void (isList(parent) && lists.push(pos)));
      for (const start of [find(opened.doc, opened.doc.childCount >> 1), lists[0], lists.at(-1)]) {
        if (start === undefined) continue;
        let [from, state] = [start, EditorState.create({ doc: opened.doc })];
        for (const down of [true, false]) {
          let count = 0;
          for (let to = stepFrom(state.doc, from, down); to !== null; to = stepFrom(state.doc, from, down)) {
            const tr = moveBlock(state.tr, from, to);
            tr.doc.check();
            from += tr.getMeta("bbmdMoved").by;
            state = state.apply(tr);
            pressed += 1;
            if ((count += 1) > opened.doc.nodeSize) throw new Error(`${name}: no end`);
            if (count % 7 === 1 && !safe(state.doc, from, opened.baseline)) throw new Error(`${name}: not proven`);
          }
          expect([name, safe(state.doc, from, opened.baseline)]).toEqual([name, true]);
        }
      }
    }
    expect(pressed).toBeGreaterThan(300);
  });
});

const ROW = 20;
/** Every line of text, divider and so on is ROW px high, from the top of the page. */
function fakeLayout(view: EditorView) {
  const rows = () => {
    const all: { dom: Node; pos: number; inside: number }[] = [];
    view.state.doc.descendants((node, pos, parent, index) => {
      if (isList(node)) return true;
      if (isList(parent)) return true;
      if (parent !== view.state.doc && !(isList(view.state.doc.resolve(pos).node(-1)) && (index === 0 || node.isTextblock))) return false;
      all.push({ dom: view.nodeDOM(pos)!, pos: node.isAtom ? pos : pos + 1, inside: pos });
      return false;
    });
    return all;
  };
  const original = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (!view.dom.contains(this)) return this.contains(view.dom) ? new DOMRect(0, 0, 800, 1000) : original.call(this);
    const mine = rows().flatMap(({ dom }, i) => (this.contains(dom) || dom.contains(this) ? [i] : []));
    return this === view.dom ? new DOMRect(48, 0, 700, 1000) : new DOMRect(48, mine[0]! * ROW, 700, (mine.at(-1)! - mine[0]! + 1) * ROW);
  });
  view.posAtCoords = ({ top }) => rows()[Math.floor(top / ROW)] ?? null;
}

const mount = async (text: string) => {
  const opened = openText(text);
  const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
  const view = render(<RichEditor text={text} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
  const dom = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  const { editor } = dom;
  const frame = () => act(() => new Promise((resolve) => setTimeout(resolve, 40)));
  await frame(); // then it can save
  fakeLayout(editor.view);
  const surface = dom.closest(".relative.mx-auto")!;
  const handle = () => view.getByRole("button", { name: "Move or change this block" });
  const point = async (row: number) => {
    fireEvent.mouseMove(surface, { clientY: row * ROW + 5 });
    await frame();
    return handle();
  };
  return {
    view,
    editor,
    writer: writer as MutableRefObject<Writer>,
    frame,
    point,
    /** Press the handle of a row and move to a place, without letting go. */
    drag: async (row: number, to: number) => {
      fireEvent.pointerDown(await point(row), { button: 0, clientX: 30, clientY: row * ROW + 5 });
      fireEvent.pointerMove(window, { clientX: 30, clientY: to * ROW });
      await frame();
    },
    drop: async () => {
      fireEvent.pointerUp(window);
      const button = view.container.querySelector<HTMLElement>(".bbmd-handle")!;
      fireEvent.click(button); // a browser sends that too
      await frame();
    },
    line: () => {
      const line = view.container.querySelector<HTMLElement>(".bbmd-drop")!;
      return line.hidden ? null : parseFloat(line.style.top) / ROW;
    },
    held: () => !view.container.querySelector<HTMLElement>(".bbmd-held")!.hidden,
    menu: () => view.queryByRole("listbox", { name: "This block" }),
    options: () => within(view.getByRole("listbox")).getAllByRole("option").map((option) => option.textContent),
    text: async () => {
      const saved = await writer.current!.textForSave!();
      expect(saved.proven).toBe(true);
      return saved.text;
    },
  };
};
const FILE = "# Plan\n\nFirst.\n\n---\n\n- [ ] a\n  - [ ] a1\n- [ ] b\n\nLast.\n";
// Rows:      0          1           2      3         4           5         6

describe("the handle", () => {
  it("moves a block where the line is, and ⌘Z takes that back", async () => {
    const s = await mount(FILE);
    act(() => void s.editor.commands.setTextSelection(after(s.editor.state.doc, "Fir")));
    await s.drag(1, 6.9);
    expect([s.line(), s.held()]).toEqual([7, true]);
    fireEvent.pointerMove(window, { clientX: 30, clientY: 2.8 * ROW });
    await s.frame();
    expect(s.line()).toBe(3);
    await s.drop();
    const moved = "# Plan\n\n---\n\nFirst.\n\n- [ ] a\n  - [ ] a1\n- [ ] b\n\nLast.\n";
    expect([await s.text(), s.line(), s.held(), s.menu()]).toEqual([moved, null, false, null]);
    act(() => void s.editor.commands.insertContent("X")); // the caret went along
    expect(await s.text()).toBe(moved.replace("First", "FirXst"));
    act(() => void (s.editor.commands.undo(), s.editor.commands.undo()));
    expect(await s.text()).toBe(FILE);
  });

  it("takes one item of a list, also one inside another", async () => {
    const s = await mount(FILE);
    await s.drag(4, 5.9);
    await s.drop();
    expect(await s.text()).toBe(FILE.replace("  - [ ] a1\n- [ ] b\n", "- [ ] b\n- [ ] a1\n"));
    await s.drag(2, 0.1); // a divider has no text to point at
    await s.drop();
    expect(await s.text()).toMatch(/^---\n\n# Plan\n\nFirst\.\n\n- \[ \] a\n/);
  });

  it("does nothing after Esc, where it can't go, or when the file changed meanwhile", async () => {
    const s = await mount(FILE);
    await s.drag(1, 5.9);
    fireEvent.keyDown(window, { key: "Escape" });
    expect([s.line(), s.held()]).toEqual([null, false]);
    await s.drop();
    await s.drag(1, 5.9);
    fireEvent.pointerCancel(window);
    await s.drag(3, 4.5); // into itself
    expect(s.line()).toBeNull();
    await s.drop();
    expect(await s.text()).toBe(FILE);
    await s.drag(1, 5.9);
    act(() => void s.writer.current.applyExternal(FILE.replace("First", "Second"), "outside"));
    await s.drop();
    expect([await s.text(), s.held()]).toEqual([FILE.replace("First", "Second"), false]);
    await s.drag(1, 5.9);
    s.view.unmount();
    fireEvent.pointerUp(window);
  });

  it("opens the menu of its block, which works with the keys", async () => {
    const s = await mount(FILE);
    act(() => void s.editor.commands.setTextSelection(3));
    const press = (key: string) => fireEvent.keyDown(s.editor.view.dom, { key });
    const click = async (row: number) => {
      const handle = await s.point(row);
      fireEvent.pointerDown(handle, { button: 0, clientX: 30, clientY: row * ROW });
      fireEvent.pointerUp(window);
      fireEvent.click(handle);
    };
    await click(1);
    expect([s.held(), s.options()[0], s.options().length]).toEqual([true, expect.stringContaining("Duplicate"), 10]);
    press("Escape");
    expect([s.menu(), s.held()]).toEqual([null, false]);
    expect(s.editor.state.selection.from).toBe(3);
    await click(1);
    press("ArrowDown");
    press("Enter");
    expect(await s.text()).toBe(FILE.replace("First.\n\n", ""));
    act(() => void s.editor.commands.undo());
    await click(4);
    press("Enter");
    expect(await s.text()).toBe(FILE.replace("  - [ ] a1\n", "  - [ ] a1\n  - [ ] a1\n"));
    act(() => void s.editor.commands.undo());
    await click(6);
    fireEvent.click(within(s.menu()!).getByRole("option", { name: /Heading 2/ }));
    expect([await s.text(), s.menu(), s.held()]).toEqual([FILE.replace("Last.", "## Last."), null, false]);
    await click(2);
    expect(s.options()).toHaveLength(2);
    act(() => void s.editor.commands.insertContent("X")); // typing closes it
    expect([s.menu(), s.held()]).toEqual([null, false]);
  });

  it("gets back the exact file with ⌘Z, also when it was saved meanwhile", async () => {
    const file = "Top\n===\n\n|a|b|\n|-|-|\n|1|2|\n\n* [ ] x\n    * [ ] x1\n\n    more\n* [ ] y\n\nLast __one__.\n";
    const s = await mount(file);
    const save = async () => act(async () => s.writer.current.saved(await s.text()));
    const pick = async (row: number, name: RegExp) => {
      fireEvent.click(await s.point(row));
      fireEvent.click(within(s.menu()!).getByRole("option", { name }));
      await save();
    };
    await pick(1, /Delete/);
    await pick(1, /Heading 2/);
    await s.drag(0, 1.9);
    await s.drop();
    await save();
    expect(await s.text()).not.toContain("|a|b|");
    for (let i = 0; i < 3; i += 1) {
      act(() => void s.editor.commands.undo());
      await save();
    }
    expect(await s.text()).toBe(file);
  });

  it("lets go of a block that may be somewhere else now", async () => {
    const s = await mount(FILE);
    const handle = await s.point(1);
    fireEvent.click(handle);
    expect(s.menu()).toBeTruthy();
    act(() => void s.writer.current.applyExternal(`New.\n\n${FILE}`, "outside"));
    expect([s.menu(), s.held(), handle.hidden]).toEqual([null, false, true]);
    expect((await s.point(2)).hidden).toBe(false);
    act(() => void s.writer.current.applyExternal(FILE, "outside"));
    expect(handle.hidden).toBe(true);
  });

  it("follows the pointer again after a click", async () => {
    const s = await mount(FILE);
    const handle = await s.point(1);
    fireEvent.pointerDown(handle, { button: 0, clientX: 30, clientY: ROW });
    fireEvent.pointerUp(window);
    fireEvent.click(handle);
    fireEvent.keyDown(s.editor.view.dom, { key: "Escape" });
    expect((await s.point(6)).style.top).toBe(`${6 * ROW}px`);
  });
});

describe("the keys", () => {
  const keys = (s: Awaited<ReturnType<typeof mount>>) => ({
    press: (key: string, how: object = { altKey: true }) => act(() => void fireEvent.keyDown(s.editor.view.dom, { key, ...how })),
    caret: (words: string) => act(() => void s.editor.commands.setTextSelection(after(s.editor.state.doc, words))),
  });

  it("move the block with the caret, a step of ⌘Z each", async () => {
    const s = await mount(FILE);
    const { press, caret } = keys(s);
    caret("Fir");
    press("ArrowDown");
    press("ArrowDown");
    const moved = "# Plan\n\n---\n\n- [ ] a\n  - [ ] a1\n- [ ] b\n\nFirst.\n\nLast.\n";
    expect(await s.text()).toBe(moved);
    act(() => void s.editor.commands.insertContent("X"));
    expect(await s.text()).toBe(moved.replace("First", "FirXst"));
    act(() => void s.editor.commands.undo());
    act(() => void s.editor.commands.undo());
    expect(await s.text()).toBe("# Plan\n\n---\n\nFirst.\n\n- [ ] a\n  - [ ] a1\n- [ ] b\n\nLast.\n");
    act(() => void s.editor.commands.undo());
    expect(await s.text()).toBe(FILE);
    press("ArrowUp");
    expect((await s.text()).startsWith("First.\n\n# Plan\n")).toBe(true);
  });

  it("copy the block, and go to the copy", async () => {
    const s = await mount(FILE);
    const { press, caret } = keys(s);
    caret("a1");
    press("d", { ctrlKey: true });
    act(() => void s.editor.commands.insertContent("X"));
    const copied = FILE.replace("  - [ ] a1\n", "  - [ ] a1\n  - [ ] a1\n");
    expect(await s.text()).toBe(copied.replace("a1\n- [ ] b", "a1X\n- [ ] b"));
    act(() => void s.editor.commands.undo()); // only what was typed, however soon that was
    expect(await s.text()).toBe(copied);
    act(() => void s.editor.commands.undo());
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    press("d", { ctrlKey: true }); // deletes the next character there
    press("d", { metaKey: true, shiftKey: true });
    expect(await s.text()).toBe(FILE);
    press("d", { metaKey: true });
    expect(await s.text()).toBe(FILE.replace("  - [ ] a1\n", "  - [ ] a1\n  - [ ] a1\n"));
    act(() => void s.editor.commands.undo());
    caret("First");
    fireEvent.click(await s.point(5)); // the open menu is that of another block
    press("d", { metaKey: true });
    expect([await s.text(), s.menu()]).toEqual([FILE.replace("- [ ] b\n", "- [ ] b\n- [ ] b\n"), null]);
  });

  it("stay with a divider or cells that are selected", async () => {
    const s = await mount("| a | b |\n|---|---|\n\n---\n\none\n\ntwo\n\nthree\n");
    const { press } = keys(s);
    const { view } = s.editor;
    act(() => view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, find(view.state.doc, 1)))));
    press("ArrowDown");
    press("ArrowDown");
    expect(await s.text()).toBe("| a | b |\n|---|---|\n\none\n\ntwo\n\n---\n\nthree\n");
    expect(view.state.selection).toBeInstanceOf(NodeSelection);
    act(() => view.dispatch(view.state.tr.setSelection(CellSelection.create(view.state.doc, 2, 2 + view.state.doc.nodeAt(2)!.nodeSize))));
    press("ArrowDown");
    press("ArrowDown");
    expect(await s.text()).toBe("one\n\ntwo\n\n| a | b |\n|---|---|\n\n---\n\nthree\n");
    expect(view.state.selection).toBeInstanceOf(CellSelection);
  });

  it("do nothing at the end, for more than one block, with ⇧, or in a menu", async () => {
    const s = await mount(FILE);
    const { press, caret } = keys(s);
    caret("Last");
    const { from } = s.editor.state.selection;
    press("ArrowDown");
    expect(s.editor.state.selection.from).toBe(from);
    press("ArrowUp", { altKey: true, shiftKey: true });
    act(() => void s.editor.commands.setTextSelection({ from: 3, to: from }));
    press("ArrowDown");
    press("d", { ctrlKey: true });
    expect(await s.text()).toBe(FILE);
    caret("Last.");
    act(() => void s.editor.commands.insertContent(" /"));
    expect(s.view.getByRole("listbox", { name: "Insert block" })).toBeTruthy();
    press("ArrowUp");
    expect(await s.text()).toBe(FILE.replace("Last.", "Last. /"));
  });

  it("keep a note for as many steps as ⌘Z goes back", async () => {
    const lines = Array.from({ length: 40 }, (_, i) => `Line ${i + 10}.`);
    const s = await mount(`Mine.\n\n${lines.join("\n\n")}\n`);
    const { press, caret } = keys(s);
    act(() => setPlaces(s.editor.view, [{ id: 1, from: 1, to: 5 }]));
    caret("Mine");
    for (let i = 0; i < 40; i += 1) press("ArrowDown");
    const noted = () => placesOf(s.editor.state).map((place) => s.editor.state.doc.textBetween(place.from, place.to));
    expect([s.editor.state.doc.lastChild!.textContent, noted()]).toEqual(["Mine.", ["Mine"]]);
    for (let i = 0; i < 40; i += 1) act(() => void s.editor.commands.undo());
    expect([s.editor.state.doc.firstChild!.textContent, noted()]).toEqual(["Mine.", ["Mine"]]);
  });
});

describe("what is on a block that moves", () => {
  it("keeps its notes", async () => {
    const s = await mount(FILE);
    const from = after(s.editor.state.doc, "First") - 5;
    act(() => setPlaces(s.editor.view, [{ id: 1, from, to: from + 5 }]));
    await s.drag(1, 6.9);
    await s.drop();
    const noted = () => [...placesOf(s.editor.state).map((place) => s.editor.state.doc.textBetween(place.from, place.to)), s.view.container.querySelector(".bbmd-note")?.textContent];
    expect(noted()).toEqual(["First", "First"]);
    act(() => void s.editor.commands.undo());
    expect([await s.text(), ...noted()]).toEqual([FILE, "First", "First"]);
    act(() => void s.editor.commands.redo());
    expect([(await s.text()).endsWith("Last.\n\nFirst.\n"), ...noted()]).toEqual([true, "First", "First"]);
  });

  it("keeps an agent's change, which can still be undone", async () => {
    const s = await mount(FILE);
    act(() => void s.writer.current.applyExternal(FILE.replace("First.", "Second.").replace("Last", "End"), "outside"));
    await s.drag(1, 6.9);
    await s.drop();
    const undo = () => Array.from(s.editor.view.dom.querySelectorAll<HTMLElement>('.bbmd-change button[title^="Put"]'));
    const marks = () => Array.from(s.editor.view.dom.querySelectorAll(".bbmd-change"), (box) => `${box.querySelector(".bbmd-old")?.textContent} > ${box.nextElementSibling?.textContent}`);
    expect(marks()).toEqual(["Last. > End.", "First. > Second."]);
    act(() => void s.editor.commands.undo());
    expect(marks()).toEqual(["First. > Second.", "Last. > End."]);
    act(() => void s.editor.commands.redo());
    expect(marks()).toEqual(["Last. > End.", "First. > Second."]);
    act(() => undo()[1]!.click()); // the moved one is the last now
    expect(await s.text()).toBe("# Plan\n\n---\n\n- [ ] a\n  - [ ] a1\n- [ ] b\n\nEnd.\n\nFirst.\n");
    act(() => undo()[0]!.click());
    expect(await s.text()).toBe("# Plan\n\n---\n\n- [ ] a\n  - [ ] a1\n- [ ] b\n\nLast.\n\nFirst.\n");
  });
});
