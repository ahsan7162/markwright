// What the tools of the Word editor do to a document, and what then stands in the file.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { CellSelection, deleteColumn, deleteRow, mergeCells, splitCell } from "@tiptap/pm/tables";
import { undo } from "@tiptap/pm/history";
import * as does from "../files/document/commands";
import { toggleRun } from "../files/document/keys";
import { openEditor, type Opened } from "../files/document/open";
import { asCopy, fromHtml, textOf, toHtml } from "../files/document/paste";
import { sheetOf } from "../files/document/sheet";
import { findPlace, placeOf, structureOf } from "../files/document/structure";
import { toText } from "../files/document/text";
import { WordFile } from "../files/document/word-file";
import { writeDocument } from "../files/document/write";
import { OfficePackage, toBase64 } from "../files/office/package";

const RICH = toBase64(readFileSync("test/office/word-rich.docx"));
const SIMPLE = toBase64(readFileSync("test/office/python-docx.docx"));
/** `DOCX_OUT=folder` keeps what is made here, to open it with other programs. */
const OUT = process.env.DOCX_OUT;

// jsdom has none.
Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL() {} });
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
Element.prototype.scrollIntoView = () => {};
Object.assign(globalThis, { ClipboardEvent: Event });
let doc: Opened;
let base = RICH;
const open = (base64 = RICH) => {
  base = base64;
  document.body.innerHTML = "<div></div>";
  doc = openEditor(new WordFile(base64), document.body.firstElementChild as HTMLElement, { ask() {}, problem() {} });
  return doc;
};
afterEach(() => doc.editor.destroy());
function save(name: string): string {
  const text = writeDocument(doc.file, doc.view.state.doc, doc.first, new WeakMap());
  if (OUT) {
    mkdirSync(OUT, { recursive: true });
    writeFileSync(`${OUT}/${name}.docx`, Buffer.from(text, "base64"));
  }
  // What it says is also what it is when it is read again.
  const again = new WordFile(text);
  expect(again.main.root.localName).toBe("document");
  return text;
}
const xml = (text: string, path = "word/document.xml") => new OfficePackage(text).text(path);
const changed = (text: string) => {
  const [a, b] = [new OfficePackage(base), new OfficePackage(text)];
  return [...new Set([...a.paths(), ...b.paths()])].filter((path) => !a.has(path) || !b.has(path) || a.text(path) !== b.text(path)).sort();
};
/** The XML of the paragraph with this text. */
const paragraph = (text: string, words: string) => [...xml(text).matchAll(/<w:p[ >](?:(?!<w:p[ >])[\s\S])*?<\/w:p>/g)].map(([one]) => one).find((one) => one.replace(/<[^>]+>/g, "").includes(words)) ?? "";

/** Selects the text, wherever it stands. */
function select(words: string, to = words) {
  const find = (what: string, end: boolean) => {
    let at = -1;
    doc.view.state.doc.descendants((node, pos) => {
      if (at >= 0 || !node.isTextblock) return at < 0;
      const text = node.textBetween(0, node.content.size, "", "\ufffc");
      const index = text.indexOf(what);
      if (index >= 0) at = pos + 1 + index + (end ? what.length : 0);
      return false;
    });
    if (at < 0) throw new Error(`no ${what}`);
    return at;
  };
  const { state } = doc.view;
  doc.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, find(words, false), find(to, true))));
}
const caretAfter = (words: string) => {
  select(words);
  doc.view.dispatch(doc.view.state.tr.setSelection(TextSelection.create(doc.view.state.doc, doc.view.state.selection.to)));
};
const type = (text: string) => doc.view.dispatch(doc.view.state.tr.insertText(text));
const run = (command: typeof deleteRow) => command(doc.view.state, doc.view.dispatch);
const cells = (from: string, to: string) => {
  const cell = (words: string) => {
    select(words);
    const { $from } = doc.view.state.selection;
    for (let depth = $from.depth; depth > 0; depth -= 1) if ($from.node(depth).type.name === "tableCell") return $from.before(depth);
    throw new Error("no cell");
  };
  const [a, b] = [cell(from), cell(to)];
  doc.view.dispatch(doc.view.state.tr.setSelection(CellSelection.create(doc.view.state.doc, a, b)));
};

describe("text", () => {
  it("is formatted, and only its paragraph is written anew", () => {
    open();
    select("Plain");
    toggleRun(doc, "b");
    does.setRun(doc, { size: 20, font: "Arial", color: "#ff0000", hl: "#ffff00" });
    const text = save("format");
    expect(changed(text)).toEqual(["word/document.xml"]);
    const own = paragraph(text, "Plain, bold");
    expect(own).toMatch(/<w:rPr><w:rFonts[^>]*w:ascii="Arial"[^>]*\/><w:b\/>.*?<w:color w:val="FF0000"\/>.*?<w:sz w:val="40"\/>.*?<w:highlight w:val="yellow"\/><\/w:rPr><w:t[^>]*>Plain<\/w:t>/);
    expect(own).toContain('w:themeColor="accent1"');
    expect(own).toContain("<w:hyperlink");
  });
  it("is off by leaving it out, unless its style has it on", () => {
    open();
    select("bold");
    toggleRun(doc, "b");
    select("Lists");
    toggleRun(doc, "b");
    const text = save("bold-off");
    expect(paragraph(text, "Plain, bold")).not.toContain("<w:b");
    expect(paragraph(text, "Lists")).toMatch(/<w:b w:val="(?:0|false)"\/>/);
  });
  it("changes its case, and is clean again", () => {
    open();
    select("Plain, bold");
    does.changeCase(doc, "upper");
    does.clearFormatting(doc);
    const own = paragraph(save("case"), "PLAIN, BOLD");
    expect(own).not.toContain("<w:b/>");
  });
  it("moves up and down, and all else stays as it was in the file", () => {
    open();
    const order = () => doc.view.state.doc.content.content.map((node) => node.textContent);
    const before = order();
    caretAfter("Plain");
    const at = before.findIndex((text) => text.startsWith("Plain"));
    does.moveBlocks(doc, 1);
    does.moveBlocks(doc, 1);
    const moved = [...before];
    moved.splice(at + 2, 0, ...moved.splice(at, 1));
    expect(order()).toEqual(moved);
    expect(doc.view.state.selection.$from.parent.textContent).toBe(before[at]);
    const text = save("moved");
    expect(changed(text)).toEqual(["word/document.xml"]);
    does.moveBlocks(doc, -1);
    does.moveBlocks(doc, -1);
    expect(writeDocument(doc.file, doc.view.state.doc, doc.first, new WeakMap())).toBe(RICH);
  });
  it("takes the look of other text, and changes the case of the word at the caret", () => {
    open();
    select("bold");
    const look = does.copyLook(doc);
    select("Plain");
    does.brush(doc, look);
    caretAfter("Pla");
    const at = doc.view.state.selection.from;
    does.cycleCase(doc);
    does.cycleCase(doc);
    expect(doc.view.state.selection.from).toBe(at);
    expect(paragraph(save("look"), "PLAIN, bold")).toMatch(/<w:b\/>(?:(?!<w:t).)*<w:t[^>]*>PLAIN</);
  });
  it("goes in where the caret is, over what is selected, and undo gives the file back", () => {
    open();
    select("a link", "a li");
    type("the wi");
    expect(paragraph(save("in-link"), "the wink")).toMatch(/<w:hyperlink [^>]*>.*the wi.*nk.*<\/w:hyperlink>/);
    undo(doc.view.state, doc.view.dispatch);
    expect(writeDocument(doc.file, doc.view.state.doc, doc.first, new WeakMap())).toBe(RICH);
  });
});

describe("paragraphs", () => {
  it("are split and joined, with the formatting of the first", () => {
    open();
    caretAfter("Justified words,");
    does.enter(doc);
    let text = save("split");
    for (const words of ["Justified words,", " two lines"]) expect(paragraph(text, words)).toMatch(/<w:keepNext\/>.*<w:jc w:val="both"\/>/);
    does.backspace(doc);
    const before = doc.view.state.doc.textContent;
    expect(before).toContain("Justified words, two lines");
    text = save("joined");
    expect(xml(text)).toContain("Someone said ");
  });
  it("after a heading are text again", () => {
    open();
    caretAfter("Second part"); // in the locked contents it isn't found
    does.enter(doc);
    type("Below the heading.");
    const own = paragraph(save("after-heading"), "Below the heading.");
    expect(own).not.toContain("Heading1");
  });
  it("take a style by its name, also one the file has no more than the name of", () => {
    open(SIMPLE);
    does.selectAll(doc);
    for (const name of ["Heading 6", "Quote", "Title"]) {
      const style = doc.file.styles.byName(name)!;
      does.setStyle(doc, style.id);
      expect(xml(save(`style-${name}`))).toContain(`<w:pStyle w:val="${style.id}"/>`);
    }
  });
  it("have an alignment, spaces and indents", () => {
    open();
    select("The end.");
    does.setParagraphs(doc, () => ({ align: "center", line: "1.5", before: 12, after: 6, left: 36, first: -18 }));
    expect(paragraph(save("spacing"), "The end.")).toMatch(/<w:spacing (?=.*w:before="240")(?=.*w:after="120")(?=.*w:line="360").*?\/><w:ind (?=.*w:left="720")(?=.*w:hanging="360").*?\/><w:jc w:val="center"\/>/);
  });
});

describe("lists", () => {
  it("are made, with a definition of their own, and have levels", () => {
    open();
    select("Someone said", "is not clear.");
    does.toggleList(doc, "number");
    does.indent(doc, 1);
    const text = save("list");
    expect(changed(text)).toEqual(["word/document.xml", "word/numbering.xml"]);
    const id = /<w:ilvl w:val="1"\/><w:numId w:val="(\d+)"\/>/.exec(paragraph(text, "Someone said"))![1];
    expect(xml(text, "word/numbering.xml")).toContain(`<w:num w:numId="${id}">`);
    // Its first number shows.
    expect(doc.view.dom.textContent).toContain("Someone said");
    expect(Array.from(doc.view.dom.querySelectorAll("p")).find((one) => one.textContent!.startsWith("Someone"))!.dataset.label).toBe("a.");
    does.toggleList(doc, "number");
    expect(save("list-off")).toBe(RICH);
  });
  it("count as Word does", () => {
    open();
    const labels = () => Array.from(doc.view.dom.querySelectorAll<HTMLElement>("p[data-label]")).map((one) => [one.dataset.label, one.textContent]);
    expect(labels()).toEqual([["1.", "One"], ["a)", "One a"], ["1.i", "One a i"], ["2.", "Two"], ["•", "Dot"], ["•", "Dot again"]]);
    select("Two");
    does.restartList(doc);
    expect(labels()[3]).toEqual(["1.", "Two"]);
    save("restart");
  });
  it("end with an empty item", () => {
    open();
    caretAfter("Two");
    does.enter(doc);
    type("Three");
    does.enter(doc);
    does.enter(doc);
    type("No item");
    const text = save("list-end");
    expect(paragraph(text, "Three")).toContain('<w:numId w:val="90"/>');
    expect(paragraph(text, "No item")).not.toContain('<w:numId w:val="90"/>');
  });
  it("of things to do have boxes Word knows", () => {
    open();
    select("The end.");
    does.toggleChecks(doc);
    expect(paragraph(save("checks"), "The end.")).toContain("w14:checkbox");
  });
});

describe("tables", () => {
  it("are inserted, grow, shrink and go", () => {
    open();
    caretAfter("The end.");
    does.insertTable(doc, 2, 3);
    type("new cell");
    does.grow(doc, "below");
    does.grow(doc, "right");
    does.toggleHead(doc);
    does.setCells(doc, { fill: "#ddeeff", valign: "center" });
    const text = save("table");
    const table = xml(text).split("<w:tbl>").at(-1)!;
    expect(table.match(/<w:tr[ >]/g)).toHaveLength(3);
    expect(table.match(/<w:gridCol /g)).toHaveLength(4);
    expect(table).toContain('w:fill="DDEEFF"');
    expect(table).toContain("<w:tblHeader/>");
    expect(table).toContain('<w:vAlign w:val="center"/>');
  });
  it("with merged cells keep them when rows and columns come and go", () => {
    open();
    select("r1c0");
    does.grow(doc, "below");
    does.grow(doc, "right");
    save("merged-grow");
    select("r2c0");
    run(deleteRow);
    select("r1c1");
    run(deleteColumn);
    const text = save("merged-shrink");
    expect(xml(text)).toContain("tall");
    expect(xml(text)).toContain('<w:vMerge w:val="restart"/>');
  });
  it("merge and split cells", () => {
    open();
    cells("r1c0", "r2c1");
    run(mergeCells);
    let text = save("merge");
    expect(xml(text)).toMatch(/<w:gridSpan w:val="2"\/><w:vMerge w:val="restart"\/>/);
    run(splitCell);
    text = save("split-cell");
    expect(xml(text)).not.toMatch(/<w:gridSpan w:val="2"\/><w:vMerge/);
  });
  it("lose and get their lines", () => {
    open();
    select("full");
    does.setTable(doc, { border: "none", align: "center" });
    expect(xml(save("no-lines"))).toMatch(/<w:jc w:val="center"\/>.*<w:tblBorders><w:top w:val="(?:nil|none)"/);
  });
});

describe("what goes in", () => {
  it("is a link, which is changed and removed", () => {
    open();
    select("The end.");
    does.setLink(doc, "https://example.org/x?a=1&b=2", "The end");
    let text = save("link");
    expect(changed(text)).toEqual(["word/_rels/document.xml.rels", "word/document.xml"]);
    expect(xml(text, "word/_rels/document.xml.rels")).toContain('Target="https://example.org/x?a=1&amp;b=2"');
    caretAfter("The en");
    does.removeLink(doc);
    text = save("no-link");
    expect(changed(text)).toEqual(["word/document.xml"]);
    expect(does.addressOf("javascript:alert(1)")).toBeNull();
    expect(does.addressOf("example.org")).toBe("https://example.org");
    expect(does.addressOf("a@b.co")).toBe("mailto:a@b.co");
  });
  it("is a picture", async () => {
    open();
    caretAfter("The end.");
    const bytes = new OfficePackage(RICH).bytes("word/media/image1.png");
    expect(await does.insertImages(doc, [Object.assign(new File([bytes as BlobPart], "a b.png", { type: "image/png" }), { arrayBuffer: async () => bytes.slice().buffer })])).toBeNull();
    const text = save("picture");
    expect(changed(text)).toEqual(expect.arrayContaining(["word/_rels/document.xml.rels", "word/document.xml"]));
    expect(xml(text).match(/<w:drawing>/g)).toHaveLength(2);
    expect(await does.insertImages(doc, [new File(["<svg/>"], "a.svg", { type: "image/svg+xml" })])).toMatch(/./);
  });
  it("is a break, a line and a sign", () => {
    open();
    caretAfter("The end.");
    does.insertBreak(doc, "pageBreak");
    does.insertText(doc, "Ω");
    does.insertBreak(doc, "br");
    does.insertLine(doc);
    const text = save("breaks");
    expect(paragraph(text, "The end.")).toMatch(/The end\.<\/w:t><w:br w:type="page"\/>.*Ω.*<w:br\/>/);
    expect(xml(text)).toMatch(/<w:pBdr><w:bottom w:val="single"/);
  });
  it("is a footnote, also in a file without any", () => {
    for (const base64 of [RICH, SIMPLE]) {
      open(base64);
      doc.editor.commands.setTextSelection(does.bodyOf(doc.view.state.doc).first + 1);
      does.insertNote(doc, "Said <so>.");
      const text = save(`note-${base64 === RICH}`);
      const notes = new OfficePackage(text).paths().find((path) => /footnotes\d*\.xml$/.test(path))!;
      expect(xml(text, notes)).toContain("Said &lt;so&gt;.");
      if (base64 === RICH) expect(xml(text, notes)).toContain("The first note.");
      expect(does.notesOf(doc.view.state)[0]).toMatchObject({ number: "1", text: "Said <so>." });
      does.setNote(doc, does.notesOf(doc.view.state)[0]!.pos, "Other");
      expect(xml(save("note-set"), notes)).toContain("Other");
    }
  });
  it("is a header or a footer, also in a file without any", () => {
    open(SIMPLE);
    does.toggleEdge(doc, "header");
    type("On each page");
    const text = save("header");
    const added = new OfficePackage(text).paths().find((path) => /header\d*\.xml$/.test(path))!;
    expect(xml(text, added)).toContain("On each page");
    expect(xml(text)).toContain("<w:headerReference");
  });
});

describe("comments and changes", () => {
  it("are added and deleted", () => {
    open();
    select("The end.");
    does.addComment(doc, "Is it?");
    expect(structureOf(doc.view.state).comments).toHaveLength(2);
    let text = save("comment");
    expect(xml(text, "word/comments.xml")).toContain("Is it?");
    expect(xml(text, "word/comments.xml")).toContain("Please explain.");
    expect(paragraph(text, "The end.")).toMatch(/<w:commentRangeStart w:id="(\d+)"\/>.*<w:commentRangeEnd w:id="\1"\/>.*<w:commentReference w:id="\1"\/>/);
    does.deleteComment(doc, structureOf(doc.view.state).comments.find(({ text: words }) => words === null)!.id);
    text = save("comment-gone");
    expect(xml(text, "word/comments.xml")).not.toContain("Please explain.");
    expect(xml(text).match(/<w:commentReference /g)).toHaveLength(1);
  });
  it("are accepted or rejected", () => {
    open();
    expect(does.changesIn(doc.view.state.doc).map(({ kind, text }) => [kind, text])).toEqual([["del", "will"], ["ins", "shall"], ["format", "it"], ["ins", "A whole new paragraph."]]);
    does.settleChanges(doc, true);
    let text = save("accepted");
    expect(xml(text)).not.toMatch(/<w:(?:ins|del|rPrChange) /);
    expect(toText(text)).toContain("We shall do it.\nA whole new paragraph.\nWritten");
    doc.editor.destroy();
    open();
    does.settleChanges(doc, false);
    text = save("rejected");
    expect(xml(text)).not.toMatch(/<w:(?:ins|del|rPrChange) /);
    expect(toText(text)).toContain("We will do it.\nWritten");
    doc.editor.destroy();
    open();
    does.settleChanges(doc, true, does.changesIn(doc.view.state.doc)[0]);
    expect(xml(save("one-accepted"))).toMatch(/<w:ins .*shall/);
  });
});

describe("the clipboard", () => {
  const paste = (html: string) => {
    const page = new DOMParser().parseFromString(html, "text/html");
    return fromHtml(page.body, doc.file, doc.view.state.schema);
  };
  it("reads a web page, and leaves its looks and its scripts out", () => {
    open();
    const blocks = paste('<h2 style="color:red">Title</h2><p>One <b>two</b> <a href="javascript:x">bad</a> <a href="https://a.b/c">good</a></p><ul><li>a<ol><li>b</li></ol></li><li>c</li></ul><script>evil()</script><img src="https://x.y/z.png"><table><tr><th>H</th><td>1</td></tr></table>');
    expect(blocks.map((one) => [one.type.name, one.textContent])).toEqual([["paragraph", "Title"], ["paragraph", "One two bad good"], ["paragraph", "a"], ["paragraph", "b"], ["paragraph", "c"], ["table", "H1"]]);
    expect(blocks[0]!.attrs.style).toBe(doc.file.styles.byName("Heading 2")!.id);
    expect(blocks[0]!.firstChild!.marks).toEqual([]);
    expect(blocks[1]!.toString()).not.toContain("javascript");
    expect(blocks.slice(2, 5).map((one) => one.attrs.lvl)).toEqual([0, 1, 0]);
    expect(blocks[3]!.attrs.num).not.toBe(blocks[2]!.attrs.num);
  });
  it("reads the lists and the fonts of Word", () => {
    open();
    const blocks = paste('<p class=MsoNormal style="text-align:center"><span style="font-size:14.0pt;font-family:Georgia;color:#C00000">Red</span></p><p class=MsoListParagraph style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">1.<span>  </span></span>One</p><p class=MsoListParagraph style="mso-list:l0 level2 lfo1"><span style="mso-list:Ignore">a.</span>Two</p>');
    expect(blocks.map((one) => one.textContent)).toEqual(["Red", "One", "Two"]);
    expect(blocks[0]!.attrs.align).toBe("center");
    expect(blocks[0]!.firstChild!.marks[0]!.attrs).toMatchObject({ size: 14, font: "Georgia", color: "#c00000" });
    expect(blocks.slice(1).map((one) => [one.attrs.lvl, doc.file.numbering.kind(one.attrs.num, one.attrs.lvl)])).toEqual([[0, "number"], [1, "number"]]);
  });
  it("puts blocks in as blocks, and a line into a line", () => {
    open();
    caretAfter("The end.");
    doc.view.pasteHTML("<h2>of a title</h2>");
    does.enter(doc);
    doc.view.pasteHTML("<h2>A title</h2><p>Text</p><table><tr><td>cell</td></tr></table>");
    type("Below");
    const text = save("paste");
    expect(paragraph(text, "The end.")).toContain("of a title");
    expect(paragraph(text, "The end.")).not.toContain("Heading2");
    expect(paragraph(text, "A title")).toContain('<w:pStyle w:val="Heading2"/>');
    expect(xml(text)).toMatch(/cell<\/w:t><\/w:r><\/w:p><\/w:tc><\/w:tr><\/w:tbl><w:p>(?:(?!<w:p>).)*Below/);
  });
  it("takes the comment along when text is dragged, and leaves it when it is copied", () => {
    open();
    for (const move of [true, false]) {
      select("Someone said", "is not clear.");
      const { view } = doc;
      const slice = view.state.selection.content();
      Object.assign(view, { dragging: { slice, move } });
      let dropped = slice;
      view.someProp("transformPasted", (change) => void (dropped = change(dropped, view, false)));
      Object.assign(view, { dragging: null });
      const { tr } = view.state;
      if (move) tr.deleteSelection();
      view.dispatch(tr.insert(tr.doc.content.size - tr.doc.lastChild!.nodeSize, dropped.content));
      const all = xml(save(`drag-${move}`));
      for (const sign of ["RangeStart", "RangeEnd", "Reference"]) expect(all.match(new RegExp(`<w:comment${sign} `, "g"))).toHaveLength(1);
    }
  });
  it("takes a word of a table in another file as a word, and a picture with it", () => {
    open();
    const copy = () => {
      const { dom } = doc.view.serializeForClipboard(doc.view.state.selection.content());
      return dom.innerHTML;
    };
    select("r1c1");
    const word = copy();
    select("After the tables.", "Second part");
    const picture = copy();
    expect(picture).toContain("data:image/png;base64,");
    doc.editor.destroy();
    open(SIMPLE);
    caretAfter("In the middle");
    doc.view.pasteHTML(word);
    expect(doc.view.state.selection.$from.parent.textContent).toBe("In the middler1c1");
    expect(xml(save("other-word")).match(/<w:tbl>/g)).toHaveLength(1);
    doc.view.pasteHTML(picture);
    expect(xml(save("other-picture")).match(/<w:drawing>/g)).toHaveLength(2);
  });
  it("reads Google Docs", () => {
    open();
    const blocks = paste('<b style="font-weight:normal" id="docs-internal-guid-1"><p dir="ltr"><span style="font-size:11pt;font-family:Arial,sans-serif;color:#000000;font-weight:700;white-space:pre-wrap">Bold</span><span style="font-weight:400"> not</span></p><ul><li><p>a</p></li><ul><li><p>b</p></li></ul><li><p>c</p></li></ul></b>');
    expect(blocks.map((one) => [one.textContent, one.attrs.lvl])).toEqual([["Bold not", null], ["a", 0], ["b", 1], ["c", 0]]);
    expect(blocks[0]!.firstChild!.marks[0]!.attrs).toMatchObject({ b: true, font: "Arial" });
    expect(blocks[0]!.lastChild!.marks).toEqual([]);
  });
  it("gives other programs real lists, and lines of text", () => {
    open();
    select("One", "Dot again");
    const { content } = doc.view.state.selection.content();
    const out = document.createElement("div");
    out.append(toHtml(content, doc.file));
    expect(out.querySelectorAll("ol > li > ol > li > ol > li")).toHaveLength(1);
    expect(out.querySelectorAll("ul > li")).toHaveLength(2);
    expect(textOf(content)).toBe("One\nOne a\nOne a i\nTwo\nDot\nDot again");
  });
  it("puts a copy in as one of its own, and a moved text back with its comment", () => {
    open();
    select("Someone said", "is not clear.");
    const slice = doc.view.state.selection.content();
    doc.view.dispatch(doc.view.state.tr.replaceSelection(asCopy(slice, doc.view.state.doc, doc.file)));
    const copy = asCopy(slice, doc.view.state.doc, doc.file);
    caretAfter("The end.");
    doc.view.dispatch(doc.view.state.tr.replaceSelection(copy));
    const text = save("copy");
    expect(xml(text).match(/<w:commentReference /g)).toHaveLength(1);
    expect(xml(text).match(/Someone said /g)!.length).toBeGreaterThan(0);
  });
});

describe("what is shown", () => {
  it("has rules for each style, and nothing of the file that could be one", () => {
    open();
    const css = sheetOf(doc.file, ".x");
    expect(css).toMatch(/\.x p\.s-Heading1\{[^}]*font-weight:700/);
    expect(css).toMatch(/\.x table\.t-\d+ > tbody > tr > td\{border-top:/);
    expect(css).not.toMatch(/url\(|@import|<\//);
  });
  it("is text for the history", () => {
    const text = toText(RICH);
    expect(text).toContain("Rich document\n");
    expect(text).toContain("wide | r0c2\nr1c0 | r1c1 | tall\n");
    expect(text).toContain("Company header");
    expect(text).not.toContain("TOC \\o");
  });
  it("can be a picture that is chosen", () => {
    open();
    let at = -1;
    doc.view.state.doc.descendants((node, pos) => void (node.type.name === "image" && (at = pos)));
    doc.view.dispatch(doc.view.state.tr.setSelection(NodeSelection.create(doc.view.state.doc, at)));
    expect(does.shownAt(doc.file, doc.view.state)).toBeTruthy();
    const node = doc.view.state.doc.nodeAt(at)!;
    doc.view.dispatch(doc.view.state.tr.setNodeMarkup(at, null, { ...node.attrs, w: 72, h: 36, alt: "A blue box" }));
    const text = save("picture-size");
    expect(xml(text)).toMatch(/<wp:extent cx="685800" cy="342900"\/>/);
    expect(xml(text)).toContain('descr="A blue box"');
  });
});

it("says where a selection is, as python-docx counts, and finds it again", () => {
  const { file, view } = open(SIMPLE);
  const { doc: page } = view.state;
  const all: string[] = [];
  let [paragraphs, tables] = [0, 0];
  page.forEach((node, at) => {
    if (node.type.name === "paragraph") {
      paragraphs += 1;
      const place = placeOf(file, page, at + 1, at + 1);
      expect(place).toMatch(new RegExp(`^paragraph ${paragraphs}(,|$)`));
      expect(findPlace(page, place)).toBe(at);
      all.push(place);
    } else if (node.type.name === "table") {
      tables += 1;
      const second = at + 1 + node.child(0).nodeSize;
      const place = placeOf(file, page, second + 3, second + 3);
      expect(place).toMatch(new RegExp(`^table ${tables}, row 2, column 1`));
      expect(findPlace(page, place)).toBe(second);
    }
  });
  expect(paragraphs).toBeGreaterThan(3);
  expect(tables).toBeGreaterThan(0);
  expect(all.some((place) => place.includes("under “"))).toBe(true);
  expect(findPlace(page, "paragraph 9999")).toBeNull();
});
