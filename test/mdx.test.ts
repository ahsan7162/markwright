// MDX files: code in them is kept as it is, and nothing that is typed can start any.
import { describe, expect, it } from "vitest";
import { readTag } from "../editor/mdx";
import { openDocument, openFile, saveWithProof, sharedCodec } from "../fidelity/document";
import { mdxProblem } from "../fidelity/mdx-check";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";

const codec = sharedCodec(true);
function open(text: string) {
  const opened = openDocument(text, codec);
  if (!opened.ok) throw new Error(opened.reason);
  expect(saveWithProof(opened.doc, opened.baseline, codec)).toEqual({ text, proof: null, proven: true });
  return opened;
}
const outline = (node: PMNode): unknown => (node.isTextblock ? node.children.map((child) => (child.isText ? child.text : `«${child.attrs.raw}»`)).join("") : node.attrs.kind ? `${node.attrs.kind}: ${node.attrs.raw}` : node.children.map(outline));

describe("an MDX file", () => {
  it.each<[string, unknown[]]>([
    ["import A from 'a'\nexport const b = {\n\n  c: \"it's\" }\n\nText\n", ["code: import A from 'a'\nexport const b = {\n\n  c: \"it's\" }", "Text"]],
    ["<Note>\nText\n</Note>\n", ["tag: <Note>", "Text", "tag: </Note>"]],
    ["- a\n- b\n</X>\n> q\n</Y>\n| a |\n|---|\n</ Z>\n", [[["a"], ["b"]], "tag: </X>", ["q"], "tag: </Y>", [[["a"]]], "tag: </ Z>"]],
    ["1. a\n   <B>\n   in\n   </B>\n", [[["a", "tag: <B>", "in", "tag: </B>"]]]],
    ["<A>\n  <B x='1' />\n\n  <B />\n</A>\n{/* a\n\n * b */}\nc\n", ["tag: <A>\n  <B x='1' />\n\n  <B />\n</A>", "code: {/* a\n\n * b */}", "c"]],
    ["# T {#id}\n\nA {b * c} <D e={1 > 2}/> <i>f</i>\n", ["T «{#id}»", "A «{b * c}» «<D e={1 > 2}/>» «<i>»f«</i>»"]],
    ["<T>\n    A\n    b\n\n    - c\n\n        <U/>\n</T>\n", ["tag: <T>", "A\nb", [["c", "tag: <U/>"]], "tag: </T>"]],
    ["a <b\n\n{c\n\na < b\n", ["a <b", "{c", "a < b"]],
  ])("%j", (text, blocks) => {
    expect(outline(open(text).doc)).toEqual(blocks);
  });

  it.each([
    ["Text\n", "Use {name} or a <b> or a < b or a<3", "TextUse \\{name} or a \\<b> or a < b or a\\<3\n"],
    ["- one {x}\n- two\n", " {y}", "- one {x}\n- two \\{y}\n"],
  ])("%j with %j is %j", (text, more, after) => {
    const { doc, baseline } = open(text);
    let end = 0;
    doc.descendants((node, at) => void (node.isTextblock && (end = at + node.nodeSize - 1)));
    const next = doc.replace(end, end, new Slice(Fragment.from(doc.type.schema.text(more)), 0, 0));
    const saved = saveWithProof(next, baseline, codec);
    expect(saved).toMatchObject({ text: after, proven: true });
    expect(mdxProblem(saved.text)).toBeNull();
  });

  it("gets line breaks in a table that MDX can read, and no <address>", () => {
    const { schema } = codec;
    const cell = (text: string) => schema.nodes.tableHeader!.create(null, schema.nodes.paragraph!.create(null, [schema.text(text), schema.nodes.hardBreak!.create(), schema.text("b")]));
    const table = schema.nodes.table!.create(null, schema.nodes.tableRow!.create(null, [cell("a")]));
    const link = schema.nodes.paragraph!.create(null, schema.text("https://a.dev", [schema.marks.link!.create({ href: "https://a.dev", written: "<" })]));
    const { baseline } = open("Text\n");
    const { text } = saveWithProof(schema.nodes.doc!.create(null, [table, link]), baseline, codec);
    expect(text).toContain("a<br />b");
    expect(text).toMatch(/\nhttps:\/\/a\.dev\n$/);
    expect(mdxProblem(text)).toBeNull();
  });

  it("is one by its name, or by the code in it", () => {
    expect(openFile("Text\n", "/a/b.mdx")).toMatchObject({ ok: true, mdx: true });
    expect(openFile("Text <Note>\n", "/a/b.md")).toMatchObject({ ok: true, mdx: false });
    expect(openFile("import X from 'y'\n\n<X />\n", "/a/b.md")).toMatchObject({ ok: true, mdx: true });
  });
});

it.each([
  ["---\na: 1\n---\n\n<A>\n\ntext\n", "<A> is never closed, line 5"],
  ["<A>\n</B>\n", "</B> closes nothing, line 2"],
  ["a {b\n", "Unexpected end of file in expression, line 1"],
  ["<!-- x -->\n", "Unexpected character `!` (U+0021) before name, line 1"],
  ["<A b={c}>**d**</A> <E/> `<F>`\n\n{g}\n", null],
])("MDX's own reader says about %j: %j", (text, problem) => {
  expect(mdxProblem(text)).toBe(problem);
});

it("reads the settings of a tag", () => {
  const tag = readTag(`<A.B c="d e" f={g({ h: "}" })} {...i} j k:l='m'\n/>`)!;
  expect([tag.name, tag.alone, tag.settings.map(({ name, kind, value }) => [name, kind, value])]).toEqual(["A.B", true, [["c", "text", "d e"], ["f", "code", 'g({ h: "}" })'], ["", "code", "...i"], ["j", null, ""], ["k:l", "text", "m"]]]);
  for (const text of ["<", "< a>", "<3>", "<a", "<a b=>", "</a b>", "<a://b.c>", "<a@b.c>"]) expect(readTag(text)).toBeNull();
});
