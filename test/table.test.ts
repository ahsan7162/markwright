import { describe, expect, it } from "vitest";
import { saveDocument } from "../fidelity/document";
import { after, codec, edit, openText, typeAfter } from "./edit";

describe("editing a table", () => {
  it("keeps two spaces in a row, and no-break spaces", () => {
    expect(typeAfter("| a  b | c |\n| --- | --- |\n| 1\u00a0\u00a02 | 3 |\n", "3", "!")).toBe("| a  b | c   |\n| ---- | --- |\n| 1\u00a0\u00a02 | 3!  |\n");
  });

  it("keeps a table without outer pipes a table, with its alignment", () => {
    expect(typeAfter("a | b | c\n:-- | :-: | --:\n1 | 2 | 3\n", "2", "2")).toBe("| a   | b   | c   |\n| :--- | :---: | ---: |\n| 1   | 22  | 3   |\n");
  });

  it("keeps HTML, links and bold in cells", () => {
    const text = '| a | b |\n| --- | --- |\n| <img src="x.png" width="20"> | [**l**](u) and <b>x</b> |\n';
    const saved = typeAfter(text, " and ", "so ");
    expect(saved).toContain('| <img src="x.png" width="20"> | [**l**](u) and so <b>x</b> |');
  });

  it("escapes a pipe typed in a cell, in code too", () => {
    expect(typeAfter("| a | b |\n| --- | --- |\n| x | `y` |\n", "x", "|")).toContain("| x\\| | `y` |");
    const code = codec.schema.marks.code!.create();
    expect(edit("| a | b |\n| --- | --- |\n| x | `y` |\n", (tr, doc) => tr.insert(after(doc, "y"), codec.schema.text("|z", [code])))).toContain("| x   | `y\\|z` |");
  });

  it("keeps a table in a list item in the item", () => {
    const text = "- one\n\n  | a | b |\n  | --- | --- |\n  | 1 | 2 |\n- two\n";
    const saved = typeAfter(text, "two", "!");
    expect(saved).toContain("  | 1   | 2   |");
    expect(openText(saved).doc.firstChild!.firstChild!.lastChild!.type.name).toBe("table");
  });

  it("leaves an unedited table alone", () => {
    const text = "a|b\n-|-\n1  1|2\n\nText\n";
    const opened = openText(text);
    expect(saveDocument(opened.doc, opened.baseline, codec)).toBe(text);
    expect(typeAfter(text, "Text", "!")).toBe(text.replace("Text", "Text!"));
  });
});
