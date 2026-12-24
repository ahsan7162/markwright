import { readFileSync } from "node:fs";
import { Editor } from "@tiptap/core";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { afterEach, describe, expect, it } from "vitest";
import { createExtensions } from "../editor/extensions";
import { createCodec, openDocument, saveDocument } from "../fidelity/document";

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

function mount(text: string, options: Parameters<typeof createExtensions>[0] = {}) {
  editor = new Editor({ element: document.createElement("div"), extensions: createExtensions(options), content: "" });
  const codec = createCodec(editor);
  const opened = openDocument(text, codec);
  if (!opened.ok) throw new Error(opened.reason);
  editor.commands.setContent(opened.doc.toJSON());
  return { editor, codec, opened };
}

/** Type into the page the way a browser does: change the DOM text, then let ProseMirror read it back. */
function typeInto(e: Editor, after: string, typed: string) {
  document.body.append(e.view.dom.parentElement!);
  const walker = document.createTreeWalker(e.view.dom, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (!text.data.includes(after)) continue;
    text.data = text.data.replace(after, after + typed);
    (e.view as unknown as { domObserver: { flush(): void } }).domObserver.flush();
    return;
  }
  throw new Error(`no text node holds ${after}`);
}

describe("images", () => {
  it("copy/paste keeps the path written in the file, not the display URL", () => {
    const { editor: e } = mount("![Diagram](docs/canvas.png)\n", { resolveImageSrc: (src) => `http://127.0.0.1/preview/abc/${src}` });
    const html = e.getHTML();
    expect(html).toContain('src="http://127.0.0.1/preview/abc/docs/canvas.png"');
    expect(html).toContain('data-bbmd-src="docs/canvas.png"');
    e.commands.setContent(html); // what a paste of copied HTML does
    let src: unknown = null;
    e.state.doc.descendants((node) => {
      if (node.type.name === "image") src = node.attrs.src;
    });
    expect(src).toBe("docs/canvas.png");
  });
});

describe("pieces kept as written", () => {
  it("are the same after copy and paste", () => {
    const text = [
      "Press <kbd>K</kbd>, see [the docs][docs] &amp; **[docs]**.",
      '<p align="center">\n  <b>x</b>\n</p>',
      '_pronounced "**scr**een **c**o**py**"_',
      "[docs]: https://a.dev\n  'Title'",
    ].join("\n\n");
    const { editor: e, codec, opened } = mount(`${text}\n`);
    e.commands.setContent(e.getHTML());
    expect(e.state.doc.toJSON()).toEqual(opened.doc.toJSON());
    expect(saveDocument(e.state.doc, { ...opened.baseline, segments: [], canonical: "" }, codec)).toBe(`${text}\n`);
  });
});

describe("links", () => {
  it("keeps every link scheme through an edit, and never renders javascript: live", () => {
    const text = readFileSync(`${process.cwd()}/test/corpus/synth-links.md`, "utf8");
    const { editor: e, codec, opened } = mount(text);
    expect(e.view.dom.innerHTML).not.toContain("javascript:");
    const list: PMNode[] = [];
    e.state.doc.forEach((child) => list.push(child));
    const paragraph = list[1]!;
    list[1] = paragraph.type.create(null, paragraph.content.append(Fragment.from(codec.schema.text(" More."))));
    const out = saveDocument(e.state.doc.type.create(null, list), opened.baseline, codec);
    for (const href of ["tel:123", "vscode://file/x", "ftp://h/f", "javascript:alert(1)", "./other.md#intro", "https://x.dev"]) {
      expect(out).toContain(`(${href})`);
    }
    expect(out).toContain("More.");
    expect(out.endsWith("Second paragraph.\n")).toBe(true);
  });
});

describe("inline code inside a link or bold text", () => {
  it.each([
    ["a link", "See [`fs.read`](https://x.dev) for more.\n"],
    ["bold", "See **`fs.read`** for more.\n"],
    ["italics and a link", "See *[`fs.read`](https://x.dev) now* for more.\n"],
    ["a linked badge", "See [![a](b.png)](https://x.dev) for more.\n"],
  ])("typing in its line keeps %s", (_, text) => {
    const { editor: e, codec, opened } = mount(text);
    typeInto(e, "for more", " typed");
    expect(saveDocument(e.state.doc, opened.baseline, codec)).toBe(text.replace("for more", "for more typed"));
  });

  it("typing in the code itself keeps its link", () => {
    const { editor: e, codec, opened } = mount("See [`fs.read`](https://x.dev) for more.\n");
    typeInto(e, "fs.read", "File");
    expect(saveDocument(e.state.doc, opened.baseline, codec)).toBe("See [`fs.readFile`](https://x.dev) for more.\n");
  });
});

describe("soft line breaks", () => {
  const types = (e: Editor) => {
    const names: string[] = [];
    e.state.doc.descendants((node) => {
      names.push(node.type.name);
    });
    return names;
  };

  it("typing in a paragraph keeps its soft line break (0.1.0 saved a hard break)", () => {
    const text = "# Title\n\nOne line\nsecond line.\n";
    const { editor: e, codec, opened } = mount(text);
    typeInto(e, "second line", " typed");
    expect(types(e)).not.toContain("hardBreak");
    expect(saveDocument(e.state.doc, opened.baseline, codec)).toBe("# Title\n\nOne line\nsecond line typed.\n");
  });

  it("typing in a callout keeps the line break after its marker", () => {
    const text = "> [!NOTE]\n> Callouts are here.\n\nEnd.\n";
    const { editor: e, codec, opened } = mount(text);
    typeInto(e, "Callouts are here", " now");
    expect(types(e)).not.toContain("hardBreak");
    expect(saveDocument(e.state.doc, opened.baseline, codec)).toBe("> [!NOTE]\n> Callouts are here now.\n\nEnd.\n");
  });

  it("a real hard break stays a hard break when its paragraph is typed in", () => {
    const text = "One line  \nsecond line\nthird line.\n";
    const { editor: e, codec, opened } = mount(text);
    typeInto(e, "third line", " typed");
    expect(types(e).filter((name) => name === "hardBreak")).toHaveLength(1);
    expect(saveDocument(e.state.doc, opened.baseline, codec)).toBe("One line  \nsecond line\nthird line typed.\n");
  });
});
