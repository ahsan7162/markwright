import { describe, expect, it } from "vitest";
import { openDocument, saveWithProof } from "../fidelity/document";
import { Transform } from "@tiptap/pm/transform";
import { after, codec, edit, openText, typeAfter } from "./edit";

const at = (text: string, find: string) => {
  let pos = -1;
  openText(text).doc.descendants((node, p) => {
    if (pos < 0 && node.attrs.raw === find) pos = p;
  });
  if (pos < 0) throw new Error(`no raw piece ${find}`);
  return pos;
};
const text = (value: string) => codec.schema.text(value);
const pieces = (source: string) => {
  const found: string[] = [];
  openText(source).doc.descendants((node) => {
    if (node.attrs.raw) found.push(`${node.attrs.kind} ${node.attrs.raw}`);
  });
  return found;
};

describe("reference links", () => {
  it("keeps every kind of use, and each definition, as written", () => {
    const source = "See [the docs][docs], [docs][], [Docs] and ![logo][img].\n\n[docs]: https://a.dev 'Title'\n[img]: <l o.png>\n[two lines]:\n  https://b.dev\n  \"T\"\n";
    expect(pieces(source)).toEqual([
      "reference [the docs][docs]",
      "reference [docs][]",
      "reference [Docs]",
      "reference ![logo][img]",
      "definition [docs]: https://a.dev 'Title'",
      "definition [img]: <l o.png>",
      'definition [two lines]:\n  https://b.dev\n  "T"',
    ]);
  });

  it("leaves brackets without a definition as text", () => {
    expect(pieces("A [note] and [x][y] here.\n\n[z]: https://a.dev\n")).toEqual(["definition [z]: https://a.dev"]);
    expect(typeAfter("A [note] and [x][y] here.\n\n[z]: https://a.dev\n", "here", "!")).toBe("A [note] and [x][y] here!.\n\n[z]: https://a.dev\n");
  });

  it("keeps the second of two definitions with the same name", () => {
    const source = "[a]: https://one.dev\n[a]: https://two.dev\n\nSee [a].\n";
    expect(typeAfter(source, ".", " Yes.")).toBe("[a]: https://one.dev\n[a]: https://two.dev\n\nSee [a]. Yes.\n");
  });

  it("changes only the words typed next to a reference", () => {
    const source = "See [the **docs** `x`][docs] now, *or [later][docs]*.\n\n- item [docs]\n\n[docs]: https://a.dev\n";
    expect(typeAfter(source, "See ", "all ")).toBe(source.replace("See ", "See all "));
    expect(typeAfter(source, " now", " or then")).toBe(source.replace(" now", " now or then"));
    expect(typeAfter(source, "item ", "one ")).toBe(source.replace("item ", "item one "));
  });

  it.each(["See ", "(", "!", "**"])("keeps the reference when %j is typed right before it", (typed) => {
    const source = "[docs] is it.\n\n[docs]: https://a.dev\n";
    const saved = edit(source, (tr) => tr.insert(at(source, "[docs]"), text(typed)));
    expect(saved.replace(/\\/g, "")).toBe(typed + source);
    expect(pieces(saved)).toEqual(pieces(source));
  });

  it.each(["(see)", ": yes", "[x]", "[docs]", "[]", "s"])("keeps the reference when %j is typed right after it", (typed) => {
    const source = "[docs] is it.\n\n[docs]: https://a.dev\n";
    const saved = edit(source, (tr) => tr.insert(at(source, "[docs]") + 1, text(typed)));
    expect(saved.replace(/\\/g, "")).toBe(source.replace("[docs]", `[docs]${typed}`));
    expect(pieces(saved)).toEqual(pieces(source));
  });

  it("writes brackets someone typed as text, also when that name is defined", () => {
    const source = "Hello.\n\n[docs]: https://a.dev\n";
    const saved = typeAfter(source, "Hello", " [docs]");
    expect(saved).toMatch(/^Hello (?:\\\[docs\\?\]|\[docs\\\])\.\n\n\[docs\]: https:\/\/a\.dev\n$/);
    expect(pieces(saved)).toEqual(pieces(source));
  });

  it("reads definitions in quotes and list items", () => {
    const source = "See [a] and [b].\n\n> [a]: https://a.dev\n\n- [b]: https://b.dev\n";
    expect(pieces(source)).toHaveLength(4);
    expect(typeAfter(source, " and ", "also ")).toBe(source.replace(" and ", " and also "));
    expect(edit(source, (tr) => tr.insert(at(source, "[a]: https://a.dev"), codec.schema.nodes.paragraph!.create(null, text("New"))))).toBe(
      source.replace("> [a]:", "> New\n>\n> [a]:"),
    );
  });

  it("keeps a line that looks like a definition inside a paragraph as text", () => {
    const source = "Some text\n[a]: ./a.md\n";
    expect(pieces(source)).toEqual([]);
    expect(typeAfter(source, "Some", " more")).toBe("Some more text\n[a]: ./a.md\n");
  });

  it("keeps references in the file when their definition is deleted, and an undo restores it", () => {
    const source = "See [the *docs*][docs].\n\nMore.\n\n[docs]: https://a.dev\n[b]: https://b.dev\n";
    const opened = openText(source);
    const tr = new Transform(opened.doc);
    const pos = at(source, "[docs]: https://a.dev");
    tr.delete(pos, pos + 1);
    const saved = saveWithProof(tr.doc, opened.baseline, codec);
    expect(saved.proof).not.toBeNull();
    expect(saved.text).toBe("See [the *docs*][docs].\n\nMore.\n\n[b]: https://b.dev\n");
    // The editor's document still has the reference; so does the baseline of the saved text.
    const rebased = openDocument(saved.text, codec, { previous: opened.baseline, parsed: saved.proof, doc: tr.doc });
    if (!rebased.ok) throw new Error(rebased.reason);
    expect(rebased.doc.toJSON()).toEqual(tr.doc.toJSON());
    const undone = saveWithProof(opened.doc, rebased.baseline, codec).text;
    expect(undone).toContain("[docs]: https://a.dev\n");
    expect(undone.startsWith("See [the *docs*][docs].\n\nMore.\n\n")).toBe(true);
    // Opened afresh, it's text.
    expect(pieces(saved.text)).toEqual(["definition [b]: https://b.dev"]);
  });

  it("doesn't reuse a block's parse when the definitions around it changed", () => {
    const before = openText("See [a].\n");
    const after = openDocument("See [a].\n\n[a]: https://a.dev\n", codec, { previous: before.baseline });
    if (!after.ok) throw new Error(after.reason);
    expect(after.doc.toJSON()).toEqual(openText("See [a].\n\n[a]: https://a.dev\n").doc.toJSON());
  });
});
