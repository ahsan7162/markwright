// The clipboard. What comes from here goes in as it was. What comes from Word, Google Docs or a web page is read into
// what the editor knows, and the rest of its looks stays out. Nothing is loaded from the web.
import { Fragment, Slice, type Mark, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { isMacOS } from "@tiptap/core";
import type { NodeSelection } from "@tiptap/pm/state";
import type { EditorProps, EditorView } from "@tiptap/pm/view";
import { toBase64, toBytes } from "../office/package";
import { addressOf, insertImages, sizeOf, textWidth, type Doc } from "./commands";
import { PARA, RUN, type RunProps } from "./props";
import type { WordFile } from "./word-file";

const BLOCK = /^(?:address|article|aside|blockquote|body|center|dd|details|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|html|li|main|nav|ol|p|pre|section|summary|table|ul)$/;
const NOTHING = /^(?:script|style|meta|title|link|head|template|noscript|svg|button|select|input|textarea|iframe|object|embed|audio|video|canvas)$/;

interface Around {
  run: Partial<RunProps>;
  link: string | null;
  style: string | null;
  align: string | null;
  list: { num: string; lvl: number } | null;
  pre: boolean;
}

/** `#rrggbb` of a colour as pages write it. Null for what is as good as none. */
function hex(color: string): string | null {
  const text = color.trim().toLowerCase();
  const long = /^#([0-9a-f]{6})$/.exec(text)?.[1] ?? /^#([0-9a-f]{3})$/.exec(text)?.[1]?.replace(/./g, "$&$&");
  if (long) return `#${long}`;
  const parts = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+))?/.exec(text);
  if (parts) return parts[4] !== undefined && Number(parts[4]) === 0 ? null : `#${parts.slice(1, 4).map((part) => Math.min(255, Number(part)).toString(16).padStart(2, "0")).join("")}`;
  return { black: "#000000", white: "#ffffff", red: "#ff0000", blue: "#0000ff", green: "#008000", yellow: "#ffff00", gray: "#808080", windowtext: null }[text] ?? null;
}
/** What a page or another program put on the clipboard, as blocks of the document. */
export function fromHtml(root: ParentNode, file: WordFile, schema: Schema): PMNode[] {
  const { nodes, marks } = schema;
  const all = (selector: string) => root.querySelector(selector) !== null;
  /** Another program for documents: its fonts, sizes and colours are meant. A web page's are only its looks. */
  const isDocument = all('[id^="docs-internal-guid"], [class^="Mso"], [style*="mso-"], [data-bbmd-copy]');
  const styleId = (name: string) => file.styles.byName(name)?.id ?? null;
  const byWord = new Map<string, string>();

  const read = (container: ParentNode, start: Around): PMNode[] => {
    const out: PMNode[] = [];
    let line: PMNode[] = [];
    let from: Around = start;
    const finish = (always = false) => {
      while (line.at(-1)?.type.name === "br") line.pop();
      const last = line.at(-1);
      if (last?.isText && !from.pre) {
        const text = last.text!.replace(/[ \n]+$/, "");
        line.pop();
        if (text) line.push(schema.text(text, last.marks));
      }
      if (line.length || always) out.push(nodes.paragraph!.create({ ...PARA, style: from.style, align: from.align, ...(from.list ? { num: from.list.num, lvl: from.list.lvl } : {}) }, line));
      line = [];
    };
    const marksOf = ({ run, link }: Around): Mark[] => {
      const set: Mark[] = [];
      const address = link && addressOf(link);
      if (address) set.push(marks.link!.create(address.startsWith("#") ? { anchor: address.slice(1) } : { href: address }));
      const own = { ...run, ...(address ? { color: "#0563c1", u: "single" } : {}) };
      if (Object.values(own).some((value) => value !== null && value !== undefined)) set.push(marks.run!.create({ rpr: null, ...RUN, ...own }));
      return set;
    };
    const walk = (node: Node, around: Around) => {
      if (node.nodeType === 3) {
        from = around;
        let text = (node as Text).data;
        if (around.pre) {
          text.split(/\r?\n/).forEach((part, i) => {
            if (i) finish(true);
            if (part) line.push(schema.text(part, marksOf(around)));
          });
          return;
        }
        text = text.replace(/[ \t\r\n\f]+/g, " ");
        const last = line.at(-1);
        if (!last || last.type.name === "br" || last.text?.endsWith(" ")) text = text.replace(/^ /, "");
        if (text) line.push(schema.text(text.replace(/\u00a0/g, " "), marksOf(around)));
        return;
      }
      if (node.nodeType !== 1) return;
      const element = node as HTMLElement;
      const tag = element.localName;
      const css = element.getAttribute("style") ?? "";
      if (NOTHING.test(tag) || /mso-list:\s*Ignore|display:\s*none/i.test(css)) return;
      if (tag === "br") {
        if (!element.matches(".Apple-interchange-newline")) line.push(nodes.br!.create(null, null, marksOf(around)));
        return;
      }
      if (tag === "img") {
        const data = /^data:(image\/(?:png|jpeg|gif));base64,([\w+/=\s]+)$/.exec(element.getAttribute("src") ?? "");
        const bytes = data && toBytes(data[2]!.replace(/\s/g, ""));
        const size = bytes && sizeOf(bytes, data[1]!);
        if (!size?.w || !size.h) return;
        const path = `new-${file.pictures.size + 1}.${data![1]!.split("/")[1]}`;
        file.pictures.set(path, { bytes: bytes!, type: data![1]! });
        const w = Math.min(textWidth(file), Number(element.getAttribute("width")) || size.w);
        line.push(nodes.image!.create({ path, w: Math.round(w), h: Math.max(1, Math.round((size.h * w) / size.w)), alt: element.getAttribute("alt") ?? "" }));
        return;
      }
      if (tag === "hr") {
        finish();
        out.push(nodes.paragraph!.create({ ...PARA, border: "bottom:single:6:auto:1" }));
        return;
      }
      if (tag === "table") {
        finish();
        const table = readTable(element as HTMLTableElement, around);
        if (table) out.push(table);
        return;
      }
      const inside: Around = { ...around, run: runFrom(element, around.run, isDocument, file) };
      if (tag === "a") inside.link = element.getAttribute("href") ?? inside.link;
      if (!BLOCK.test(tag)) {
        if (element.style?.whiteSpace?.startsWith("pre") && isDocument) inside.pre = around.pre; // Google Docs says so for all of it
        element.childNodes.forEach((child) => walk(child, inside));
        return;
      }
      finish();
      const align = /text-align:\s*(left|center|right|justify)/i.exec(css)?.[1]?.toLowerCase() ?? element.getAttribute("align")?.toLowerCase();
      if (align) inside.align = align === "left" ? null : align;
      const level = /^h([1-6])$/.exec(tag)?.[1];
      if (level) inside.style = styleId(`Heading ${level}`);
      else if (/MsoTitle/.test(element.className)) inside.style = styleId("Title");
      else if (/MsoSubtitle/.test(element.className)) inside.style = styleId("Subtitle");
      else if (tag === "blockquote") inside.style = styleId("Quote");
      // The style has these already.
      if (level || inside.style !== around.style) inside.run = { ...inside.run, b: around.run.b ?? null, size: null, font: null, color: null };
      if (tag === "pre") Object.assign(inside, { pre: true, run: { ...inside.run, font: "Courier New" } });
      if (tag === "ul" || tag === "ol") {
        const lvl = around.list ? Math.min(8, around.list.lvl + 1) : 0;
        const kind = tag === "ul" ? "bullet" : "number";
        const same = around.list && file.numbering.kind(around.list.num, 0) === kind;
        inside.list = { num: same ? around.list!.num : file.numbering.make(kind), lvl };
      } else if (tag === "li" && !around.list) inside.list = { num: file.numbering.make("bullet"), lvl: 0 };
      const word = /mso-list:\s*(l\d+)\s+level(\d)/i.exec(css);
      if (word) {
        const sign = Array.from(element.querySelectorAll("[style]")).find((one) => /mso-list:\s*Ignore/i.test(one.getAttribute("style")!))?.textContent?.trim() ?? "";
        const kind = /[\p{L}\p{N}]{1,4}[.)]/u.test(sign) ? "number" : "bullet";
        const key = `${word[1]}:${kind}`;
        if (!byWord.has(key)) byWord.set(key, file.numbering.make(kind));
        inside.list = { num: byWord.get(key)!, lvl: Number(word[2]) - 1 };
      }
      const before = out.length;
      element.childNodes.forEach((child) => walk(child, inside));
      from = inside;
      // An empty line of a document is meant.
      finish(tag === "p" && isDocument && out.length === before && !line.length);
    };
    container.childNodes.forEach((child) => walk(child, start));
    finish();
    return out;
  };

  const readTable = (element: HTMLTableElement, around: Around): PMNode | null => {
    const rows = Array.from(element.querySelectorAll("tr")).filter((row) => row.closest("table") === element).map((row) => Array.from(row.children).filter((cell) => /^t[dh]$/.test(cell.localName)) as HTMLTableCellElement[]).filter((cells) => cells.length).slice(0, 2000);
    const columns = Math.min(63, Math.max(0, ...rows.map((cells) => cells.reduce((sum, cell) => sum + (cell.colSpan || 1), 0))));
    if (!columns) return null;
    const width = Math.floor(textWidth(file) / columns);
    const made = rows.map((cells) => nodes.tableRow!.create(null, cells.map((cell) => {
      const colspan = Math.min(columns, cell.colSpan || 1);
      const content = read(cell, { ...around, list: null, run: cell.localName === "th" ? { b: true } : {} });
      const fill = hex(cell.style.backgroundColor || cell.getAttribute("bgcolor") || "");
      return nodes.tableCell!.create({ colspan, rowspan: Math.min(rows.length, cell.rowSpan || 1), colwidth: Array(colspan).fill(width), fill: fill === "#ffffff" ? null : fill }, content.length ? content : nodes.paragraph!.create());
    })));
    return nodes.table!.create({ border: "all" }, made);
  };
  return read(root, { run: {}, link: null, style: null, align: null, list: null, pre: false });
}

function runFrom(element: HTMLElement, around: Partial<RunProps>, isDocument: boolean, file: WordFile): Partial<RunProps> {
  const run = { ...around };
  const { style } = element;
  switch (element.localName) {
    case "b": case "strong": run.b = true; break;
    case "i": case "em": case "cite": run.i = true; break;
    case "u": case "ins": run.u = "single"; break;
    case "s": case "strike": case "del": run.strike = true; break;
    case "sup": run.v = "superscript"; break;
    case "sub": run.v = "subscript"; break;
    case "mark": run.hl = "#ffff00"; break;
    case "code": case "kbd": case "samp": case "tt": run.font = "Courier New"; break;
  }
  if (!style) return run;
  if (style.fontWeight) run.b = style.fontWeight === "bold" || Number(style.fontWeight) >= 600 ? true : null;
  if (style.fontStyle) run.i = style.fontStyle === "italic" ? true : null;
  const line = style.textDecorationLine || style.textDecoration;
  if (/underline/.test(line)) run.u = "single";
  if (/line-through/.test(line)) run.strike = true;
  if (/^(?:super|sub)$/.test(style.verticalAlign)) run.v = style.verticalAlign === "sub" ? "subscript" : "superscript";
  if (!isDocument) return run;
  const base = file.styles.look(null).run;
  const font = style.fontFamily.split(",")[0]!.replace(/["']/g, "").trim();
  if (font && !/^(?:inherit|initial|serif|sans-serif|monospace)$/.test(font)) run.font = font === base.font ? null : font;
  const size = /^([\d.]+)(pt|px)$/.exec(style.fontSize);
  if (size) {
    const points = Math.round(Number(size[1]) * (size[2] === "px" ? 0.75 : 1) * 2) / 2;
    run.size = points === base.size ? null : points;
  }
  if (style.color) run.color = hex(style.color) === "#000000" ? null : hex(style.color);
  const back = hex(style.backgroundColor || "");
  if (back) run.hl = back === "#ffffff" ? null : back;
  return run;
}

/** Text as other programs understand it: with real lists, headings and the colours of the file. */
export function toHtml(content: Fragment, file: WordFile, page: Document = document): DocumentFragment {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K) => page.createElement(tag);
  const inline = (parent: PMNode, into: HTMLElement) => parent.forEach((node) => {
    let piece: Node | null = null;
    if (node.isText) piece = page.createTextNode(node.text!);
    else if (node.type.name === "br") piece = make("br");
    else if (node.type.name === "piece" || node.type.name === "note") piece = page.createTextNode(node.attrs.text ?? "");
    else if (node.type.name === "image") {
      const picture = file.pictureBytes(node.attrs.path);
      if (!picture) return;
      piece = Object.assign(make("img"), { src: `data:${picture.type};base64,${toBase64(picture.bytes)}`, width: node.attrs.w, height: node.attrs.h, alt: node.attrs.alt });
    } else if (node.type.name === "check") piece = page.createTextNode(node.attrs.on ? "☑" : "☐");
    if (!piece || node.marks.some(({ type }) => type.name === "del")) return;
    for (const mark of [...node.marks].reverse()) {
      if (mark.type.name === "link" && mark.attrs.href) {
        const link = make("a");
        link.href = mark.attrs.href;
        link.append(piece);
        piece = link;
      } else if (mark.type.name === "run") {
        const { b, i, u, strike, v, color, hl, font, size } = mark.attrs as RunProps;
        const span = make(v === "superscript" ? "sup" : v === "subscript" ? "sub" : "span");
        if (b !== null) span.style.fontWeight = b ? "bold" : "normal";
        if (i !== null) span.style.fontStyle = i ? "italic" : "normal";
        if ((u && u !== "none") || strike) span.style.textDecoration = `${u && u !== "none" ? "underline" : ""} ${strike ? "line-through" : ""}`.trim();
        if (color && color !== "auto") span.style.color = color;
        if (hl) span.style.backgroundColor = hl;
        if (font) span.style.fontFamily = font;
        if (size) span.style.fontSize = `${size}pt`;
        span.append(piece);
        piece = span;
      }
    }
    into.append(piece);
  });
  const blocks = (from: Fragment, into: DocumentFragment | HTMLElement) => {
    let lists: { element: HTMLElement; tag: string }[] = [];
    from.forEach((node) => {
      const { attrs } = node;
      if (node.isTextblock) {
        const list = file.numbering.of(attrs.style, attrs.num, attrs.lvl);
        const level = file.styles.level(attrs.style);
        const element = make(list ? "li" : level !== null && level < 6 ? (`h${level + 1}` as "h1") : "p");
        if (attrs.align) element.style.textAlign = attrs.align;
        inline(node, element);
        if (!list) {
          lists = [];
          into.append(element);
          return;
        }
        const tag = file.numbering.kind(list.num, list.lvl) === "bullet" ? "ul" : "ol";
        lists = lists.slice(0, list.lvl + 1);
        if (lists[list.lvl] && lists[list.lvl]!.tag !== tag) lists = lists.slice(0, list.lvl);
        while (lists.length <= list.lvl) {
          const next = make(tag);
          (lists.at(-1)?.element.lastElementChild ?? lists.at(-1)?.element ?? into).append(next);
          lists.push({ element: next, tag });
        }
        lists.at(-1)!.element.append(element);
        return;
      }
      lists = [];
      if (node.type.name === "table" || node.type.name === "tableRow" || node.type.name === "tableCell") {
        const element = make(node.type.name === "table" ? "table" : node.type.name === "tableRow" ? "tr" : "td");
        if (element instanceof HTMLTableCellElement) {
          [element.colSpan, element.rowSpan] = [attrs.colspan, attrs.rowspan];
          if (attrs.fill) element.style.backgroundColor = attrs.fill;
          element.style.border = "1px solid #999";
        }
        blocks(node.content, element);
        into.append(element);
      } else if (node.isInline) {
        const holder = make("span");
        inline(node.type.schema.nodes.paragraph!.create(null, node), holder);
        into.append(...Array.from(holder.childNodes));
      } else if (!node.isAtom) blocks(node.content, into);
    });
  };
  const out = page.createDocumentFragment();
  blocks(content, out);
  return out;
}

/** A copy is no longer the element of the file it came from, and a comment or a bookmark is only in one place. */
export function asCopy(slice: Slice, doc: PMNode, file: WordFile): Slice {
  const there = new Set<string>();
  const nameOf = (node: PMNode) => `${node.type.name}:${node.attrs.kind ?? node.attrs.end ?? ""}:${node.attrs.id ?? node.attrs.src}:${node.attrs.src ?? ""}`;
  doc.descendants((node) => void (/^(?:marker|note|section)$/.test(node.type.name) && there.add(nameOf(node))));
  const copy = (content: Fragment): Fragment => {
    const out: PMNode[] = [];
    content.forEach((node) => {
      const name = node.type.name;
      if (node.isText) return void out.push(node);
      if ((name === "marker" || name === "section") && there.has(nameOf(node))) return;
      if (name === "header" || name === "footer") return copy(node.content).forEach((child) => void out.push(child));
      const attrs = { ...node.attrs };
      if (name === "note" && there.has(nameOf(node))) Object.assign(attrs, { src: null, id: file.fresh(), text: attrs.text ?? file.notes[attrs.end ? "end" : "foot"].get(attrs.id)?.text ?? "" });
      if ("base" in attrs || name === "table" || name === "tableRow" || name === "control") attrs.src = null;
      if ("pre" in attrs) attrs.pre = null;
      // A content control is one of a kind.
      if (name === "control") return copy(node.content).forEach((child) => void out.push(child));
      if (name === "table" && !attrs.border) attrs.border = "all";
      out.push(node.type.create(attrs, copy(node.content), node.marks));
    });
    return Fragment.from(out);
  };
  const content = copy(slice.content);
  const depth = (from: "firstChild" | "lastChild", most: number) => {
    let open = 0;
    for (let node = content[from]; node && !node.isLeaf && open < most; node = node[from]) open += 1;
    return open;
  };
  return new Slice(content, depth("firstChild", slice.openStart), depth("lastChild", slice.openEnd));
}

/** The first and the last of these join the text they are put in, when they are nothing but text. So does a single one
 * that goes into a line. */
function sliceOf(blocks: Fragment, inLine = false): Slice {
  if (inLine && blocks.childCount === 1 && blocks.firstChild!.isTextblock) return new Slice(blocks, 1, 1);
  const isPlain = (node: PMNode | null) => Number(node?.type.name === "paragraph" && Object.keys(PARA).every((key) => node.attrs[key] === null) && node.content.size > 0);
  return new Slice(blocks, isPlain(blocks.firstChild), isPlain(blocks.lastChild));
}

let count = 0;
/** `onProblem`: something couldn't be put in. */
export function clipboard(docOf: () => Doc, file: WordFile, onProblem: (text: string) => void): EditorProps {
  let copied: { name: string; slice: Slice } | null = null;
  /** Where what is pasted now comes from. Null: it is only text. */
  let from: "here" | "other" | null = null;
  const pictures = (list: FileList | undefined) => Array.from(list ?? []).filter(({ type }) => type.startsWith("image/"));
  let copies = false;
  /** The document as it is when this goes in: what is dragged leaves its old place, with its comments and bookmarks. */
  const without = (view: EditorView): PMNode => {
    const dragging = view.dragging as { move: boolean; node?: NodeSelection } | null;
    const { tr } = view.state;
    if (!dragging?.move || copies) return tr.doc;
    if (dragging.node) dragging.node.replace(tr);
    else tr.deleteSelection();
    return tr.doc;
  };
  const put = (files: File[], at?: number) => void insertImages(docOf(), files, at).then((problem) => problem && onProblem(problem));
  return {
    handleDOMEvents: {
      drop(_view, event) {
        copies = isMacOS() ? event.altKey : event.ctrlKey;
        return false;
      },
    },
    transformCopied(slice) {
      copied = { name: `${Date.now()}-${(count += 1)}`, slice };
      return slice;
    },
    clipboardSerializer: {
      serializeFragment(fragment: Fragment, options?: { document?: Document }) {
        const out = toHtml(fragment, file, options?.document);
        const page = options?.document ?? document;
        // Only a word to know it by: the clipboard has nothing of the file that other programs could not have.
        if (!out.firstElementChild) out.replaceChildren(Object.assign(page.createElement("span"), { textContent: out.textContent }));
        if (copied) out.firstElementChild!.setAttribute("data-bbmd-copy", copied.name);
        return out;
      },
    } as unknown as EditorProps["clipboardSerializer"],
    clipboardTextSerializer: (slice) => textOf(slice.content),
    transformPastedHTML(html) {
      const here = copied !== null && html.includes(`data-bbmd-copy="${copied.name}"`);
      from = here ? "here" : "other";
      // Where in its document it stood is for that document: a word of a table is not a table here.
      return html.replace(/ data-pm-slice="[^"]*"/g, "");
    },
    clipboardParser: {
      parseSlice: (dom: Node) => sliceOf(Fragment.from(fromHtml(dom as unknown as ParentNode, file, docOf().view.state.schema))),
    } as unknown as EditorProps["clipboardParser"],
    clipboardTextParser(text, $at) {
      const { schema } = docOf().view.state;
      const { paragraph } = schema.nodes;
      const from = $at.parent.type === paragraph ? { ...$at.parent.attrs, src: null, pre: null, brk: null, mark: null, was: null } : PARA;
      const marks = (docOf().view.state.storedMarks ?? $at.marks()).filter(({ type }) => type.name === "run");
      const lines = text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").split("\n");
      return new Slice(Fragment.from(lines.map((line) => paragraph!.create(from, line ? schema.text(line, marks) : null))), 1, 1);
    },
    transformPasted(slice, view: EditorView) {
      // ProseMirror opens a slice as far as it can, and then a heading would only be its text.
      const pasted = asCopy(from === "here" ? copied!.slice : from === "other" ? sliceOf(slice.content, view.state.selection.$from.parent.content.size > 0) : slice, without(view), file);
      from = null;
      // The caret goes on below a table.
      return pasted.content.lastChild?.type.name === "table" && !pasted.openEnd ? new Slice(pasted.content.addToEnd(view.state.schema.nodes.paragraph!.create()), pasted.openStart, 1) : pasted;
    },
    handlePaste(_view, event) {
      const files = pictures(event.clipboardData?.files);
      // Office puts a picture of the text beside the text.
      if (!files.length || event.clipboardData!.getData("text/html").replace(/<[^>]*>/g, "").trim() || event.clipboardData!.getData("text/plain").trim()) return false;
      put(files);
      return true;
    },
    handleDrop(view, event, _slice, moved) {
      const files = moved ? [] : pictures((event as DragEvent).dataTransfer?.files);
      if (!files.length) return false;
      event.preventDefault();
      put(files, view.posAtCoords({ left: (event as DragEvent).clientX, top: (event as DragEvent).clientY })?.pos);
      return true;
    },
  };
}

/** Lines, with a tab between the cells of a row. */
export function textOf(content: Fragment): string {
  const lines: string[] = [];
  const cells = (row: PMNode) => {
    const parts: string[] = [];
    row.forEach((cell) => void parts.push(textOf(cell.content).replace(/\n/g, " ")));
    return parts.join("\t");
  };
  let loose = "";
  const leaf = (node: PMNode) => (node.type.name === "br" ? "\n" : node.type.name === "check" ? (node.attrs.on ? "☑" : "☐") : node.type.name === "piece" ? node.attrs.text : "");
  content.forEach((node) => {
    if (node.isInline) loose += node.isText ? node.text : leaf(node);
    else if (node.isTextblock) lines.push(node.textBetween(0, node.content.size, "", leaf));
    else if (node.type.name === "tableRow") lines.push(cells(node));
    else if (node.type.name === "tableCell") lines.push(textOf(node.content));
    else if (!node.isAtom) lines.push(textOf(node.content));
  });
  return [...(loose ? [loose] : []), ...lines].join("\n");
}
