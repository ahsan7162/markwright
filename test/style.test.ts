// What the user edits or adds is written the way the rest of the file is.
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { sinkListItem } from "@tiptap/pm/schema-list";
import { Transform } from "@tiptap/pm/transform";
import { describe, expect, it } from "vitest";
import { createProofHost } from "../fidelity/proof-host";
import { openDocument, saveWithProof, saveWithRemoteProof } from "../fidelity/document";
import { after, codec, edit, openText, typeAfter } from "./edit";

const { schema } = codec;
const { marks, nodes } = schema;
const addAtEnd = (text: string, node: PMNode) => edit(text, (tr, doc) => tr.insert(doc.content.size, node));
const paragraph = (text: string) => nodes.paragraph!.create(null, schema.text(text));
const list = (type: string, ...items: string[]) =>
  nodes[type]!.create(null, items.map((text) => nodes[type === "taskList" ? "taskItem" : "listItem"]!.create(null, paragraph(text))));
const mark = (text: string, word: string, type: string) => edit(text, (tr, doc) => tr.addMark(after(doc, word) - word.length, after(doc, word), marks[type]!.create()));
const nest = (text: string, item: string) => {
  const { doc } = openText(text);
  let state = EditorState.create({ doc });
  state = state.apply(state.tr.setSelection(TextSelection.create(doc, after(doc, item))));
  let next = doc;
  sinkListItem(nodes.listItem!)(state, (tr) => (next = tr.doc));
  return edit(text, (tr) => tr.replaceWith(0, tr.doc.content.size, next.content));
};

describe("an edited line keeps how it was written", () => {
  it.each([
    ["italic with _", "Some _soft_ words X here.\n"],
    ["bold with __", "Some __loud__ words X here.\n"],
    ["both", "___all___, __a _b_ c__ and _d __e__ f_ X\n"],
    ["strikethrough with ~", "Some ~old~ words X here.\n"],
    ["a mix", "*a* _b_ **c** __d__ X\n"],
    ["an underlined heading", "The title X\n======\n\nMore X.\n\nPart X\n---\n\nText.\n"],
    ["an underlined heading that starts like a list", "1\\. X\n=====\n"],
    ["a ~~~ code block", "~~~js\nlet X;\n~~~\n"],
    ["a longer fence", "`````\nX\n`````\n"],
    ["in a list", "*   _a_ X\n*   __b__\n"],
    ["in a table", "| a | b |\n| - | - |\n| _c_ X | __d__ |\n"],
  ])("%s", (_name, text) => expect(typeAfter(text, "X", "Y")).toBe(text.replace("X", "XY")));

  it("where Markdown can't read it so, only that one changes", () => {
    const letterAfter = (text: string, find: string) => edit(text, (tr, doc) => tr.insert(after(doc, find), schema.text("x", [])));
    expect(letterAfter("An _ab_ and _c_.\n", "ab")).toBe("An *ab*x and _c_.\n");
    expect(letterAfter("An __ab__ and __c__.\n", "ab")).toBe("An **ab**x and __c__.\n");
  });

  it("bold in bold is one", () => expect(typeAfter("**a __b__ c** X\n", "X", "Y")).toBe("**a b c** XY\n"));
  it("a ~~~ code block with a ~~~ in it", () => expect(typeAfter("~~~\na\n~~~\n", "a", "\n~~~\nb")).toBe("~~~~\na\n~~~\nb\n~~~~\n"));
  it("an underlined heading made a lower one, or emptied", () => {
    const level = (to: number) => edit("Title\n=====\n\nText.\n", (tr) => tr.setNodeAttribute(0, "level", to));
    expect(level(2)).toBe("Title\n-----\n\nText.\n");
    expect(level(3)).toBe("### Title\n\nText.\n");
    expect(edit("Title\n=====\n\nText.\n", (tr) => tr.delete(1, 6))).toBe("#\n\nText.\n");
  });
});

describe("something new is written like the others in the file", () => {
  it("bold, italic and strikethrough", () => {
    expect(mark("An _a_, a __b__ and a ~c~.\n\nOne word.\n", "word", "italic")).toBe("An _a_, a __b__ and a ~c~.\n\nOne _word_.\n");
    expect(mark("An _a_, a __b__ and a ~c~.\n\nOne word.\n", "word", "bold")).toBe("An _a_, a __b__ and a ~c~.\n\nOne __word__.\n");
    expect(mark("An _a_, a __b__ and a ~c~.\n\nOne word.\n", "word", "strike")).toBe("An _a_, a __b__ and a ~c~.\n\nOne ~word~.\n");
    expect(mark("Both *a*, *b* and _c_.\n\nOne word.\n", "word", "italic")).toContain("One *word*.");
    expect(mark("No style here, one word.\n", "word", "bold")).toBe("No style here, one **word**.\n");
  });
  it("bold that grows, as the word it started with", () => expect(mark("A __b__ word, **c** and **d**.\n", " word", "bold")).toBe("A __b word__, **c** and **d**.\n"));

  it("lists", () => {
    expect(addAtEnd("* a\n* b\n\nText.\n", list("bulletList", "c", "d"))).toBe("* a\n* b\n\nText.\n\n* c\n* d\n");
    expect(addAtEnd("*   a\n*   b\n\nText.\n", list("taskList", "c"))).toBe("*   a\n*   b\n\nText.\n\n*   [ ] c\n");
    expect(addAtEnd(" + a\n + b\n\nText.\n", list("bulletList", "c", "d"))).toBe(" + a\n + b\n\nText.\n\n + c\n + d\n");
    expect(addAtEnd("1) a\n2) b\n\nText.\n", list("orderedList", "c", "d"))).toBe("1) a\n2) b\n\nText.\n\n1) c\n2) d\n");
    expect(addAtEnd("Text.\n", list("bulletList", "c"))).toBe("Text.\n\n- c\n");
  });
  it("lists in lists", () => {
    expect(nest("* a\n* b\n", "b")).toBe("* a\n  * b\n");
    expect(nest("*   a\n*   b\n", "b")).toBe("*   a\n    *   b\n");
    expect(nest("- a\n    - b\n- c\n- d\n", "d")).toBe("- a\n    - b\n- c\n    - d\n");
    expect(nest("- a\n\t- b\n- c\n- d\n", "d")).toBe("- a\n\t- b\n- c\n\t- d\n");
    expect(nest("- a\n  * b\n\nText.\n\n- c\n- d\n", "d")).toBe("- a\n  * b\n\nText.\n\n- c\n  * d\n");
    expect(nest("- a\n    - b\n\nText.\n\n1. c\n2. d\n", "d")).toBe("- a\n    - b\n\nText.\n\n1. c\n    1. d\n");
    expect(nest("1. a\n2. b\n", "b")).toBe("1. a\n   1. b\n");
  });

  it("headings and code blocks", () => {
    const heading = (level: number, text: string) => nodes.heading!.create({ level }, schema.text(text));
    const file = "Title\n=====\n\nPart\n----\n\n~~~js\na\n~~~\n";
    expect(addAtEnd(file, heading(2, "Another"))).toBe(`${file}\nAnother\n-------\n`);
    expect(addAtEnd(file, heading(3, "Small"))).toBe(`${file}\n### Small\n`);
    expect(addAtEnd(file, nodes.codeBlock!.create({ language: "ts" }, schema.text("b")))).toBe(`${file}\n~~~ts\nb\n~~~\n`);
    expect(addAtEnd("# Title\n", heading(2, "Another"))).toBe("# Title\n\n## Another\n");
  });
});

describe("the save's check", () => {
  const opened = openText("An _a_ here.\n\n* x\n\nOne word.\n");
  const at = after(opened.doc, "word");
  const { doc } = new Transform(opened.doc).addMark(at - 4, at, marks.italic!.create());

  it("reads new text back as the very same, and saves nothing the next time", () => {
    const saved = saveWithProof(doc, opened.baseline, codec);
    expect(saved.text).toBe("An _a_ here.\n\n* x\n\nOne _word_.\n");
    expect(saved.proof?.canonical).toBeDefined(); // the same nodes, not only equivalent ones
    const again = openDocument(saved.text, codec, { previous: opened.baseline, parsed: saved.proof, doc });
    if (!again.ok) throw new Error("gated");
    expect(saveWithProof(doc, again.baseline, codec)).toEqual({ text: saved.text, proof: null, proven: true });
  });

  it("finds the same style in the worker", async () => {
    const host = createProofHost(() => codec);
    const saved = await saveWithRemoteProof(doc, opened.baseline, codec, async (sent, body) => {
      host({ type: "sync", id: 1, version: 1, base: null, ops: sent.children.map((node) => node.toJSON()), final: true, count: sent.childCount, mdx: false, size: sent.content.size });
      const reply = host({ type: "prove", id: 1, req: 1, version: 1, body });
      return reply && "answer" in reply ? reply.answer : null;
    });
    expect(saved.text).toBe("An _a_ here.\n\n* x\n\nOne _word_.\n");
    expect(saved.proof?.canonical).toBeDefined();
  });
});
