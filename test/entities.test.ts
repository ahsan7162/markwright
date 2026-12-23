import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { createExtensions } from "../editor/extensions";
import { after, codec, edit, openText, typeAfter, typeAtEnd } from "./edit";

describe("entities", () => {
  it.each([
    ["a paragraph", "**Docs**&nbsp;&middot;&nbsp;X &mdash; 1 &lt; 2 &amp; &quot;q&quot; &#39;n&#x27; &copy;\n"],
    ["a heading", "## Health &mdash; X\n"],
    ["a list", "- `a` &ndash; X;\n- b &rarr;\n"],
    ["a link", "[&larr; X z](https://x.dev/?a=1&copy=2)\n"],
    ["a quote", "> X &hellip;\n"],
  ])("stay as written in %s", (_, text) => {
    expect(edit(text, (tr, doc) => tr.replaceWith(after(doc, "X") - 1, after(doc, "X"), codec.schema.text("XY", doc.resolve(after(doc, "X")).marks())))).toBe(text.replace("X", "XY"));
  });

  it("don't get mixed up with the same text typed in", () => {
    const out = typeAfter("X &nbsp; a\n", "X", " &nbsp; &#39; & <b> a<b");
    expect(out).toBe("X \\&nbsp; \\&#39; & \\<b> a<b &nbsp; a\n");
    expect(openText(out).doc.textContent).toBe("X &nbsp; &#39; & <b> a<b  a");
  });

  it("in code are text", () => {
    expect(openText("`&nbsp;` X\n").doc.toString()).toBe('doc(paragraph(code("&nbsp;"), " X"))');
    expect(typeAfter("`&nbsp;` X\n", "X", "Y")).toBe("`&nbsp;` XY\n");
  });

  it("keep a paragraph that is only &nbsp;, next to an edited one", () => {
    expect(typeAtEnd("One\n\n&nbsp;\n\nTwo\n", " edited")).toBe("One edited\n\n&nbsp;\n\nTwo\n");
  });

  it("still stand for an empty paragraph inside a list", () => {
    expect(openText("- a\n  - &nbsp;\n").doc.toString()).toBe('doc(bulletList(listItem(paragraph("a"), bulletList(listItem(paragraph)))))');
  });

  it("show as their character", () => {
    const place = document.createElement("div");
    const editor = new Editor({ element: place, extensions: createExtensions(), content: "a&mdash;b &unknown; &#169;\n", contentType: "markdown" });
    expect(place.querySelector("p")!.textContent).toBe("a—b &unknown; ©");
    expect(place.querySelector("span")!.title).toBe("&mdash;");
    const copy = new Editor({ element: null, extensions: createExtensions(), content: editor.getHTML() });
    expect(copy.getMarkdown()).toBe("a&mdash;b &unknown; &#169;");
    copy.destroy();
    editor.destroy();
  });
});

it("writes & and < as they are in an edited block", () => {
  const text = "Q&A: 1 < 2 > 0 && AT&T; X\n";
  expect(typeAfter(text, "X", "Y")).toBe(text.replace("X", "XY"));
});
