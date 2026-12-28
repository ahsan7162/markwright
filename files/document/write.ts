// The Word file with the edits in it. A save starts from the file as it was opened, and depends only on what the editor
// shows: so an undo takes everything back, also a picture or a list. A block nobody changed is written as it was.
import type { Mark, Node as PMNode } from "@tiptap/pm/model";
import { TableMap } from "@tiptap/pm/tables";
import { OfficePackage, REL } from "../office/package";
import { attr, esc, kid, kids, Part, val, withAttr } from "./source";
import { patch, writeBorders, writePara, writeRun, type ParaProps, type RunProps } from "./props";
import type { Entry, WordFile } from "./word-file";

const POINTS = /^(?:bookmarkStart|bookmarkEnd|commentRangeStart|commentRangeEnd|permStart|permEnd|move(?:From|To)Range(?:Start|End)|customXml\w+Range(?:Start|End))$/;
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml";
const EMU_PER_PX = 9525;
/** Twentieths of a point. */
const TWIPS_PER_PX = 15;
const W14 = "http://schemas.microsoft.com/office/word/2010/wordml";

/** What stands behind the last block of an element. */
function tailOf(parent: Element, part: Part): string {
  let tail = "";
  for (const child of kids(parent).reverse()) {
    if (POINTS.test(child.localName)) tail = part.slice(child) + tail;
    else if (child.localName !== "sectPr" && child.localName !== "proofErr") break;
  }
  return tail;
}
/** The widths of the columns, in pixels. Null: one isn't known. */
export function columnsOf(table: PMNode): number[] | null {
  const map = TableMap.get(table);
  const widths: number[] = Array(map.width).fill(0);
  for (let row = 0; row < map.height; row += 1) {
    for (let column = 0; column < map.width; column += 1) {
      if (widths[column]) continue;
      const at = map.map[row * map.width + column]!;
      const known = table.nodeAt(at)!.attrs.colwidth as number[] | null;
      widths[column] = known?.[column - map.colCount(at)] ?? 0;
    }
  }
  return widths.every(Boolean) ? widths : null;
}

class Writer {
  /** The part that is being written. */
  part: Part;
  private readonly taken = new Set<number>();
  constructor(private readonly file: WordFile, private readonly cache: WeakMap<PMNode, string>, /** Goes into the first section. */ readonly edges: { xml: string }) {
    this.part = file.main;
  }
  private entry = (id: unknown): Entry | null => this.file.entry(id as number | null);
  /** The element a node is, for the first node that says so. */
  private own(id: number | null): Entry | null {
    if (id === null || this.taken.has(id)) return null;
    this.taken.add(id);
    return this.entry(id);
  }

  blocks(parent: PMNode, skip: (node: PMNode) => boolean = () => false): string {
    const out: string[] = [];
    for (let i = 0; i < parent.childCount; i += 1) {
      const node = parent.child(i);
      if (skip(node)) continue;
      const next = i + 1 < parent.childCount ? parent.child(i + 1) : null;
      const section = next?.type.name === "section" ? this.section(this.entry(next.attrs.src)) : "";
      if (node.type.name === "section") {
        const above = i > 0 ? parent.child(i - 1).type.name : "";
        if (above !== "paragraph") out.push(`<w:p><w:pPr>${this.section(this.entry(node.attrs.src))}</w:pPr></w:p>`);
      } else out.push(this.block(node, section));
    }
    // A cell and a header end with a paragraph, or Word calls the file damaged.
    const last = parent.lastChild;
    if (parent.type.name !== "doc" && parent.type.name !== "control" && last?.type.name !== "paragraph" && !/<\/w:p>$|<w:p\/>$/.test(out.at(-1) ?? "")) out.push("<w:p/>");
    return out.join("");
  }
  section(entry: Entry | null, last = this.file.section): string {
    if (!entry) return "";
    if (!this.edges.xml || entry.element !== last) return entry.xml;
    return this.part.open(entry.element!) + this.edges.xml + kids(entry.element).map(this.part.slice).join("") + "</w:sectPr>";
  }

  private block(node: PMNode, section: string): string {
    const kept = section ? undefined : this.cache.get(node);
    if (kept !== undefined) return kept;
    const before = this.entry(node.attrs.pre)?.xml ?? "";
    const entry = node.type.name === "locked" ? this.entry(node.attrs.src) : this.own(node.attrs.src);
    const same = entry?.node && entry.part === this.part && node.eq(entry.node);
    const type = node.type.name;
    let xml: string;
    if (type === "locked") xml = entry?.xml ?? "";
    else if (type === "paragraph") {
      const old = same ? kid(kid(entry.element, "pPr"), "sectPr") : null;
      xml = same && (old ? entry.part.slice(old) : "") === section ? entry.part.slice(entry.element!) : this.paragraph(node, entry, section);
    } else if (same) xml = entry.part.slice(entry.element!);
    else if (type === "table") xml = this.table(node, entry);
    else {
      const element = entry?.element ?? null;
      const content = element?.localName === "sdt" ? kid(element, "sdtContent") : element;
      const inside = this.blocks(node) + (content ? tailOf(content, entry!.part) : "");
      const [start, end] = element ? this.around(entry!, false) : ["", ""];
      xml = start + inside + end;
    }
    if (!section) this.cache.set(node, before + xml);
    return before + xml;
  }
  /** What stands around the content of a content control and the like. `again`: it was written before. */
  private around({ element, part }: Entry, again: boolean): [string, string] {
    const content = element!.localName === "sdt" ? kid(element, "sdtContent") : null;
    const head = kids(element).filter((child) => /^(?:sdtPr|sdtEndPr|smartTagPr|customXmlPr)$/.test(child.localName)).map(part.slice).join("");
    return [part.open(element!) + (again ? head.replace(/<w:id\b[^>]*\/>/, "") : head) + (content ? part.open(content) : ""), `${content ? `</${content.tagName}>` : ""}</${element!.tagName}>`];
  }

  private paragraph(node: PMNode, entry: Entry | null, section: string): string {
    const base = this.entry(node.attrs.base);
    const pPr = writePara(node.attrs as ParaProps, base?.part ?? null, kid(base?.element, "pPr"), this.file.theme, section);
    const inside = pPr + this.inline(node);
    const open = entry?.element ? entry.part.open(entry.element) : "<w:p>";
    return inside ? `${open}${inside}</w:p>` : open.replace(/>$/, "/>");
  }

  private inline(parent: PMNode): string {
    let out = "";
    const open: { mark: Mark; end: string }[] = [];
    let run: { mark: Mark | null; xml: string } | null = null;
    const flush = () => {
      if (run?.xml) out += `<w:r>${this.rPr(run.mark)}${run.xml}</w:r>`;
      run = null;
    };
    parent.forEach((node) => {
      const around = node.marks.filter(({ type }) => type.name !== "run");
      let same = 0;
      while (same < open.length && same < around.length && open[same]!.mark.eq(around[same]!)) same += 1;
      if (same < open.length || same < around.length) flush();
      while (open.length > same) out += open.pop()!.end;
      for (const mark of around.slice(same)) {
        const [start, end] = this.wrapper(mark);
        out += start;
        open.push({ mark, end });
      }
      const mark = node.marks.find(({ type }) => type.name === "run") ?? null;
      const [xml, inRun] = this.leaf(node, around.some(({ type, attrs }) => type.name === "del" && this.entry(attrs.src)?.element?.localName !== "moveFrom"));
      if (!inRun) {
        flush();
        out += xml;
        return;
      }
      if (run && run.mark !== mark && !(run.mark && mark && run.mark.eq(mark))) flush();
      run ??= { mark, xml: "" };
      run.xml += xml;
    });
    flush();
    while (open.length) out += open.pop()!.end;
    return out;
  }
  private rPr(mark: Mark | null): string {
    if (!mark) return "";
    const source = this.entry(mark.attrs.rpr);
    return writeRun(mark.attrs as RunProps, source?.part ?? null, source?.element ?? null, this.file.theme);
  }
  private wrapper(mark: Mark): [string, string] {
    const { src, href, anchor } = mark.attrs;
    const entry = this.entry(src);
    if (mark.type.name === "link") {
      if (entry?.element && entry.part === this.part) {
        const rel = this.file.pack.rel(this.part.path, entry.element.getAttribute("r:id"));
        if ((rel?.external ? rel.target : "") === href && (attr(entry.element, "anchor") ?? "") === anchor) return [entry.part.open(entry.element), "</w:hyperlink>"];
      }
      return [href ? `<w:hyperlink${this.part.relations} r:id="${this.rel("hyperlink", href)}" w:history="1">` : `<w:hyperlink w:anchor="${esc(anchor)}" w:history="1">`, "</w:hyperlink>"];
    }
    if (!entry?.element) return ["", ""];
    if (mark.type.name === "wrap") return this.around(entry, this.own(src) === null);
    return [entry.part.open(entry.element), `</${entry.element.tagName}>`];
  }
  /** It gets its real id at the end of the save (`settle`), since a block may be written in one save and kept for the next. */
  private rel = (type: "hyperlink" | "image", target: string) => esc(`markwright:${type}:${target}`);

  /** The XML of a text or a piece, and whether it belongs into a run. */
  private leaf(node: PMNode, deleted: boolean): [string, boolean] {
    if (node.isText) {
      const tag = deleted ? "w:delText" : "w:t";
      return [node.text!.split(/([\t\u2011\u00ad])/).map((text) => (text === "\t" ? "<w:tab/>" : text === "\u2011" ? "<w:noBreakHyphen/>" : text === "\u00ad" ? "<w:softHyphen/>" : text ? `<${tag} xml:space="preserve">${esc(text)}</${tag}>` : "")).join(""), true];
    }
    const { attrs } = node;
    const entry = this.entry(attrs.src);
    const own = entry && (entry.part === this.part || !/\sr:\w+=/.test(entry.xml)) ? entry : null;
    switch (node.type.name) {
      case "br": return ["<w:br/>", true];
      case "pageBreak": return [`<w:br w:type="${attrs.column ? "column" : "page"}"/>`, true];
      case "image": return [this.image(node, own), true];
      case "note": return [own && attr(own.element, "id") === attrs.id ? own.xml : `<w:${attrs.end ? "endnote" : "footnote"}Reference w:id="${esc(String(attrs.id))}"/>`, true];
      case "marker":
        if (own) return [own.xml, attrs.kind === "ref"];
        return attrs.kind === "ref" ? [`<w:commentReference w:id="${esc(String(attrs.id))}"/>`, true] : [`<w:commentRange${attrs.kind === "start" ? "Start" : "End"} w:id="${esc(String(attrs.id))}"/>`, false];
      case "check": return [this.check(own, attrs.on as boolean), false];
      default: return own ? [own.xml, own.inRun ?? false] : [attrs.text ? `<w:t xml:space="preserve">${esc(attrs.text)}</w:t>` : "", true];
    }
  }
  private check(entry: Entry | null, on: boolean): string {
    const signs = { on: "\u2612", off: "\u2610" };
    if (!entry) return `<w:sdt><w:sdtPr><w14:checkbox xmlns:w14="${W14}"><w14:checked w14:val="${on ? 1 : 0}"/><w14:checkedState w14:val="2612" w14:font="MS Gothic"/><w14:uncheckedState w14:val="2610" w14:font="MS Gothic"/></w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:rPr><w:rFonts w:ascii="MS Gothic" w:eastAsia="MS Gothic" w:hAnsi="MS Gothic" w:hint="eastAsia"/></w:rPr><w:t>${on ? signs.on : signs.off}</w:t></w:r></w:sdtContent></w:sdt>`;
    const box = kid(kid(entry.element, "sdtPr"), "checkbox")!;
    const checked = kid(box, "checked");
    const was = /^(?:1|true)$/.test(checked?.getAttribute("w14:val") ?? "");
    if (was === on) return entry.xml;
    const sign = (state: string, other: string) => {
      const code = parseInt(kid(box, state)?.getAttribute("w14:val") ?? "", 16);
      return Number.isNaN(code) ? other : String.fromCodePoint(code);
    };
    const xml = checked ? entry.xml.replace(/<w14:checked\b[^>]*>/, (tag) => withAttr(tag, "w14:val", on ? "1" : "0")) : entry.xml.replace(/<w14:checkbox[^>]*?\/?>/, (tag) => `${tag.replace(/\s*\/>$/, ">")}<w14:checked w14:val="${on ? 1 : 0}"/>${tag.endsWith("/>") ? "</w14:checkbox>" : ""}`);
    const now = esc(on ? sign("checkedState", signs.on) : sign("uncheckedState", signs.off));
    return xml.replace(/(<w:sdtContent\b[\s\S]*?<w:t\b[^>]*>)[^<]*/, (_, before: string) => before + now);
  }
  private image(node: PMNode, entry: Entry | null): string {
    const { path, w, h, alt, fixed } = node.attrs;
    const old = entry?.element;
    if (old) {
      const frame = Array.from(old.getElementsByTagName("*")).find(({ localName }) => localName === "inline" || localName === "anchor");
      const extent = kid(frame, "extent");
      const same = (name: string, size: number) => Math.max(1, Math.round(Number(extent?.getAttribute(name) ?? 0) / EMU_PER_PX)) === size;
      let { xml } = entry;
      if (fixed || !extent) return xml;
      if (!same("cx", w) || !same("cy", h)) {
        const sized = (tag: string) => withAttr(withAttr(tag, "cx", String(Math.round(w * EMU_PER_PX))), "cy", String(Math.round(h * EMU_PER_PX)));
        xml = xml.replace(/<wp:extent\b[^>]*>/, sized).replace(/(<a:xfrm\b[\s\S]*?)(<a:ext\b[^>]*>)/, (_, before: string, tag: string) => before + sized(tag)).replace(/<wp14:sizeRel[HV][\s\S]*?<\/wp14:sizeRel[HV]>/g, "");
      }
      if (alt !== (kid(frame, "docPr")?.getAttribute("descr") ?? "")) xml = xml.replace(/<wp:docPr\b[^>]*>/, (tag) => withAttr(tag, "descr", alt));
      return xml;
    }
    const id = this.file.drawing();
    const [cx, cy] = [Math.round(w * EMU_PER_PX), Math.round(h * EMU_PER_PX)];
    return `<w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}" descr="${esc(alt)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip${this.part.relations} r:embed="${this.rel("image", path)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`;
  }

  private table(node: PMNode, entry: Entry | null): string {
    const element = entry?.element ?? null;
    const old = entry?.node ?? null;
    const part = entry?.part ?? null;
    const { style, border, align } = node.attrs;
    const widths = columnsOf(node);
    const before = old ? columnsOf(old) : null;
    const oldPr = kid(element, "tblPr");
    const line = (side: string) => `${side}:${border === "none" ? "nil" : "single"}:4:auto:0`;
    const changes: Record<string, string> = {};
    if (!element) Object.assign(changes, { tblStyle: style ? `<w:tblStyle w:val="${esc(style)}"/>` : "", tblW: '<w:tblW w:w="0" w:type="auto"/>', tblLook: '<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>' });
    if (border && border !== old?.attrs.border) changes.tblBorders = writeBorders(["top", "left", "bottom", "right", "insideH", "insideV"].map(line).join("|"), "tblBorders");
    if (align !== (old?.attrs.align ?? null)) changes.jc = align ? `<w:jc w:val="${align}"/>` : "";
    const known = widths !== null && (before === null || widths.join() !== before.join());
    const total = widths?.reduce((sum, width) => sum + width, 0) ?? 0;
    // A width of its own would win over the columns.
    if (known && element && /^(?:dxa|pct)$/.test(attr(kid(oldPr, "tblW"), "type") ?? "")) changes.tblW = `<w:tblW w:w="${total * TWIPS_PER_PX}" w:type="dxa"/>`;
    const grid = kid(element, "tblGrid");
    const columns = known || !grid ? `<w:tblGrid>${(widths ?? Array<number>(TableMap.get(node).width).fill(0)).map((width) => (width ? `<w:gridCol w:w="${width * TWIPS_PER_PX}"/>` : "<w:gridCol/>")).join("")}</w:tblGrid>` : part!.slice(grid);
    const pr = Object.keys(changes).length || !oldPr ? patch(part, oldPr, "tblPr", changes) || "<w:tblPr/>" : part!.slice(oldPr);
    let rows = "";
    const map = TableMap.get(node);
    for (let row = 0; row < map.height; row += 1) rows += this.row(node, map, row);
    return `${element ? part!.open(element) : "<w:tbl>"}${pr}${columns}${rows}${element ? tailOf(element, part!) : ""}</w:tbl>`;
  }

  private row(table: PMNode, map: TableMap, index: number): string {
    const node = table.child(index);
    const entry = this.own(node.attrs.src);
    const element = entry?.element ?? null;
    /** What stands in this row, from left to right. `under`: a cell from above goes on here. */
    const places: { cell: PMNode; under: Entry | null; goes: boolean }[] = [];
    for (let column = 0; column < map.width; ) {
      const at = map.map[index * map.width + column]!;
      const cell = table.nodeAt(at)!;
      const top = map.findCell(at).top;
      const goes = top < index;
      const id = goes && cell.attrs.under ? (cell.attrs.under as string).split(",")[index - top - 1] : undefined;
      places.push({ cell, goes, under: id === undefined ? null : this.entry(Number(id)) });
      column += cell.attrs.colspan as number;
    }
    const before = this.entry(node.attrs.pre)?.xml ?? "";
    const isGap = ({ cell, goes }: (typeof places)[number]) => !goes && cell.attrs.gap && !cell.textContent && cell.childCount === 1;
    const cells = places.filter((place) => !isGap(place));
    if (entry?.node && entry.part === this.part && node.eq(entry.node) && cells.length === kids(element).filter(({ localName }) => localName === "tc").length && cells.every(({ goes, under }) => !goes || under?.element?.parentElement === element)) return before + entry.part.slice(element!);
    const span = (list: typeof places) => list.reduce((sum, { cell }) => sum + (cell.attrs.colspan as number), 0);
    const first = places.findIndex((place) => !isGap(place));
    const lead = first < 0 ? 0 : span(places.slice(0, first));
    const last = places.length - 1 - [...places].reverse().findIndex((place) => !isGap(place));
    const trail = span(places.slice(last + 1));
    const trPr = kid(element, "trPr");
    const changes: Record<string, string> = {};
    if (String(lead) !== (val(trPr, "gridBefore") ?? "0")) Object.assign(changes, { wBefore: "", gridBefore: lead ? `<w:gridBefore w:val="${lead}"/>` : "" });
    if (String(trail) !== (val(trPr, "gridAfter") ?? "0")) Object.assign(changes, { wAfter: "", gridAfter: trail ? `<w:gridAfter w:val="${trail}"/>` : "" });
    if (node.attrs.head !== (entry?.node?.attrs.head ?? false)) changes.tblHeader = node.attrs.head ? "<w:tblHeader/>" : "";
    const pr = Object.keys(changes).length || !trPr ? patch(entry?.part ?? null, trPr, "trPr", changes) : entry!.part.slice(trPr);
    const extra = kid(element, "tblPrEx");
    const inside = places.map((place, i) => (isGap(place) && (i < first || i > last) ? "" : place.goes ? this.under(place.cell, place.under) : this.cell(place.cell))).join("");
    return `${before}${element ? entry!.part.open(element) : "<w:tr>"}${extra ? entry!.part.slice(extra) : ""}${pr}${inside}</w:tr>`;
  }
  private width = (cell: PMNode) => {
    const widths = cell.attrs.colwidth as number[] | null;
    return widths ? `<w:tcW w:w="${widths.reduce((sum, width) => sum + width, 0) * TWIPS_PER_PX}" w:type="dxa"/>` : '<w:tcW w:w="0" w:type="auto"/>';
  };
  private under(cell: PMNode, entry: Entry | null): string {
    const spans = cell.attrs.colspan > 1 ? `<w:gridSpan w:val="${cell.attrs.colspan}"/>` : "";
    if (entry?.element && entry.part === this.part && (val(kid(entry.element, "tcPr"), "gridSpan") ?? "1") === String(cell.attrs.colspan)) return entry.part.slice(entry.element);
    return `<w:tc><w:tcPr>${this.width(cell)}${spans}<w:vMerge/></w:tcPr><w:p/></w:tc>`;
  }
  private cell(node: PMNode): string {
    const entry = this.own(node.attrs.src);
    if (entry?.node && entry.part === this.part && node.eq(entry.node)) return entry.part.slice(entry.element!);
    const base = this.entry(node.attrs.base);
    const old = base?.node?.attrs;
    const { colspan, rowspan, fill, valign, border } = node.attrs;
    const tcPr = kid(base?.element, "tcPr");
    const changes: Record<string, string> = { gridSpan: colspan > 1 ? `<w:gridSpan w:val="${colspan}"/>` : "", vMerge: rowspan > 1 ? '<w:vMerge w:val="restart"/>' : "" };
    if (!tcPr || String(old?.colwidth) !== String(node.attrs.colwidth)) changes.tcW = this.width(node);
    if (fill !== (old?.fill ?? null)) changes.shd = fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill.slice(1).toUpperCase()}"/>` : "";
    if (valign !== (old?.valign ?? null)) changes.vAlign = valign ? `<w:vAlign w:val="${esc(valign)}"/>` : "";
    if (border !== (old?.border ?? null)) changes.tcBorders = writeBorders(border, "tcBorders");
    const tail = entry?.element ? tailOf(entry.element, entry.part) : "";
    return `${entry?.element ? entry.part.open(entry.element) : "<w:tc>"}${patch(base?.part ?? null, tcPr, "tcPr", changes)}${this.blocks(node)}${tail}</w:tc>`;
  }
}

/** A bookmark or a comment that lost one of its ends with the text around it gets it back at the other one. */
function repaired(text: string, original: string): string {
  const ends = (xml: string) => {
    const found = new Map<string, { start: boolean; end: boolean }>();
    for (const [, kind, which, id] of xml.matchAll(/<w:(bookmark|commentRange|perm|moveFromRange|moveToRange)(Start|End)\b[^>]*?w:id="([^"]*)"/g)) {
      const key = `${kind}:${id}`;
      const both = found.get(key) ?? { start: false, end: false };
      both[which === "Start" ? "start" : "end"] = true;
      found.set(key, both);
    }
    return found;
  };
  const now = ends(text);
  const lost = [...now].filter(([, { start, end }]) => start !== end);
  if (!lost.length) return text;
  const before = ends(original);
  for (const [key, { start }] of lost) {
    const was = before.get(key);
    if (was && was.start !== was.end) continue;
    const [kind, id] = key.split(/:(.*)/) as [string, string];
    const tag = new RegExp(`<w:${kind}${start ? "Start" : "End"}\\b[^>]*?w:id="${id.replace(/[^\w-]/g, "\\$&")}"[^>]*?/>`);
    text = start ? text.replace(tag, (all) => `${all}<w:${kind}End w:id="${id}"/>`) : kind === "bookmark" || kind.startsWith("move") ? text.replace(tag, "") : text.replace(tag, (all) => `<w:${kind}Start w:id="${id}"/>${all}`);
  }
  return text;
}

export function writeDocument(file: WordFile, doc: PMNode, original: PMNode, cache: WeakMap<PMNode, string>): string {
  if (doc.eq(original)) return file.text;
  const pack = new OfficePackage(file.text);
  const main = file.main.path;
  const folder = main.split("/").slice(0, -1).join("/");
  const inFolder = (name: string) => (folder ? `${folder}/${name}` : name);
  const edges = { xml: "" };
  const writer = new Writer(file, cache, edges);

  /** The links and pictures in it get their ids. */
  const settle = (path: string, xml: string) => {
    const given = new Map<string, string>();
    return xml.replace(/"markwright:(hyperlink|image):([^"]*)"/g, (_, type: string, text: string) => {
      const target = text.replace(/&(amp|lt|gt|quot);/g, (__, name: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"' })[name]!);
      const key = `${type}:${target}`;
      if (!given.has(key)) {
        const picture = file.pictures.get(target);
        given.set(key, type === "hyperlink" ? pack.addRel(path, `${REL}/hyperlink`, target, true) : pack.addRel(path, `${REL}/image`, picture ? pack.addImage(folder, picture.bytes, picture.type) : target));
      }
      return `"${given.get(key)!}"`;
    });
  };
  const declared = (xml: string) => xml.replace(/^(<\?xml[^>]*?encoding=["'])[^"']*/, "$1UTF-8");

  doc.forEach((node) => {
    const name = node.type.name;
    if (name !== "header" && name !== "footer") return;
    const entry = file.entry(node.attrs.src);
    if (entry?.node && node.eq(entry.node)) return;
    if (entry) {
      writer.part = entry.part;
      const { root } = entry.part;
      pack.set(entry.part.path, declared(settle(entry.part.path, entry.part.before(root) + writer.blocks(node) + tailOf(root, entry.part) + entry.part.after(root))));
    } else {
      const path = pack.free(inFolder(name), ".xml");
      const tag = name === "header" ? "w:hdr" : "w:ftr";
      writer.part = new Part(path, `<${tag} xmlns:w="${file.styles.namespace}"/>`);
      pack.add(path, "", `${TYPE}.${name}+xml`);
      pack.set(path, `${XML}<${tag} xmlns:w="${file.styles.namespace}">${settle(path, writer.blocks(node))}</${tag}>`);
      const type = val(file.section, "titlePg") !== null || kid(file.section, "titlePg") ? "first" : "default";
      edges.xml += `<w:${name}Reference${file.main.relations} w:type="${type}" r:id="${pack.addRel(main, `${REL}/${name}`, path)}"/>`;
    }
  });
  writer.part = file.main;
  const end = kids(file.body).reverse().find(({ localName }) => localName === "sectPr") ?? null;
  const last = end ? writer.section({ part: file.main, element: end, xml: file.main.slice(end), node: null }) : edges.xml && `<w:sectPr>${edges.xml}</w:sectPr>`;
  const blocks = writer.blocks(doc, (node) => node.type.name === "header" || node.type.name === "footer");
  let text = declared(settle(main, file.main.before(file.body) + blocks + tailOf(file.body, file.main) + last + file.main.after(file.body)));
  text = repaired(text, file.main.text);
  pack.set(main, text);

  // The parts beside it: only what the document uses, so a list that was undone is not in the file.
  const lists = new Set<string>();
  const styles = new Set<string>();
  const notes = { foot: new Map<string, string>(), end: new Map<string, string>() };
  const comments = new Map<string, { text: string; when: string }>();
  doc.descendants((node) => {
    const { attrs } = node;
    if (node.type.name === "paragraph") {
      if (attrs.num) lists.add(attrs.num);
      if (attrs.style) styles.add(attrs.style);
    } else if (node.type.name === "note" && attrs.text !== null) notes[attrs.end ? "end" : "foot"].set(attrs.id, attrs.text);
    else if (node.type.name === "marker" && attrs.kind === "ref" && attrs.text !== null) comments.set(attrs.id, { text: attrs.text, when: attrs.when });
  });
  const add = (path: string | null, name: string, type: string, xml: string) => {
    if (path) return pack.set(path, xml);
    const made = pack.free(inFolder(name), ".xml");
    pack.add(made, xml, `${TYPE}.${type}+xml`);
    pack.addRel(main, `${REL}/${type}`, made);
  };
  const numbering = file.numbering.write(lists);
  if (numbering) add(file.numberingPart?.path ?? null, "numbering", "numbering", numbering);
  const made = [...styles].flatMap((id) => file.styles.all.get(id)?.made ?? []);
  if (made.length) {
    const path = file.pathOf("styles");
    const xml = path ? pack.text(path) : "";
    add(path, "styles", "styles", path ? declared(xml.replace(/<\/w:styles>\s*$|<w:styles([^>]*)\/>\s*$/, (_, open?: string) => (open === undefined ? `${made.join("")}</w:styles>` : `<w:styles${open}>${made.join("")}</w:styles>`))) : `${XML}<w:styles xmlns:w="${file.styles.namespace}">${made.join("")}</w:styles>`);
  }
  for (const [kind, type] of [["foot", "footnotes"], ["end", "endnotes"]] as const) if (notes[kind].size) add(file.pathOf(type), type, type, notesPart(file, type, notes[kind]));
  writeComments(file, pack, text, comments, add);
  return pack.save();
}

const words = (text: string) => text.split("\n").map((line) => `<w:t xml:space="preserve">${esc(line)}</w:t>`).join("<w:br/>");

function notesPart(file: WordFile, type: "footnotes" | "endnotes", changed: ReadonlyMap<string, string>): string {
  const one = type.slice(0, -1);
  const path = file.pathOf(type);
  const note = (id: string, text: string) => `<w:${one} w:id="${esc(id)}"><w:p><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:${one}Ref/></w:r><w:r><w:t xml:space="preserve"> </w:t>${words(text)}</w:r></w:p></w:${one}>`;
  if (!path) {
    const line = (kind: string, id: number) => `<w:${one} w:type="${kind}" w:id="${id}"><w:p><w:r><w:${kind}/></w:r></w:p></w:${one}>`;
    return `${XML}<w:${type} xmlns:w="${file.styles.namespace}">${line("separator", -1)}${line("continuationSeparator", 0)}${[...changed].map(([id, text]) => note(id, text)).join("")}</w:${type}>`;
  }
  const part = file.part(path);
  const left = new Map(changed);
  const body = kids(part.root).map((element) => {
    const id = attr(element, "id") ?? "";
    const text = left.get(id);
    if (text === undefined) return part.slice(element);
    left.delete(id);
    // Its number and the look of its paragraph stay.
    const paragraph = kid(element, "p")!;
    const runs = kids(paragraph).filter(({ localName }) => localName === "r");
    const number = runs.find((run) => kid(run, `${one}Ref`));
    const rPr = kid(runs.find((run) => run !== number && kid(run, "t")), "rPr");
    const pPr = kid(paragraph, "pPr");
    return `${part.open(element)}${part.open(paragraph)}${pPr ? part.slice(pPr) : ""}${number ? part.slice(number) : ""}<w:r>${rPr ? part.slice(rPr) : ""}<w:t xml:space="preserve"> </w:t>${words(text)}</w:r></w:p></w:${one}>`;
  }).join("");
  return part.before(part.root) + body + [...left].map(([id, text]) => note(id, text)).join("") + part.after(part.root);
}

/** New comments, and none whose place in the text was deleted here. */
function writeComments(file: WordFile, pack: OfficePackage, text: string, made: ReadonlyMap<string, { text: string; when: string }>, add: (path: string | null, name: string, type: string, xml: string) => void) {
  const placed = (xml: string) => new Set(Array.from(xml.matchAll(/<w:commentReference\b[^>]*?w:id="([^"]*)"/g), ([, id]) => id!));
  const path = file.pathOf("comments");
  const now = placed(text);
  const gone = path ? [...placed(file.main.text)].filter((id) => !now.has(id)) : [];
  if (!made.size && !gone.length) return;
  const fresh = [...made].map(([id, comment]) => `<w:comment w:id="${esc(id)}" w:author="Markwright" w:date="${esc(comment.when)}" w:initials="M">${comment.text.split("\n").map((line) => `<w:p><w:r><w:t xml:space="preserve">${esc(line)}</w:t></w:r></w:p>`).join("")}</w:comment>`).join("");
  if (!path) return add(null, "comments", "comments", `${XML}<w:comments xmlns:w="${file.styles.namespace}">${fresh}</w:comments>`);
  const part = file.part(path);
  const paras = new Set<string>();
  const kept = kids(part.root).filter((comment) => {
    if (!gone.includes(attr(comment, "id") ?? "")) return true;
    for (const p of Array.from(comment.getElementsByTagName("w:p"))) paras.add(p.getAttribute("w14:paraId") ?? "");
    return false;
  });
  pack.set(path, part.before(part.root) + kept.map(part.slice).join("") + fresh + part.after(part.root));
  // The parts that say more about each comment.
  for (const type of ["commentsExtended", "commentsIds"]) {
    const more = gone.length ? file.pathOf(type) : null;
    if (more) pack.set(more, pack.text(more).replace(/<(w15:commentEx|w16cid:commentId)\b[^>]*\/>/g, (tag) => (paras.has(/:paraId="([^"]*)"/.exec(tag)?.[1] ?? "\0") ? "" : tag)));
  }
}
