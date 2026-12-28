import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { CATALOG, filterCatalog } from "../editor/catalog";
import { createExtensions } from "../editor/extensions";
import { contentNodes, createCodec, openDocument, saveDocument } from "../fidelity/document";

const START = "# Title\n\nIntro paragraph.\n";
let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

function insertAtEnd(item: (typeof CATALOG)[number]) {
  editor = new Editor({ element: document.createElement("div"), extensions: createExtensions(), content: START, contentType: "markdown" });
  const codec = createCodec(editor);
  const opened = openDocument(START, codec);
  if (!opened.ok) throw new Error("start gated");
  const end = editor.state.doc.content.size;
  editor.chain().insertContentAt(end, { type: "paragraph" }).setTextSelection(end + 1).run();
  item.run(editor, item.needs === "url" ? "./images/picture.png" : undefined);
  return { codec, text: saveDocument(editor.state.doc, opened.baseline, codec) };
}

describe.each(CATALOG.map((item) => [item.id, item] as const))("catalog block %s", (_id, item) => {
  it("saves, keeps the original blocks, and reopens in rich mode", () => {
    const { codec, text } = insertAtEnd(item);
    expect(text.startsWith("# Title\n\nIntro paragraph.\n")).toBe(true);
    expect(text).not.toContain("&nbsp;");
    const reopened = openDocument(text, codec);
    expect(reopened.ok, `${item.id} produced a file the gate refuses:\n${text}`).toBe(true);
    if (!reopened.ok) return;
    // The reopened document matches what the user saw, and saving it again changes nothing.
    const doc = codec.parse(reopened.body);
    expect(saveDocument(doc, reopened.baseline, codec)).toBe(text);
    expect(contentNodes(doc).length).toBeGreaterThanOrEqual(contentNodes(editor!.state.doc).length - 1);
  });
});

describe("specific blocks", () => {
  it("writes GitHub callouts without escaping the marker", () => {
    const { text } = insertAtEnd(CATALOG.find((item) => item.id === "callout-warning")!);
    expect(text).toContain("> [!WARNING]\n> Write here");
  });

  it("writes Mermaid templates as mermaid fences", () => {
    const { text } = insertAtEnd(CATALOG.find((item) => item.id === "mermaid-flowchart")!);
    expect(text).toMatch(/```mermaid\nflowchart TD\n/);
  });

  it("writes a 3×3 GFM table with a header row", () => {
    const { text } = insertAtEnd(CATALOG.find((item) => item.id === "table")!);
    expect(text).toMatch(/\|[^\n]*\|\n\| *-+ *\|/);
  });

  it("writes task lists as - [ ]", () => {
    editor = new Editor({ element: document.createElement("div"), extensions: createExtensions(), content: "", contentType: "markdown" });
    CATALOG.find((item) => item.id === "checklist")!.run(editor);
    editor.commands.insertContent("buy milk");
    const codec = createCodec(editor);
    const opened = openDocument("", codec);
    if (!opened.ok) throw new Error("gated");
    expect(saveDocument(editor.state.doc, opened.baseline, codec)).toMatch(/^- \[ \] buy milk\n$/);
  });
});

describe("filterCatalog", () => {
  it("matches labels and aliases", () => {
    expect(filterCatalog("todo").map((item) => item.id)).toContain("checklist");
    expect(filterCatalog("diagram").some((item) => item.id.startsWith("mermaid-"))).toBe(true);
    expect(filterCatalog("warn").map((item) => item.id)).toContain("callout-warning");
    expect(filterCatalog("zzz")).toEqual([]);
    expect(filterCatalog("")).toHaveLength(CATALOG.length);
  });

  const first = (query: string, recent?: string[]) => filterCatalog(query, recent)[0]?.id;

  it("puts the best fit first", () => {
    expect(first("graph")).toBe("mermaid-flowchart"); // not the paragraph
    expect(first("h")).toBe("h1");
    expect(first("PR")).toBe("template-pr-description");
    // Each group once.
    for (const query of ["", "h", "c", "list", "note", "graph", "tbl"]) {
      const groups = filterCatalog(query, ["table", "h2", "numbered"]).map(({ group }) => group);
      expect(groups.filter((group, i) => group !== groups[i - 1])).toEqual([...new Set(groups)]);
    }
  });

  it.each([
    ["table", "tbl tabel tbale tavle tabble tables"],
    ["h1", "hdng haeding headng"],
    ["quote", "qoute qte"],
    ["checklist", "chklst chekclist"],
    ["code", "cdoe"],
    ["bullet", "lsit"],
    ["image", "imge iamge images"],
    ["mermaid-flowchart", "flwchart mermiad"],
    ["callout-warning", "warnign"],
    ["template-readme", "templt"],
  ])("finds %s with a slip of the fingers", (id, typed) => {
    for (const query of typed.split(" ")) expect([query, first(query)]).toEqual([query, id]);
  });

  it("leaves other words alone", () => {
    const words = "tmp usr etc var src test home api docs dev bin opt lib app data help plan clear review commit compact init config start build deploy login users model memory resume";
    expect(words.split(" ").filter((word) => filterCatalog(word).length)).toEqual([]);
    expect(filterCatalog("tb")).toEqual([]);
    expect(new Set(filterCatalog("cal").map(({ group }) => group))).toEqual(new Set(["Callouts"])); // no slip of "class" beside them
  });

  it("puts what was used last first, where it fits as well as the others", () => {
    const all = filterCatalog("", ["table", "gone", "h2"]);
    expect(all.slice(0, 3).map(({ id, group }) => [id, group])).toEqual([["table", "Recently used"], ["h2", "Recently used"], ["text", "Text"]]);
    expect(all).toHaveLength(CATALOG.length + 2); // and still in their own places
    expect(first("h", ["checklist", "h3"])).toBe("h3"); // the checklist only has an h inside
    expect(filterCatalog("h", ["h3"]).filter(({ id }) => id === "h3")).toHaveLength(1);
    expect(first("note", ["template-meeting-notes"])).toBe("callout-note");
    expect(first("hdng", ["h2"])).toBe("h2");
    expect(first("tbl", ["h2"])).toBe("table");
  });
});
