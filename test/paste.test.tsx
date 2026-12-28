// Pasting: what the clipboards of web pages, Google Docs and spreadsheets become in the file, in every
// kind of place, a link over selected text, and what stays as it is.
import { cleanup, render } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { TextSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { createRef } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { createExtensions } from "../editor/extensions";
import { SmartPaste } from "../editor/paste";
import { RichEditor } from "../editor/RichEditor";
import { createCodec, openDocument, saveWithProof } from "../fidelity/document";
import type { Writer } from "../opener/document-session";
import { after } from "./edit";

interface Clip {
  html?: string;
  text?: string;
}

// As these programs write them, shortened.
const words = (text: string, style = "") => `<span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:400;font-style:normal;text-decoration:none;white-space:pre-wrap;${style}">${text}</span>`;
const line = (text: string) => `<p dir="ltr" style="line-height:1.38;margin-top:0pt;">${text}</p>`;
const bullet = (text: string, more = "") => `<li dir="ltr" style="list-style-type:disc;" aria-level="1"${more}>${line(words(text))}</li>`;
const box = `<img src="data:image/png;base64,iVBORw0KGgo=" width="17.6px" alt="unchecked" aria-roledescription="checkbox" />`;
const CLIPS = {
  docs: { html: `<meta charset='utf-8'><b style="font-weight:normal;" id="docs-internal-guid-1a2b"><h1 dir="ltr">${words("Launch plan")}</h1>${line(`${words("We ship on ")}${words("Monday", "font-weight:700;")}${words(", ")}${words("not Friday", "text-decoration:line-through;")}${words(". See ")}<a href="https://docs.dev/plan" style="text-decoration:none;">${words("the plan", "text-decoration:underline;")}</a>${words(".")}`)}<br />${line(words("Next."))}<ul>${bullet("One")}<ul>${bullet("One a")}</ul>${bullet("Two")}</ul><br /></b>` },
  docsTasks: { html: `<b style="font-weight:normal;" id="docs-internal-guid-2"><ul><li dir="ltr" role="checkbox" aria-checked="false">${box}${line(words("Buy milk"))}</li><li dir="ltr" role="checkbox" aria-checked="true">${box}${line(words("Send mail"))}</li></ul></b>` },
  docsTable: { html: `<b style="font-weight:normal;" id="docs-internal-guid-3"><div dir="ltr" align="left"><table><colgroup><col width="312" /><col width="312" /></colgroup><tbody><tr><td>${line(words("Name"))}</td><td>${line(words("Owner"))}</td></tr><tr><td>${line(words("Form"))}<ul>${bullet("a")}${bullet("b")}</ul></td><td>${line(words("Sara"))}</td></tr></tbody></table></div><br /></b>` },
  sheets: { text: "Name\tQty\nApple | pear\t3", html: `<meta charset='utf-8'><google-sheets-html-origin><style type="text/css"><!--td {border: 1px solid #cccccc;}--></style><table cellspacing="0" dir="ltr" border="1" data-sheets-root="1"><colgroup><col width="100"/><col width="100"/></colgroup><tbody><tr style="height:21px;"><td style="font-weight:bold;" data-sheets-value="{}">Name</td><td style="font-weight:bold;">Qty</td></tr><tr><td>Apple | pear</td><td style="text-align:right;">3</td></tr></tbody></table></google-sheets-html-origin>` },
  merged: { html: `<google-sheets-html-origin><table><tbody><tr><td colspan="2" rowspan="1">Q1</td><td>Q2</td></tr><tr><td rowspan="2">a</td><td>b</td><td>c</td></tr><tr><td>d<br/>e</td></tr></tbody></table></google-sheets-html-origin>` },
  oneCell: { text: "Apple", html: `<table border=0 width=87><!--StartFragment--><tr height=21><td height=21 width=87>Apple</td></tr><!--EndFragment--></table>` },
  excel: { text: "Name\tQty\r\nApple\t3\r\n", html: `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta name=ProgId content=Excel.Sheet><style><!--td {padding:0px;}--></style></head><body><table border=0 cellpadding=0 width=174><!--StartFragment--> <col width=87 span=2> <tr height=21>  <td height=21 width=87>Name</td>  <td width=87>Qty</td> </tr> <tr height=21>  <td height=21>Apple</td>  <td align=right>3</td> </tr><!--EndFragment--></table></body></html>` },
  word: { html: `<html xmlns:w="urn:schemas-microsoft-com:office:word"><body><!--StartFragment--><h1>Title<o:p></o:p></h1><p class=MsoNormal>Some <b>bold</b> text\nover two lines.<o:p></o:p></p><p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol;mso-list:Ignore'>·<span>&nbsp;&nbsp;&nbsp; </span></span><![endif]>One<o:p></o:p></p><p class=MsoNormal><o:p>&nbsp;</o:p></p><!--EndFragment--></body></html>` },
  page: { html: `<meta charset='utf-8'><h2 style="font-weight: 600;">Install<a class="anchor" href="https://x.dev/#install">#</a></h2><p style="font-weight: 400;">Run <code><span>curl</span> https://x.dev/i</code>,&nbsp;then <a href="https://x.dev/a b" target="_self" class="link" title="Start here">start</a> with *args. 10<sup>2</sup></p><div class="highlight highlight-source-js"><pre><span>const</span> a = 1;<br><br>b();</pre><button>Copy</button></div><p>&nbsp;</p><img src="https://x.dev/a.png" width="20"><img src="data:image/png;base64,AAAA" alt="big"><script>alert(1)</script>` },
  tasks: { html: `<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" disabled> Do it<ul><li>how</li></ul></li><li><input type="checkbox" checked disabled> Done</li><li>Plain</li></ul>` },
  layout: { html: `<table><tbody><tr><td><h1>News</h1><p>Hello</p><table><tr><th style="text-align:right">in</th><th>ner</th></tr><tr><td>1</td></tr></table></td></tr></tbody></table>` },
  text: { text: "Name\tQty\nApple\t3\n" },
} satisfies Record<string, Clip>;

let editor: Editor | null = null;
afterEach(() => {
  cleanup();
  editor?.destroy();
  editor = null;
});

/** Open `file`, and select `at`, or put the caret after it. */
function open(file: string, at?: string, over = false) {
  editor?.destroy();
  const e = (editor = new Editor({ element: document.createElement("div"), extensions: [...createExtensions(), SmartPaste], content: "" }));
  document.body.append(e.view.dom.parentElement!);
  const codec = createCodec(e);
  const opened = openDocument(file, codec);
  if (!opened.ok) throw new Error(opened.reason);
  e.commands.setContent(opened.doc.toJSON());
  const select = (words: string, all = true) => {
    const to = after(e.state.doc, words);
    e.view.dispatch(closeHistory(e.state.tr.setSelection(TextSelection.create(e.state.doc, all ? to - words.length : to, to))));
  };
  if (at) select(at, over);
  else e.view.dispatch(closeHistory(e.state.tr));
  const text = () => {
    e.state.doc.check();
    const saved = saveWithProof(e.state.doc, opened.baseline, codec);
    if (!saved.proven) throw new Error(`not proven:\n${saved.text}`);
    return saved.text;
  };
  return { e, select, text, paste: (clip: Clip) => (send(e.view.dom, clip), text()) };
}

function send(dom: HTMLElement, { html = "", text = "" }: Clip) {
  const data: Record<string, string> = { "text/html": html, "text/plain": text };
  dom.dispatchEvent(Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: (type: string) => data[type] ?? "" } }));
}

/** What copying the selection puts on the clipboard. */
function copied(e: Editor): Clip {
  const { dom, text } = e.view.serializeForClipboard(e.state.selection.content());
  return { html: dom.innerHTML, text };
}

describe("pasted text", () => {
  it.each<[keyof typeof CLIPS, string]>([
    ["docs", "# Launch plan\n\nWe ship on **Monday**, ~~not Friday~~. See [the plan](https://docs.dev/plan).\n\nNext.\n\n- One\n  - One a\n- Two\n"],
    ["docsTasks", "- [ ] Buy milk\n- [x] Send mail\n"],
    ["docsTable", "| Name           | Owner |\n| -------------- | ----- |\n| Form<br>a<br>b | Sara  |\n"],
    ["sheets", "| Name          | Qty |\n| ------------- | ---: |\n| Apple \\| pear | 3   |\n"],
    ["merged", "| Q1  |        | Q2  |\n| --- | ------ | --- |\n| a   | b      | c   |\n|     | d<br>e |     |\n"],
    ["oneCell", "Apple\n"],
    ["excel", "| Name  | Qty |\n| ----- | ---: |\n| Apple | 3   |\n"],
    ["word", "# Title\n\nSome **bold** text over two lines.\n\n· One\n"],
    ["page", "## Install\n\nRun `curl https://x.dev/i`, then [start](https://x.dev/a%20b) with *args. 10<sup>2</sup>\n\n```js\nconst a = 1;\n\nb();\n```\n\n![](https://x.dev/a.png)\n"],
    ["tasks", "- [ ] Do it\n  - how\n- [x] Done\n\n- Plain\n"],
    ["layout", "# News\n\nHello\n\n| in  | ner |\n| ---: | --- |\n| 1   |     |\n"],
    ["text", "| Name  | Qty |\n| ----- | --- |\n| Apple | 3   |\n"],
  ])("from %s is clean Markdown", (name, file) => {
    expect(open("").paste(CLIPS[name])).toBe(file);
  });

  it.each([
    ["a heading that is a button", "<h3><button>Usage</button></h3>", "### Usage\n"],
    ["bold inside inline code", "<p>Run <code>npm <b>test</b></code> now</p>", "Run `npm test` now\n"],
    ["a link that goes through Google", '<p><a href="https://www.google.com/url?q=https://a.dev/x%3Fb%3D1&amp;sa=D&amp;ust=1">x</a></p>', "[x](https://a.dev/x?b=1)\n"],
    ["keys, and small and highlighted text", "<p>Press <kbd>⌘</kbd> <kbd>K</kbd>, H<sub>2</sub>O and a <mark>note </mark>here</p>", "Press <kbd>⌘</kbd> <kbd>K</kbd>, H<sub>2</sub>O and a ==note== here\n"],
    ["a formula", '<p>So <math><semantics><mi>x</mi><annotation encoding="application/x-tex">x = 1</annotation></semantics></math> here</p>', "So x = 1 here\n"],
  ])("keeps the content of %s", (_, html, file) => {
    expect(open("").paste({ html })).toBe(file);
  });

  it("can be saved wherever it goes, and one ⌘Z takes it back", () => {
    const places: [string, string][] = [
      ["Some words here.\n", "words"],
      ["- a\n  - inner\n- b\n", "inner"],
      ["- [ ] task\n- [x] two\n", "task"],
      ["> quote\n\nend\n", "quote"],
      ["| a | b |\n|---|--:|\n| cell | d |\n", "cell"],
      ["| head | b |\n|---|--:|\n| c | d |\n", "head"],
      ["## Title\n\ntext\n", "Title"],
    ];
    for (const [name, clip] of Object.entries(CLIPS)) {
      for (const [file, at] of places) {
        for (const over of [false, true]) {
          const { e, paste, text } = open(file, at, over);
          expect([name, file, paste(clip)]).not.toEqual([name, file, file]);
          e.commands.undo();
          expect([name, text()]).toEqual([name, file]);
        }
      }
    }
  });

  it.each([
    ["one after the other", "<ul><li>a</li></ul><ul><li>b</li></ul>", ["- a\n- b\n", "- a\n  - innera\n  - b\n- b\n", "> quotea\n> - b\n\nend\n", "1. xa\n\n- b\n- y\n"]],
    ["numbered, one after the other", "<ol><li>a</li></ol><ol><li>b</li></ol>", ["1. a\n2. b\n", "- a\n  - innera\n  1. b\n- b\n", "> quotea\n> 1. b\n\nend\n", "1. xa\n2. b\n3. y\n"]],
    ["that start further in", "<ul><ul><ul><li>a</li></ul></ul><li>b</li></ul>", ["- a\n- b\n", "- a\n  - innera\n  - b\n- b\n", "> quotea\n> - b\n\nend\n", "1. xa\n\n- b\n- y\n"]],
  ])("joins lists %s, which Markdown can't keep apart", (_, html, files) => {
    const places: [string, string?][] = [[""], ["- a\n  - inner\n- b\n", "inner"], ["> quote\n\nend\n", "quote"], ["1. x\n2. y\n", "x"]];
    const pasted = places.map(([file, at]) => {
      const { e, paste, text } = open(file, at);
      const saved = paste({ html });
      e.commands.undo();
      expect(text()).toBe(file);
      return saved;
    });
    expect(pasted).toEqual(files);
  });

  it("stays as it is when it isn't what it looks like", () => {
    expect(open("").paste({ text: "func a() {\n\tif x {\n\t\treturn\n\t}\n}" })).not.toContain("|");
    expect(open("").paste({ text: "\ta\n\tb" })).not.toContain("|");
    expect(open("").paste({ text: "see README.md and example.com, or https://a.dev" })).toBe("see README.md and example.com, or https://a.dev\n");
    expect(open("").paste({ text: "**bold** and `code`" })).toBe("**bold** and `code`\n");
    expect(open("").paste({ html: "<p>f(*args, **kw) and __init__ and `x`</p>" })).toBe("f(*args, **kw) and __init\\_\\_ and \\`x`\n");
    expect(open("```\ncode\n```\n", "code").paste(CLIPS.sheets)).toBe("```\ncodeName\tQty\nApple | pear\t3\n```\n");
    // Lines of code stay a block of their own in the middle of a text.
    expect(open("Some words here.\n", "words").paste({ html: "<pre>a\n\nb</pre>" })).toBe("Some words\n\n```\na\n\nb\n```\n\nhere.\n");
  });

  it("is only text with ⇧⌘V", () => {
    const { e, paste } = open("");
    act(e, () => expect(paste(CLIPS.sheets)).not.toContain("| Name"));
    const over = open("Some words here.\n", "words", true);
    act(over.e, () => expect(over.paste({ text: "https://a.dev" })).toBe("Some https://a.dev here.\n"));
  });
  function act(e: Editor, run: () => void) {
    const { input } = e.view as unknown as { input: { shiftKey: boolean } };
    input.shiftKey = true;
    run();
    input.shiftKey = false;
  }
});

describe("cells pasted into a table", () => {
  const FILE = "| a | b |\n|:--|---|\n| c | d |\n| e | f |\n";

  it("go over its cells, and only the first row is a header", () => {
    expect(open(FILE, "c").paste(CLIPS.sheets)).toBe("| a | b |\n|:--|---|\n| Name | Qty |\n| Apple \\| pear | 3 |\n");
    expect(open(FILE, "a").paste(CLIPS.text)).toBe("| Name | Qty |\n|:--|---|\n| Apple | 3 |\n| e | f |\n");
    expect(open(FILE, "f").paste(CLIPS.text)).toBe("| a   | b     |     |\n| :--- | ----- | --- |\n| c   | d     |     |\n| e   | Name  | Qty |\n|     | Apple | 3   |\n");
    expect(open(FILE, "c").paste({ html: "<table><tr><td>https://a.dev/x</td><td>y</td></tr></table>" })).toBe(FILE.replace("| c | d |", "| https://a.dev/x | y |"));
  });

  it("fill the cells that are selected", () => {
    const { e, paste } = open(FILE);
    const cells: number[] = [];
    e.state.doc.descendants((node, pos) => void (/^table(Cell|Header)$/.test(node.type.name) && cells.push(pos)));
    e.view.dispatch(e.state.tr.setSelection(CellSelection.create(e.state.doc, cells[0]!, cells[3]!)));
    expect(paste({ text: "https://a.dev" })).toBe("| https://a.dev | https://a.dev |\n|:--|---|\n| https://a.dev | https://a.dev |\n| e | f |\n");
  });

  it("take anything else as lines of one cell", () => {
    expect(open(FILE, "c").paste({ html: "<h2>T</h2><ul><li>x</li><li>y</li></ul><pre>k\nl</pre>" })).toBe(FILE.replace("| c |", "| cT<br>x<br>y<br>`k`<br>`l` |"));
    expect(open(FILE, "c").paste({ html: "<p></p>" })).toBe(FILE);
  });
});

describe("a link pasted over text", () => {
  const url = { text: "https://a.dev/x?v=a_\n", html: "<a href='https://a.dev/x?v=a_'>The title of the page</a>" };

  it("links the text", () => {
    expect(open("Some **words** here.\n", "words", true).paste(url)).toBe("Some [**words**](https://a.dev/x?v=a_) here.\n");
    expect(open('Some [words](https://b.dev "Old") here.\n', "words", true).paste(url)).toBe("Some [words](https://a.dev/x?v=a_) here.\n");
  });

  it("holds an address with a bracket that has no other half", () => {
    expect(open("Some words here.\n", "words", true).paste({ text: "https://a.dev/x)" })).toBe("Some [words](https://a.dev/x%29) here.\n");
    expect(open("Some words here.\n", "words", true).paste({ text: "https://a.dev/x_(y)" })).toBe("Some [words](https://a.dev/x_(y)) here.\n");
    expect(open("").paste({ html: '<p><a href="https://a.dev/x)y(">x</a> <a href=" https://a.dev/a_(b c) ">y</a></p>' })).toBe("[x](https://a.dev/x%29y%28) [y](https://a.dev/a_(b%20c))\n");
  });

  it("goes in its place when that is a link itself, and so does what isn't one", () => {
    expect(open("At https://b.dev now.\n", "https://b.dev", true).paste({ text: "https://a.dev" })).toBe("At https://a.dev now.\n");
    expect(open("Some words here.\n", "words", true).paste({ text: "README.md" })).toBe("Some README.md here.\n");
  });
});

describe("text copied in the editor", () => {
  const FILE = '| Head | **b** |\n|---|--:|\n| cell *x* | d |\n| e | f |\n\n- [x] done\n- [ ] open\n\n<p align="center">Hi</p>\n\n![Pic](docs/a.png)\n\nend\n';

  it("comes back exactly", () => {
    const { e } = open(FILE);
    e.commands.setTextSelection({ from: after(e.state.doc, "done") - 4, to: after(e.state.doc, "end") });
    const clip = copied(e);
    expect(open("").paste(clip)).toBe('- [x] done\n- [ ] open\n\n<p align="center">Hi</p>\n\n![Pic](docs/a.png)\n\nend\n');
  });

  it("comes back with every cell when it is a whole table", () => {
    const table = "# T\n\n| a | | **c** |\n|:-:|---|--:|\n| x<br>y | | `z` |\n| | | |\n\n* one\n\n- two\n";
    const { e } = open(table);
    const cells = () => {
      const all: string[] = [];
      editor!.state.doc.descendants((node) => void (/^table(Cell|Header)$/.test(node.type.name) && all.push(`${node.type.name} ${node.attrs.align} ${node.content}`)));
      return all;
    };
    const before = cells();
    e.commands.selectAll();
    const clip = copied(e);
    const pasted = open("");
    expect(pasted.paste(clip)).toMatch(/\n\* one\n\n- two\n$/); // two kinds of bullet, so two lists
    expect(cells()).toEqual(before);
    expect(before).toHaveLength(9);
  });

  it("goes from a cell to a text or to another cell, and rows become a table", () => {
    const { e, select, paste } = open(FILE);
    select("cell");
    const clip = copied(e);
    select("end", false);
    expect(paste(clip)).toBe(FILE.replace("end", "endcell"));
    e.commands.undo();
    select("f", false);
    expect(paste(clip)).toBe(FILE.replace("| f |", "| fcell |"));
    e.commands.undo();
    const cells: number[] = [];
    e.state.doc.descendants((node, pos) => void (/^table(Cell|Header)$/.test(node.type.name) && cells.push(pos)));
    e.view.dispatch(e.state.tr.setSelection(CellSelection.create(e.state.doc, cells[2]!, cells[5]!)));
    const rows = copied(e);
    select("end", true);
    expect(paste(rows)).toBe(FILE.replace(/end\n$/, "| cell *x* | d   |\n| -------- | ---: |\n| e        | f   |\n"));
  });
});

it("works in the editor of the page, where a typed file name isn't a link either", async () => {
  const opened = openDocument("Some words here.\n");
  if (!opened.ok) throw new Error(opened.reason);
  const writer = createRef<Writer>();
  const view = render(<RichEditor text="Some words here.\n" opened={opened} writer={writer as never} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
  const dom = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  await new Promise((resolve) => setTimeout(resolve, 0));
  const { state } = dom.editor;
  dom.editor.commands.setTextSelection({ from: after(state.doc, "words") - 5, to: after(state.doc, "words") });
  send(dom, { text: "https://a.dev" });
  dom.editor.commands.setTextSelection(after(dom.editor.state.doc, "here."));
  for (const typed of [" README.md", " "]) dom.editor.view.dispatch(dom.editor.state.tr.insertText(typed));
  expect(writer.current!.getText()).toBe("Some [words](https://a.dev) here. README.md \n");
});
