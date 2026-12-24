import { describe, expect, it } from "vitest";
import { after, codec, edit, openText, typeAfter } from "./edit";

const text = (value: string) => codec.schema.text(value);
const pieces = (source: string) => {
  const found: string[] = [];
  openText(source).doc.descendants((node) => {
    if (node.attrs.raw) found.push(`${node.attrs.kind} ${node.attrs.raw}`);
  });
  return found;
};
const paragraph = (source: string) => openText(source).doc.firstChild!;

describe("math blocks", () => {
  it.each(["$$\nx^2 \\\\\n- *b*\n$$", "$$\n\n# a\n\n$$", "$$ a_1\n+ b $$", "$$\nx $$", "  $$\n  x\n  $$"])("keeps %j as written", (math) => {
    expect(pieces(`Text.\n\n${math}\n\nEnd.\n`)).toEqual([`math ${math}`]);
    expect(typeAfter(`Text.\n\n${math}\n\nEnd.\n`, "End", "!")).toBe(`Text.\n\n${math}\n\nEnd!.\n`);
  });

  it("reads one right below a paragraph, in a quote and in a list", () => {
    expect(pieces("So:\n$$\n- a\n\n- b\n$$\n")).toEqual(["math $$\n- a\n\n- b\n$$"]);
    expect(pieces("> $$\n> a\n> $$\n")).toEqual(["math $$\na\n$$"]);
    expect(pieces("- a\n  $$\n  b\n  $$\n")).toEqual(["math $$\nb\n$$"]);
    expect(typeAfter("- a\n  $$\n  b\n\n  c\n  $$\n", "a", "!")).toBe("- a!\n  $$\n  b\n\n  c\n  $$\n");
  });

  it.each(["$$\nnever closed\n", "$$typeof is\na name\n", "$$ a\n\nb $$\n", "$$\na \\$$\n"])("leaves %j as text", (source) => {
    expect(pieces(source).filter((piece) => piece.startsWith("math"))).toEqual([]);
  });

  it("doesn't make one from $$ someone types", () => {
    const lineBreak = () => codec.schema.nodes.hardBreak!.create();
    const lines = edit("Text.\n", (tr, doc) => tr.insert(after(doc, "Text."), [lineBreak(), text("$$"), lineBreak(), text("a $$")]));
    expect(pieces(lines)).toEqual([]);
    const blocks = ["$$", "a", "$$"].map((line) => codec.schema.nodes.paragraph!.create(null, text(line)));
    expect(edit("Text.\n", (tr, doc) => tr.insert(doc.content.size, blocks))).toBe("Text.\n\n\\$$\n\na\n\n\\$$\n");
  });
});

describe("math in a line", () => {
  it.each(["$x_1^*$", "$\\{a, b\\}$", "$\\alpha$", "$$\\alpha_1 \\\\ b$$", "$a_{[1]}<b$", "$x_1$, and $y_{*}$"])("is text that keeps %s as written", (math) => {
    const source = `It is ${math} here, *or ${math} there*.\n`;
    expect(paragraph(source).textContent).toBe(`It is ${math} here, or ${math} there.`);
    expect(typeAfter(source, " here", " and")).toBe(source.replace(" here", " here and"));
    expect(typeAfter("It is here.\n", "is ", `${math} `)).toBe(`It is ${math} here.\n`);
  });

  it("can be edited", () => {
    expect(typeAfter("It is $x_1$.\n", "x_", "{2}")).toBe("It is $x_{2}1$.\n");
    expect(typeAfter("$$\\alpha$$\n", "alpha", "_1")).toBe("$$\\alpha_1$$\n");
  });

  it("is only math when it's between the right signs", () => {
    expect(paragraph("It costs $5 or *$6*.\n").textContent).toBe("It costs $5 or $6.");
    expect(paragraph("US$5 *a_b* 6$ and $ *a_b* $.\n").textContent).toBe("US$5 a_b 6$ and $ a_b $.");
    expect(paragraph("`$x_1` is *a*$.\n").textContent).toBe("$x_1 is a$.");
  });

  it("keeps the backslash that makes a $ no math", () => {
    expect(typeAfter("From \\$5 to \\$6_000.\n", "From", " about")).toBe("From about \\$5 to \\$6_000.\n");
  });

  it("works in a table cell", () => {
    const source = "| a | b |\n| - | - |\n| $\\|x_1\\|$ | c |\n";
    expect(typeAfter(source, "c", "d")).toMatch(/\| \$\\\|x_1\\\|\$ +\| cd +\|/);
  });
});

describe("a backslash in text", () => {
  it("isn't doubled when it means itself", () => {
    expect(typeAfter("In C:\\Users\\me and \\d+ here.\n", "here", "!")).toBe("In C:\\Users\\me and \\d+ here!.\n");
    expect(typeAfter("Type here.\n", "Type", " \\* or \\")).toBe("Type \\\\* or \\ here.\n");
  });
});
