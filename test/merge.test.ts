import type { Node as PMNode } from "@tiptap/pm/model";
import type { Transform } from "@tiptap/pm/transform";
import { describe, expect, it } from "vitest";
import { after, codec, edit, openText, typeAfter } from "./edit";

const { schema } = codec;
/** The innermost `type` node around `find`, and where it starts. */
function around(doc: PMNode, find: string, type: RegExp): { node: PMNode; pos: number } {
  const $pos = doc.resolve(after(doc, find));
  for (let depth = $pos.depth; depth > 0; depth -= 1) if (type.test($pos.node(depth).type.name)) return { node: $pos.node(depth), pos: $pos.before(depth) };
  throw new Error(`no ${type} around ${find}`);
}
const ITEM = /^(?:listItem|taskItem)$/;
const remove = (type: RegExp, find: string) => (tr: Transform, doc: PMNode) => {
  const { node, pos } = around(doc, find, type);
  tr.delete(pos, pos + node.nodeSize);
};
const item = (text: string) => schema.nodes.listItem!.create(null, schema.nodes.paragraph!.create(null, schema.text(text)));
const addBelow = (find: string, text = "new") => (tr: Transform, doc: PMNode) => {
  const { node, pos } = around(doc, find, ITEM);
  tr.insert(pos + node.nodeSize, item(text));
};
const tick = (find: string) => (tr: Transform, doc: PMNode) => {
  const { node, pos } = around(doc, find, ITEM);
  tr.setNodeAttribute(pos, "checked", !node.attrs.checked);
};

describe("the items of a list that aren't edited keep their source", () => {
  it.each([
    ["wide bullets and deep indents", "*   one\n    * a_b\n\n        text\n*   X\n*   [see](u) _it_ https://x.dev\n"],
    ["1. 1. 1.", "1. one\n1. X\n1. three\n"],
    ["numbers out of order", "1. one\n2. X\n2. two\n5. three\n"],
    ["some blank lines", "- one\n\n- X\n- three\n\n\n- four\n"],
    ["a wrapped line without its indent", "- one\ntwo\n- X\n"],
    ["a list indented by a space", " - one _a_\n - X\n - three\n"],
    ["tabs", "-\tone\n\t- a\n-\tX\n-\tthree\n"],
    ["a nested checklist, 4 spaces in", "- [ ] __Phase__ 1\n    - [x] a\n    - [ ] X\n    - [ ] c\n- [ ] Phase 2\n"],
    ["the rest of the same item", "1.  X\n\n    ~~~sh\n    npm i\n    ~~~\n\n    * _a_\n    * b\n2.  two\n"],
    ["below a paragraph of the item", "- one\n\n    para _a_\n\n    X\n\n- two\n"],
    ["checkboxes and plain bullets in one list", "* [ ] _a_\n* X\n* [x] _b_\n* _c_\n"],
    ["both in a nested list", "- one\n    - [ ] _a_\n    - X\n    - _b_\n"],
    ["a list in a quote", "> [!NOTE]\n> Text _a_\n>\n> * _b_\n> * X\n>    * _c_\n"],
    ["a list in a quote in a list", "* > * _b_\n  > * X\n* _c_\n"],
  ])("%s", (_, text) => {
    expect(typeAfter(text, "X", "Y")).toBe(text.replace("X", "XY"));
  });

  it("ticks a box by changing one character", () => {
    const text = "* [ ] one _a_\n\n    + [X] two\n    + [ ] three\n* [x] four\n";
    expect(edit(text, tick("one"))).toBe(text.replace("[ ] one", "[x] one"));
    expect(edit(text, tick("two"))).toBe(text.replace("[X] two", "[ ] two"));
    expect(edit(text, tick("four"))).toBe(text.replace("[x] four", "[ ] four"));
  });

  it("ticks a box in a list with plain bullets too", () => {
    const text = "* _a_\n* [ ] b\n* _c_\n* [ ] _d_\n";
    expect(edit(text, tick("b"))).toBe(text.replace("[ ] b", "[x] b"));
    expect(edit(text, addBelow("a"))).toBe("* _a_\n* new\n* [ ] b\n* _c_\n* [ ] _d_\n");
    expect(edit(text, remove(/^taskList$/, "b"))).toBe("* _a_\n* _c_\n* [ ] _d_\n");
  });

  it("writes a new item like the ones around it", () => {
    expect(edit("*   _a_\n*   b\n", addBelow("a"))).toBe("*   _a_\n*   new\n*   b\n");
    expect(edit("- a\n\n- _b_\n", addBelow("b"))).toBe("- a\n\n- _b_\n\n- new\n");
    expect(edit("- a\n    - _b_\n- c\n", addBelow("b"))).toBe("- a\n    - _b_\n    - new\n- c\n");
    expect(edit("1. _a_\n1. b\n", addBelow("a"))).toBe("1. _a_\n1. new\n1. b\n");
  });

  it("moves the numbers on, and the lines below them", () => {
    const text = "8. a\n9. _b_\n\n   more\n10. c\n";
    expect(edit(text, addBelow("a"))).toBe("8. a\n9. new\n10. _b_\n\n    more\n11. c\n");
    expect(edit("1. a\n2. b\n3. _c_\n", remove(ITEM, "b"))).toBe("1. a\n2. _c_\n");
  });

  it("empties an item", () => {
    const clear = (find: string) => (tr: Transform, doc: PMNode) => tr.delete(after(doc, find) - find.length, after(doc, find));
    expect(edit("* one\n    * two\n* _c_\n", clear("two"))).toBe("* one\n    * &nbsp;\n* _c_\n");
    expect(edit("*   one\n*   _c_\n", clear("one"))).toBe("*\n*   _c_\n");
    expect(edit("*   [ ] one\n*   [ ] _c_\n", clear("one"))).toBe("*   [ ]\n*   [ ] _c_\n");
  });

  it("takes out only the deleted item", () => {
    expect(edit("* _a_\n\n* b\n* _c_\n", remove(ITEM, "b"))).toBe("* _a_\n\n* _c_\n");
    expect(edit("* _a_\n* b\n", remove(ITEM, "b"))).toBe("* _a_\n");
  });

  it("puts an item into the one above it", () => {
    const text = "*   _a_\n    more\n*   b\n*   _c_\n";
    const saved = edit(text, (tr, doc) => {
      const { node, pos } = around(doc, "b", ITEM);
      tr.delete(pos, pos + node.nodeSize).insert(pos - 1, schema.nodes.bulletList!.create({ marker: "-" }, node));
    });
    expect(saved).toBe("*   _a_\n    more\n    - b\n*   _c_\n");
  });

  it("keeps both halves of a list split by a paragraph", () => {
    const text = "* _a_\n* _b_\n* _c_\n";
    const saved = edit(text, (tr, doc) => {
      const list = doc.firstChild!;
      const half = (from: number, to: number) => list.copy(list.content.cut(from, to));
      const at = list.child(0).nodeSize;
      tr.replaceWith(0, list.nodeSize, [half(0, at), schema.nodes.paragraph!.create(null, schema.text("x")), half(at, list.content.size)]);
    });
    expect(saved).toBe("* _a_\n\nx\n\n* _b_\n* _c_\n");
  });
});

describe("the rows of a table that aren't edited keep their source", () => {
  const TABLE = "| a_b   |  c |\n|:------|---:|\n| _one_ | X  |\n|two|   3|\n";

  it("and so do the other cells of the row", () => {
    expect(typeAfter(TABLE, "X", "Y")).toBe(TABLE.replace("X  |", "XY |"));
    expect(typeAfter(TABLE, "X", " is long")).toBe(TABLE.replace("X  |", "X is long |"));
    expect(typeAfter(TABLE, "two", "!")).toBe(TABLE.replace("two", "two!"));
    expect(typeAfter(TABLE, "a_b", "c")).toBe(TABLE.replace("a_b  ", "a_bc "));
    expect(typeAfter("a|b\n-|-\n1|X\n2|\\|\n", "X", "|")).toBe("a|b\n-|-\n1|X\\|\n2|\\|\n");
  });

  it("when a row is added or deleted", () => {
    expect(edit(TABLE, remove(/^tableRow$/, "X"))).toBe("| a_b   |  c |\n|:------|---:|\n|two|   3|\n");
    const saved = edit(TABLE, (tr, doc) => {
      const { node, pos } = around(doc, "X", /^tableRow$/);
      const cell = (text: string, i: number) => node.child(i).copy(schema.nodes.paragraph!.create(null, schema.text(text)).content.size ? node.child(i).content.replaceChild(0, schema.nodes.paragraph!.create(null, schema.text(text))) : node.child(i).content);
      tr.insert(pos + node.nodeSize, node.copy(node.content.replaceChild(0, cell("n", 0)).replaceChild(1, cell("m", 1))));
    });
    expect(saved).toBe(TABLE.replace("|two", "| n     | m  |\n|two"));
  });

  it("but not when a column is", () => {
    const saved = edit(TABLE, (tr, doc) => {
      const cells: [number, number][] = [];
      doc.descendants((node, pos, parent) => void (parent?.type.name === "tableRow" && parent.lastChild === node && cells.push([pos, node.nodeSize])));
      for (const [pos, size] of cells.reverse()) tr.delete(pos, pos + size);
    });
    expect(saved).toBe("| a_b  |\n| :----- |\n| *one* |\n| two   |\n");
  });
});

it("any mix of edits is proven, and leaves every other line of the list alone", () => {
  let seed = 3;
  const random = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let round = 0; round < 150; round += 1) {
    const bullet = ["-", "*   ", "+", "1.", "1)"][random(5)]!;
    const deep = " ".repeat([3, 4][random(2)]! + (bullet.length > 2 ? 1 : 0));
    const lines: string[] = [];
    for (let i = 0; i < 3 + random(8); i += 1) {
      lines.push(`${bullet} _i${i}_ q${i}`.replace("    _", "   _"));
      if (random(3) === 0) lines.push(`${deep}wrapped_${i} __w__`);
      if (random(3) === 0) for (let k = 0; k <= random(3); k += 1) lines.push(`${deep}* _n${i}-${k}_ [x](u_v)`);
      if (random(4) === 0) lines.push("");
    }
    while (lines[lines.length - 1] === "") lines.pop();
    const text = `Before\n\n${lines.join("\n")}\n\nAfter\n`;
    const names = [...text.matchAll(/_(i\d+|n\d+-\d+)_/g)].map((match) => match[1]!);
    const picked = names[random(names.length)]!;
    const kind = random(3);
    const saved = edit(text, kind === 0 ? remove(ITEM, picked) : kind === 1 ? addBelow(picked) : (tr, doc) => tr.insert(after(doc, picked), schema.text("Z")));
    const now = new Set(saved.split("\n"));
    // What may change: the edited paragraph, wrapped line too, or all of the deleted item.
    const own = picked.startsWith("i") ? `|wrapped_${picked.slice(1)}\\b` : "";
    const gone = new RegExp(`_${picked}_${own}${kind === 0 && own ? `|_n${picked.slice(1)}-` : ""}`);
    for (const line of lines) if (!gone.test(line) || kind === 1) expect(now.has(line), `${kind} ${picked}\n${text}\n${saved}`).toBe(true);
  }
});
