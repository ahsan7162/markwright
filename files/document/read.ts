// The document of a Word file as nodes of the editor. What the editor doesn't know becomes a piece that shows it and
// holds its source, or a locked block.
import type { Mark, Node as PMNode, Schema } from "@tiptap/pm/model";
import { imageType } from "../office/package";
import { attr, flag, kid, kids, number, points, val, type Part } from "./source";
import { readBorders, readPara } from "./props";
import type { WordFile } from "./word-file";

/** It can't be edited piece by piece. */
class Locked extends Error {}

const POINTS = /^(?:bookmarkStart|bookmarkEnd|commentRangeStart|commentRangeEnd|permStart|permEnd|move(?:From|To)Range(?:Start|End)|customXml\w+Range(?:Start|End))$/;
const SKIPPED = /^(?:pPr|proofErr|lastRenderedPageBreak|smartTagPr|customXmlPr|sdtPr|sdtEndPr)$/;
const EMU_PER_PX = 9525;
const PX = 96 / 72;

const has = (element: Element, name: string) => element.getElementsByTagName(name).length > 0;
const plain = (element: Element) => Array.from(element.getElementsByTagName("*")).map(({ localName, textContent }) => (localName === "t" ? textContent! : localName === "tab" ? "\t" : "")).join("").trim();
/** Fields that begin in it, less those that end. */
const openFields = (element: Element) => Array.from(element.getElementsByTagName("w:fldChar")).reduce((sum, one) => sum + ({ begin: 1, end: -1 }[attr(one, "fldCharType") ?? ""] ?? 0), 0);
const descendant = (element: Element, name: string) => Array.from(element.getElementsByTagName("*")).find(({ localName }) => localName === name) ?? null;

const FIELDS: Record<string, string> = { PAGE: "Page number", NUMPAGES: "Number of pages", SECTIONPAGES: "Pages of the section", DATE: "Date", TIME: "Time", SAVEDATE: "Date saved", CREATEDATE: "Date created", PRINTDATE: "Date printed", REF: "Cross-reference", PAGEREF: "Page of a reference", NOTEREF: "Number of a note", TOC: "Table of contents", SEQ: "Number", HYPERLINK: "Link", AUTHOR: "Author", TITLE: "Title", FILENAME: "File name", MERGEFIELD: "Mail merge field", CITATION: "Citation", BIBLIOGRAPHY: "Bibliography", XE: "Index entry", STYLEREF: "Text of a style", DOCPROPERTY: "Property of the document", FORMTEXT: "Form field", FORMCHECKBOX: "Form checkbox", FORMDROPDOWN: "Form list" };
const fieldLabel = (code: string) => `${FIELDS[code.trim().split(/\s+/)[0]!.toUpperCase()] ?? "Field"}: Word keeps it up to date`;

/** `a/b`, `x^2`: an equation as one line. */
export function equation(element: Element): string {
  const of = (name: string) => {
    const child = kid(element, name);
    return child ? equation(child) : "";
  };
  const group = (text: string) => (text.length > 1 && /[^\w.]/.test(text) ? `(${text})` : text);
  switch (element.localName) {
    case "t": return element.textContent!;
    case "f": return `${group(of("num"))}/${group(of("den"))}`;
    case "sSup": return `${group(of("e"))}^${group(of("sup"))}`;
    case "sSub": return `${group(of("e"))}_${group(of("sub"))}`;
    case "sSubSup": return `${group(of("e"))}_${group(of("sub"))}^${group(of("sup"))}`;
    case "rad": return `${of("deg")}√${group(of("e")) || "()"}`;
    case "nary": return `${kid(kid(element, "naryPr"), "chr")?.getAttribute("m:val") ?? "∫"}${of("sub") && `_${group(of("sub"))}`}${of("sup") && `^${group(of("sup"))}`} ${of("e")}`;
    case "d": {
      const pr = kid(element, "dPr");
      return `${kid(pr, "begChr")?.getAttribute("m:val") ?? "("}${kids(element).filter(({ localName }) => localName === "e").map(equation).join(", ")}${kid(pr, "endChr")?.getAttribute("m:val") ?? ")"}`;
    }
    case "oMathPara": return kids(element).map(equation).filter(Boolean).join("; ");
    default: return kids(element).map(equation).join("");
  }
}

function sectionLabel(section: Element): string {
  const type = { continuous: "same page", evenPage: "even page", oddPage: "odd page", nextColumn: "next column" }[val(section, "type") ?? ""] ?? "next page";
  const size = kid(section, "pgSz");
  return `Section break: ${type}${attr(size, "orient") === "landscape" ? ", the part above lies on its side" : ""}`;
}

export function readDocument(file: WordFile, schema: Schema): PMNode {
  const { nodes, marks } = schema;
  const { theme } = file;

  // Text and what stands in it.

  class Inline {
    out: PMNode[] = [];
    private field: { depth: number; xml: string; code: string; text: string; shows: boolean; mark: Mark | null; around: readonly Mark[] } | null = null;
    constructor(private readonly part: Part) {}
    get open() {
      return this.field !== null;
    }

    walk(parent: Element, around: readonly Mark[]) {
      for (const child of kids(parent)) {
        const name = child.localName;
        if (this.field && name !== "r") {
          if (SKIPPED.test(name)) continue;
          if (openFields(child) !== 0) throw new Locked();
          this.field.xml += this.part.slice(child);
          if (this.field.shows) this.field.text += plain(child);
          continue;
        }
        if (child.prefix === "w" && name === "r") this.run(child, around);
        else if (SKIPPED.test(name)) continue;
        else if (child.prefix === "m") this.piece(child, "equation", equation(child), "Equation", around);
        else if (POINTS.test(name)) this.point(child, name, around);
        else if (name === "hyperlink") {
          const id = child.getAttribute("r:id");
          const rel = file.pack.rel(this.part.path, id);
          this.inside(child, [...around, marks.link!.create({ src: this.add(child), href: rel?.external ? rel.target : "", anchor: attr(child, "anchor") ?? "" })]);
        } else if (name === "ins" || name === "moveTo" || name === "del" || name === "moveFrom") {
          this.inside(child, [...around, marks[name === "ins" || name === "moveTo" ? "ins" : "del"]!.create({ src: this.add(child), who: attr(child, "author") ?? "Someone", when: attr(child, "date") ?? "" })]);
        } else if (name === "sdt") this.control(child, around);
        else if (name === "smartTag" || name === "customXml" || name === "dir" || name === "bdo") this.inside(child, [...around, marks.wrap!.create({ src: this.add(child) })]);
        else if (name === "fldSimple") this.piece(child, "field", plain(child), fieldLabel(attr(child, "instr") ?? ""), around, this.markOf(child));
        else this.piece(child, "other", plain(child), "Part of the document that can't be edited here", around);
      }
    }
    private add = (element: Element) => file.add({ part: this.part, element });
    private markOf = (element: Element) => file.runMark(schema, this.part, element.getElementsByTagName("w:rPr")[0] ?? null);
    private inside(element: Element, around: readonly Mark[]) {
      const before = this.out.length;
      this.walk(element, around);
      if (this.field) throw new Locked();
      // Nothing in it would hold it.
      if (this.out.length === before) this.piece(element, "hidden", "", "", around.slice(0, -1));
    }
    private push(node: PMNode, around: readonly Mark[], run: Mark | null = null) {
      let set: readonly Mark[] = around.reduce<readonly Mark[]>((all, mark) => mark.addToSet(all), []);
      if (run) set = run.addToSet(set);
      this.out.push(node.mark(set));
    }
    private piece(element: Element, kind: string, text: string, label: string, around: readonly Mark[], run: Mark | null = null, size: { w: number; h: number } | null = null, inRun = false) {
      const src = file.add({ part: this.part, element, xml: this.part.slice(element), inRun });
      this.push(nodes.piece!.create({ src, kind, text, label, ...size }), around, run);
    }
    private point(element: Element, name: string, around: readonly Mark[]) {
      const kind = name === "commentRangeStart" ? "start" : name === "commentRangeEnd" ? "end" : name.startsWith("move") ? "move" : "other";
      this.push(nodes.marker!.create({ src: file.add({ part: this.part, element, xml: this.part.slice(element) }), kind, id: attr(element, "id") }), around);
    }
    private control(element: Element, around: readonly Mark[]) {
      const pr = kid(element, "sdtPr");
      const content = kid(element, "sdtContent");
      const box = kid(pr, "checkbox");
      if (box) {
        const on = /^(?:1|true)$/.test(kid(box, "checked")?.getAttribute("w14:val") ?? "");
        const src = file.add({ part: this.part, element, xml: this.part.slice(element) });
        return this.push(nodes.check!.create({ src, on }), around, this.markOf(element));
      }
      const label = val(pr, "alias") ?? val(pr, "tag") ?? "";
      if (!content || flag(pr, "showingPlcHdr") || ["dropDownList", "comboBox", "date", "picture", "docPartObj", "docPartList", "citation", "bibliography"].some((name) => kid(pr, name))) return this.piece(element, "field", plain(element), `${label || "Form field"}: it can be changed in Word`, around, this.markOf(element));
      this.inside(content, [...around, marks.wrap!.create({ src: this.add(element), label: label || "Form field" })]);
    }

    private run(element: Element, around: readonly Mark[]) {
      const rPr = kid(element, "rPr");
      const mark = file.runMark(schema, this.part, rPr);
      const add = (node: PMNode) => this.push(node, around, mark);
      for (const child of kids(element)) {
        const name = child.localName;
        if (child === rPr || name === "lastRenderedPageBreak") continue;
        const kind = name === "fldChar" ? attr(child, "fldCharType") : null;
        if (this.field || kind === "begin") {
          this.field ??= { depth: 0, xml: "", code: "", text: "", shows: false, mark: null, around };
          const { field } = this;
          field.xml += `<w:r>${rPr ? this.part.slice(rPr) : ""}${this.part.slice(child)}</w:r>`;
          if (kind === "begin") field.depth += 1;
          else if (kind === "separate") field.shows ||= field.depth === 1;
          else if (kind === "end") field.depth -= 1;
          else if (name === "instrText" && field.depth === 1) field.code += child.textContent;
          else if (field.shows && name !== "instrText") {
            field.text += name === "t" ? child.textContent : name === "tab" ? "\t" : "";
            field.mark ??= mark;
          }
          if (field.depth === 0) {
            this.field = null;
            const src = file.add({ part: this.part, xml: field.xml });
            this.push(nodes.piece!.create({ src, kind: "field", text: field.text, label: fieldLabel(field.code) }), field.around, field.mark);
          }
          continue;
        }
        if (child.prefix === "mc") {
          this.drawn(child, add, around, mark);
          continue;
        }
        switch (name) {
          case "t": case "delText": {
            const text = child.textContent!.replace(/[\n\r]/g, " ");
            const shown = child.getAttribute("xml:space") === "preserve" ? text : text.replace(/^[ \t]+|[ \t]+$/g, "");
            if (shown) add(schema.text(shown));
            break;
          }
          case "tab": add(schema.text("\t")); break;
          case "noBreakHyphen": add(schema.text("\u2011")); break;
          case "softHyphen": add(schema.text("\u00ad")); break;
          case "cr": add(nodes.br!.create()); break;
          case "br": {
            const type = attr(child, "type");
            // `w:clear` says where the text goes on beside a picture.
            if (attr(child, "clear")) this.piece(child, "break", "\n", "", around, mark, null, true);
            else add(type === "page" || type === "column" ? nodes.pageBreak!.create({ column: type === "column" }) : nodes.br!.create());
            break;
          }
          case "drawing": case "pict": case "object": this.drawn(child, add, around, mark); break;
          case "footnoteReference": case "endnoteReference": {
            const src = file.add({ part: this.part, element: child, xml: this.part.slice(child), inRun: true });
            add(nodes.note!.create({ src, id: attr(child, "id"), end: name === "endnoteReference" }));
            break;
          }
          case "commentReference": add(nodes.marker!.create({ src: file.add({ part: this.part, element: child, xml: this.part.slice(child), inRun: true }), kind: "ref", id: attr(child, "id") })); break;
          case "sym": {
            const code = parseInt(attr(child, "char") ?? "", 16);
            this.piece(child, "sign", Number.isNaN(code) ? "□" : signOfFont(code), "Special character", around, mark, null, true);
            break;
          }
          case "ptab": this.piece(child, "other", "\t", "", around, mark, null, true); break;
          case "fldChar": case "instrText": case "delInstrText": throw new Locked();
          default: this.piece(child, "hidden", "", "", around, mark, null, true);
        }
      }
    }

    /** A picture that can be edited, or anything else that is drawn. */
    private drawn(element: Element, add: (node: PMNode) => void, around: readonly Mark[], mark: Mark | null) {
      const frame = descendant(element, "inline") ?? descendant(element, "anchor");
      const extent = kid(frame, "extent");
      const px = (name: string) => Math.max(1, Math.round((number(extent?.getAttribute(name)) ?? 0) / EMU_PER_PX));
      const size = extent ? { w: px("cx"), h: px("cy") } : null;
      const data = descendant(element, "graphicData")?.getAttribute("uri") ?? "";
      const id = descendant(element, "blip")?.getAttribute("r:embed") ?? descendant(element, "imagedata")?.getAttribute("r:id") ?? null;
      const path = file.pack.rel(this.part.path, id)?.target ?? null;
      const one = element.getElementsByTagName("pic:pic").length === 1 || element.localName === "pict";
      const text = Array.from(element.getElementsByTagName("w:txbxContent")).slice(0, 1).map(plain).join("");
      if (one && path && file.pack.has(path) && imageType(path) && !text) {
        const crop = descendant(element, "srcRect");
        const edges = ["t", "r", "b", "l"].map((side) => (number(crop?.getAttribute(side)) ?? 0) / 1000);
        const style = /width:([\d.]+)pt;[^"]*height:([\d.]+)pt/.exec(descendant(element, "shape")?.getAttribute("style") ?? "");
        const src = file.add({ part: this.part, element, xml: this.part.slice(element), inRun: true });
        const shown = size ?? { w: Math.round(Number(style?.[1] ?? 150) * PX), h: Math.round(Number(style?.[2] ?? 100) * PX) };
        return add(nodes.image!.create({ src, path, ...shown, alt: kid(frame, "docPr")?.getAttribute("descr") ?? "", float: this.float(frame), crop: edges.some(Boolean) ? edges.map((edge) => `${edge}%`).join(" ") : null, fixed: element.localName !== "drawing" }));
      }
      const label = data.endsWith("/chart") ? "Chart" : data.endsWith("/diagram") ? "Diagram" : one || id ? "Picture that can't be shown here" : element.localName === "object" ? "Object of another program" : "Shape";
      this.piece(element, "drawing", text, label, around, mark, size, true);
    }
    private float(frame: Element | null): string | null {
      if (frame?.localName !== "anchor") return null;
      const place = kid(frame, "positionH");
      const side = kid(place, "align")?.textContent;
      if (kid(frame, "wrapTopAndBottom") || side === "center") return "center";
      if (side === "left" || side === "right") return side;
      const from = (number(kid(place, "posOffset")?.textContent) ?? 0) / EMU_PER_PX / PX + (attr(place, "relativeFrom") === "page" ? 0 : file.page.left);
      return from > file.page.width * 0.45 ? "right" : "left";
    }
  }

  function paragraph(element: Element, part: Part, pre: number | null): PMNode {
    const inline = new Inline(part);
    inline.walk(element, []);
    if (inline.open) throw new Locked();
    const src = file.add({ part, element });
    const node = nodes.paragraph!.create({ src, base: src, pre, ...readPara(kid(element, "pPr"), theme) }, inline.out);
    file.entries[src]!.node = node;
    return node;
  }

  function locked(elements: Element[], part: Part, pre: number | null, label: string): PMNode {
    const xml = elements.map(part.slice).join("");
    const src = file.add({ part, xml });
    // To look at: each paragraph as far as it can be read.
    file.entries[src]!.body = elements.flatMap((element) => (element.localName === "p" ? [element] : Array.from(element.getElementsByTagName("w:p")))).slice(0, 400).map((p) => nodes.paragraph!.create(readPara(kid(p, "pPr"), theme), plain(p) ? schema.text(plain(p)) : null));
    return nodes.locked!.create({ src, pre, label });
  }

  function table(element: Element, part: Part, pre: number | null): PMNode {
    const pr = kid(element, "tblPr");
    const widths = kids(kid(element, "tblGrid")).map((column) => Math.round((points(attr(column, "w")) ?? 0) * PX));
    const rows: { element: Element; pre: number | null; cells: { attrs: Record<string, unknown>; content: PMNode[]; at: number }[]; width: number }[] = [];
    /** The cell that goes on below, by column. */
    const down = new Map<number, Record<string, unknown>>();
    let before = "";
    for (const row of kids(element)) {
      if (POINTS.test(row.localName)) {
        before += part.slice(row);
        continue;
      }
      if (row === pr || row.localName === "tblGrid") continue;
      if (row.localName !== "tr") throw new Locked();
      const trPr = kid(row, "trPr");
      const cells: (typeof rows)[number]["cells"] = [];
      let at = 0;
      const gap = (span: number) => {
        if (span > 0) cells.push({ attrs: { gap: true, colspan: span }, content: [nodes.paragraph!.create()], at });
        at += span;
      };
      gap(number(val(trPr, "gridBefore")) ?? 0);
      const going = new Map<number, Record<string, unknown>>();
      for (const cell of kids(row)) {
        if (cell.localName === "trPr" || cell.localName === "tblPrEx") continue;
        if (cell.localName !== "tc") throw new Locked();
        const tcPr = kid(cell, "tcPr");
        if (kid(tcPr, "hMerge") || kid(tcPr, "cellIns") || kid(tcPr, "cellDel") || kid(tcPr, "cellMerge")) throw new Locked();
        const span = Math.max(1, number(val(tcPr, "gridSpan")) ?? 1);
        const merge = kid(tcPr, "vMerge");
        const src = file.add({ part, element: cell });
        const above = down.get(at);
        if (merge && (attr(merge, "val") ?? "continue") === "continue" && above?.colspan === span) {
          above.rowspan = (above.rowspan as number) + 1;
          above.under = `${above.under as string}${above.under ? "," : ""}${src}`;
          going.set(at, above);
        } else {
          const attrs = { src, base: src, colspan: span, rowspan: 1, under: "", fill: theme.of(kid(tcPr, "shd"), "fill"), valign: val(tcPr, "vAlign"), border: readBorders(kid(tcPr, "tcBorders"), theme) };
          cells.push({ attrs, content: blocks(cell, part), at });
          if (merge) going.set(at, attrs);
        }
        at += span;
      }
      down.clear();
      going.forEach((attrs, column) => down.set(column, attrs));
      if (!cells.length) throw new Locked(); // all of it is covered from above
      rows.push({ element: row, pre: before ? file.add({ part, xml: before }) : null, cells, width: at });
      before = "";
    }
    const width = Math.max(0, ...rows.map((row) => row.width));
    if (!width || width > 200) throw new Locked();
    const known = widths.length >= width && widths.every(Boolean);
    const made = rows.map((row) => {
      const missing = width - row.width;
      if (missing) row.cells.push({ attrs: { gap: true, colspan: missing }, content: [nodes.paragraph!.create()], at: width - missing });
      const cells = row.cells.map(({ attrs, content, at }) => {
        const node = nodes.tableCell!.create({ ...attrs, colwidth: known ? widths.slice(at, at + (attrs.colspan as number)) : null }, content);
        const entry = file.entry((attrs.src as number | undefined) ?? null);
        if (entry) entry.node = node;
        return node;
      });
      const src = file.add({ part, element: row.element });
      const trPr = kid(row.element, "trPr");
      const node = nodes.tableRow!.create({ src, pre: row.pre, head: flag(trPr, "tblHeader") ?? false, height: points(val(trPr, "trHeight")) }, cells);
      file.entries[src]!.node = node;
      return node;
    });
    const style = val(pr, "tblStyle") ?? [...file.styles.all.values()].find((one) => one.type === "table" && attr(one.element, "default") === "1")?.id ?? null;
    const look = kid(pr, "tblLook");
    const bits = parseInt(attr(look, "val") ?? "0", 16);
    const on = (name: string, bit: number) => (attr(look, name) === null ? (bits & bit) !== 0 : /^(?:1|true|on)$/.test(attr(look, name)!));
    const parts = [on("firstRow", 0x20) && "fr", on("lastRow", 0x40) && "lr", on("firstColumn", 0x80) && "fc", on("lastColumn", 0x100) && "lc", !on("noHBand", 0x200) && "hb"].filter(Boolean).join(" ");
    const src = file.add({ part, element });
    const node = nodes.table!.create({ src, pre, style, look: parts, align: { center: "center", right: "right", end: "right" }[val(pr, "jc") ?? ""] ?? null, left: points(attr(kid(pr, "tblInd"), "w")) }, made);
    file.entries[src]!.node = node;
    return node;
  }

  const hasFields = new Map<Part, boolean>();
  function blocks(parent: Element, part: Part): PMNode[] {
    if (!hasFields.has(part)) hasFields.set(part, part.text.includes("<w:fldChar"));
    const fields = hasFields.get(part)!;
    const out: PMNode[] = [];
    const children = kids(parent);
    let before = "";
    /** What stands before the next block. */
    const pre = () => {
      const id = before ? file.add({ part, xml: before }) : null;
      before = "";
      return id;
    };
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i]!;
      const name = child.localName;
      if (POINTS.test(name)) {
        before += part.slice(child);
        continue;
      }
      if (/^(?:sectPr|tcPr|proofErr|sdtPr|sdtEndPr|customXmlPr)$/.test(name)) continue;
      if (name === "p") {
        // A field can go on for many paragraphs, such as a table of contents: they belong together.
        let open = fields ? openFields(child) : 0;
        let last = i;
        while (open > 0 && last + 1 < children.length && children[last + 1]!.localName !== "sectPr") open += openFields(children[(last += 1)]!);
        if (last > i && open <= 0) {
          const label = /TOC/.test(descendant(child, "instrText")?.textContent ?? "") ? "Table of contents" : "Field over many paragraphs";
          out.push(locked(children.slice(i, last + 1), part, pre(), label));
          i = last;
          continue;
        }
        const at = pre();
        try {
          out.push(paragraph(child, part, at));
        } catch (cause) {
          if (!(cause instanceof Locked)) throw cause;
          out.push(locked([child], part, at, "Paragraph"));
          continue; // its section, if any, stays in it
        }
        const section = kid(kid(child, "pPr"), "sectPr");
        if (section) out.push(nodes.section!.create({ src: file.add({ part, element: section, xml: part.slice(section) }), label: sectionLabel(section) }));
      } else if (name === "tbl") {
        const at = pre();
        try {
          out.push(table(child, part, at));
        } catch (cause) {
          if (!(cause instanceof Locked)) throw cause;
          out.push(locked([child], part, at, "Table"));
        }
      } else if (name === "sdt" || name === "customXml") {
        const pr = kid(child, "sdtPr");
        const content = name === "sdt" ? kid(child, "sdtContent") : child;
        const gallery = val(kid(pr, "docPartObj"), "docPartGallery");
        const inner = kids(content);
        const at = pre();
        if (gallery === "Table of Contents" || !inner.some((one) => /^(?:p|tbl|sdt)$/.test(one.localName)) || inner.some((one) => /^(?:tr|tc|r)$/.test(one.localName)) || (fields && openFields(child) !== 0) || flag(pr, "showingPlcHdr") || has(child, "w:sectPr")) {
          out.push(locked([child], part, at, gallery ?? val(pr, "alias") ?? "Content control"));
          continue;
        }
        const src = file.add({ part, element: child });
        const node = nodes.control!.create({ src, pre: at, label: val(pr, "alias") ?? val(pr, "tag") ?? "" }, blocks(content!, part));
        file.entries[src]!.node = node;
        out.push(node);
      } else {
        out.push(locked([child], part, pre(), child.prefix === "m" ? `Equation: ${equation(child)}` : name === "altChunk" ? "Part from another file" : "Part of the document that can't be edited here"));
      }
    }
    if (!out.length) out.push(nodes.paragraph!.create());
    return out;
  }

  function edge(name: "header" | "footer"): PMNode[] {
    const refs = kids(file.section).filter(({ localName }) => localName === `${name}Reference`);
    const first = flag(file.section, "titlePg") ? refs.find((ref) => attr(ref, "type") === "first") : undefined;
    const ref = first ?? refs.find((one) => attr(one, "type") === "default");
    const path = file.pack.rel(file.main.path, ref?.getAttribute("r:id") ?? null)?.target;
    if (!path || !file.pack.has(path)) return [];
    const part = file.part(path);
    const src = file.add({ part, element: part.root });
    const node = nodes[name]!.create({ src, label: `${name === "header" ? "Header" : "Footer"}${first ? " of the first page" : ""}` }, blocks(part.root, part));
    file.entries[src]!.node = node;
    return [node];
  }

  return nodes.doc!.create(null, [...edge("header"), ...blocks(file.body, file.main), ...edge("footer")]);
}

const signOfFont = (code: number) => ({ 0xf0fc: "✓", 0xf0fb: "✗", 0xf0fe: "☑", 0xf0a8: "☐", 0xf0b7: "•", 0xf0a7: "▪", 0xf0e0: "→", 0xf0d8: "➢", 0xf04a: "☺" })[code] ?? (code >= 0xf000 && code <= 0xf0ff ? "□" : String.fromCodePoint(code));
