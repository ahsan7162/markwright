// What a document is made of in the editor. `src` and `base` are numbers in the table of the file it was read from
// (word-file.ts): `src` is the element in the file, which only one node has, and `base` is where its formatting comes
// from, which copies and new neighbours keep.
import { Extension, Mark, Node } from "@tiptap/core";
import { borderCss, ink, paraCss, runCss, styleClass } from "./styles";
import { PARA, RUN, type ParaProps, type RunProps } from "./props";

/** None is read from or written to the HTML of the page: the clipboard has its own way (paste.ts). */
const attributes = (values: Record<string, unknown>) => () => Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { default: value, rendered: false }]));
const SOURCE = { src: null, pre: null };

const Doc = Node.create({ name: "doc", topNode: true, content: "header? block+ footer?" });
const Text = Node.create({ name: "text", group: "inline" });

const Paragraph = Node.create({
  name: "paragraph",
  group: "block",
  content: "inline*",
  priority: 1000,
  addAttributes: attributes({ ...SOURCE, base: null, ...PARA }),
  renderHTML({ node }) {
    const para = node.attrs as ParaProps;
    const css = paraCss(para);
    const list = para.num !== null && para.num !== "0" ? ` n-${Number(para.num) || 0}-${para.lvl ?? 0}` : para.num === "0" ? " n-none" : "";
    return ["p", { class: styleClass(para.style) + list, ...(css ? { style: css } : {}), ...(para.mark ? { "data-mark": para.mark } : {}), ...(para.brk ? { "data-brk": "" } : {}) }, 0];
  },
});

/** The end of a section. It is written into the paragraph before it, where Word keeps it. */
const Section = Node.create({
  name: "section",
  group: "block",
  atom: true,
  addAttributes: attributes({ src: null, label: "" }),
  renderHTML: ({ node }) => ["div", { class: "bbmd-doc-break", "data-label": node.attrs.label }],
});

/** What can only be looked at. Its text is drawn by the editor, which has the file. */
const Locked = Node.create({ name: "locked", group: "block", atom: true, draggable: true, addAttributes: attributes({ ...SOURCE, label: "" }), renderHTML: ({ node }) => ["div", { class: "bbmd-doc-locked", "data-label": node.attrs.label }] });

const Control = Node.create({
  name: "control",
  group: "block",
  content: "block+",
  addAttributes: attributes({ ...SOURCE, label: "" }),
  renderHTML: ({ node }) => ["div", { class: "bbmd-doc-control", ...(node.attrs.label ? { title: node.attrs.label } : {}) }, 0],
});

const edge = (name: "header" | "footer") => Node.create({
  name,
  content: "block+",
  isolating: true,
  defining: true,
  addAttributes: attributes({ src: null, label: "" }),
  renderHTML: ({ node }) => ["div", { class: `bbmd-doc-edge bbmd-doc-${name}`, role: "group", "aria-label": node.attrs.label, "data-label": node.attrs.label }, 0],
});

const Table = Node.create({
  name: "table",
  group: "block",
  content: "tableRow+",
  isolating: true,
  // `look`: which parts of its style show. `border`: `all` or `none`, when chosen here.
  addAttributes: attributes({ ...SOURCE, style: null, look: "", border: null, align: null, left: null }),
  extendNodeSchema: (extension) => ({ tableRole: (extension.config as { tableRole?: string }).tableRole }),
  ...{ tableRole: "table" },
  renderHTML: () => ["table", ["tbody", 0]],
});
const TableRow = Node.create({
  name: "tableRow",
  content: "tableCell+",
  ...{ tableRole: "row" },
  addAttributes: attributes({ ...SOURCE, head: false, height: null }),
  renderHTML: ({ node }) => ["tr", { ...(node.attrs.height ? { style: `height:${+node.attrs.height}pt` } : {}), ...(node.attrs.head ? { "data-head": "" } : {}) }, 0],
});
const TableCell = Node.create({
  name: "tableCell",
  content: "block+",
  isolating: true,
  ...{ tableRole: "cell" },
  // `under`: the cells it covers in the rows below. `gap`: a place where the row has no cell.
  addAttributes: attributes({ src: null, base: null, colspan: 1, rowspan: 1, colwidth: null, fill: null, valign: null, border: null, under: "", gap: false }),
  renderHTML({ node }) {
    const { colspan, rowspan, fill, valign, border, gap } = node.attrs;
    const css = [fill && `background-color:${ink(fill)}`, valign && `vertical-align:${{ center: "middle", bottom: "bottom" }[valign as string] ?? "top"}`, border && borderCss(border), gap && "border:0"].filter(Boolean).join(";");
    return ["td", { ...(colspan > 1 ? { colspan } : {}), ...(rowspan > 1 ? { rowspan } : {}), ...(css ? { style: css } : {}), ...(gap ? { "data-gap": "" } : {}) }, 0];
  },
});

const inline = { group: "inline", inline: true, atom: true } as const;
const Break = Node.create({ ...inline, name: "br", selectable: false, renderHTML: () => ["br"], renderText: () => "\n" });
const PageBreak = Node.create({ ...inline, name: "pageBreak", addAttributes: attributes({ column: false }), renderHTML: ({ node }) => ["span", { class: "bbmd-doc-break", "data-label": node.attrs.column ? "Column break" : "Page break" }] });
/** `path`: the part with the picture, or the name of a new one. Sizes are in pixels. `fixed`: an old form, which can only be shown. */
const Image = Node.create({ ...inline, name: "image", draggable: true, addAttributes: attributes({ src: null, path: "", w: 0, h: 0, alt: "", float: null, crop: null, fixed: false }), renderHTML: ({ node }) => ["span", { class: "bbmd-doc-image", role: "img", "aria-label": node.attrs.alt }] });
/** A field, an equation, a shape, a chart: shown and kept, and not edited. */
const Piece = Node.create({
  ...inline,
  name: "piece",
  addAttributes: attributes({ src: null, kind: "other", text: "", label: "", w: 0, h: 0 }),
  renderHTML({ node }) {
    const { kind, text, label, w, h } = node.attrs;
    return ["span", { class: "bbmd-doc-piece", "data-kind": kind, "data-tip": label, title: label, ...(w ? { style: `width:${+w}px;min-height:${+h}px` } : {}) }, text || label];
  },
  renderText: ({ node }) => node.attrs.text,
});
/** `text`: what it says, when it was written or changed here. */
const Note = Node.create({ ...inline, name: "note", addAttributes: attributes({ src: null, id: null, end: false, text: null }), renderHTML: ({ node }) => ["sup", { class: "bbmd-doc-note", role: "button", "aria-label": node.attrs.end ? "Endnote" : "Footnote" }] });
const Check = Node.create({ ...inline, name: "check", addAttributes: attributes({ src: null, on: false }), renderHTML: ({ node }) => ["span", { class: "bbmd-doc-check", role: "checkbox", tabindex: "0", "aria-checked": String(node.attrs.on), "aria-label": "Done" }], renderText: ({ node }) => (node.attrs.on ? "☑" : "☐") });
/** Where a bookmark or a comment starts or ends. `text`: of a new comment. */
const Marker = Node.create({ ...inline, name: "marker", selectable: false, addAttributes: attributes({ src: null, kind: "other", id: null, text: null, when: null }), renderHTML: () => ["span", { class: "bbmd-doc-mark" }] });

// The first one is the outermost, in the page and in the file.
const Link = Mark.create({ name: "link", inclusive: false, addAttributes: attributes({ src: null, href: "", anchor: "" }), renderHTML: ({ mark }) => ["a", { class: "bbmd-doc-link", title: `${mark.attrs.href || `#${mark.attrs.anchor}`} (⌘-click to open)` }, 0] });
const Wrap = Mark.create({ name: "wrap", inclusive: true, excludes: "", addAttributes: attributes({ src: null, label: "" }), renderHTML: ({ mark }) => ["span", { class: mark.attrs.label ? "bbmd-doc-wrap" : "", title: mark.attrs.label }, 0] });
const change = (name: "ins" | "del", word: string) => Mark.create({ name, inclusive: false, addAttributes: attributes({ src: null, who: "", when: "" }), renderHTML: ({ mark }) => [name, { title: `${word} by ${mark.attrs.who}${mark.attrs.when ? `, ${mark.attrs.when.slice(0, 10)}` : ""}` }, 0] });
/** All formatting of a text. `rpr`: where the rest of it is. */
const Run = Mark.create({
  name: "run",
  inclusive: true,
  addAttributes: attributes({ rpr: null, ...RUN }),
  renderHTML({ mark }) {
    const run = mark.attrs as RunProps;
    const css = runCss(run);
    return ["span", { ...(run.style ? { class: styleClass(run.style) } : {}), ...(css ? { style: css } : {}), ...(run.was ? { "data-was": "", title: `Formatting changed by ${run.was}` } : {}) }, 0];
  },
});

export const SCHEMA: (Node | Mark | Extension)[] = [Doc, Text, Paragraph, Section, Locked, Control, edge("header"), edge("footer"), Table, TableRow, TableCell, Break, PageBreak, Image, Piece, Note, Check, Marker, Link, Wrap, change("ins", "Added"), change("del", "Deleted"), Run];
