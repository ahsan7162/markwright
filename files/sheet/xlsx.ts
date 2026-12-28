// Reads an Excel file into a book, and writes a book back into it. Rows nobody changed are copied as text, sheets
// nobody changed not even that, and what Markwright doesn't know stays in the file.
import { EMU_PER_PX, OfficePackage, parseXml, PX_PER_PT, REL, xmlText } from "../office/package";
import { serialOf } from "./format";
import { fromFile, toFile } from "./formula";
import { cellsOf, CellError, emptySheet, isEmpty, keyOf, placeOf, rowAt, toBlocks, type Book, type Cell, type Cells, type Change, type ChartSpec, type ColInfo, type Comment, type CondRule, type Drawing, type Filter, type FilterRule, type Link, type Name, type Row, type RowInfo, type Scalar, type Sheet, type Table, type TestOp, type Validation } from "./model";
import { cellName, colIndex, colName, moveFormula, parseRange, parseRanges, quoteSheet, rangeName, rangesText, renameSheet, shiftFormula, shiftRange, type Range, type Shift } from "./refs";
import { isOn, kid, kids, MAIN, Styles } from "./styles";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export const unescapeXml = (text: string) =>
  text.includes("&") || text.includes("_x")
    ? text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, code?: string, hex?: string, name?: string) => (name ? (ENTITIES[name] ?? all) : String.fromCodePoint(Math.min(0x10ffff, code ? Number(code) : parseInt(hex!, 16))))).replace(/_x([0-9a-f]{4})_/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    : text;
export const escapeXml = (text: string) =>
  text.replace(/[&<>"]/g, (sign) => (sign === "&" ? "&amp;" : sign === "<" ? "&lt;" : sign === ">" ? "&gt;" : "&quot;")).replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, (sign) => `_x${sign.charCodeAt(0).toString(16).padStart(4, "0")}_`);

/** The text of `<si>` or `<is>`, without how it is said in Japanese. */
const richText = (xml: string) => [...xml.replace(/<rPh\b[^]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([^]*?)<\/t>/g)].map((match) => unescapeXml(match[1]!)).join("");

/** Characters of the usual font to px. */
const widthPx = (width: number) => Math.trunc(((256 * width + Math.trunc(128 / 7)) / 256) * 7);
const pxWidth = (px: number) => Math.round((px / 7) * 256) / 256;
const ptPx = (points: number) => Math.round(points * PX_PER_PT);

const ORDER = "sheetPr dimension sheetViews sheetFormatPr cols sheetData sheetCalcPr sheetProtection protectedRanges scenarios autoFilter sortState dataConsolidate customSheetViews mergeCells phoneticPr conditionalFormatting dataValidations hyperlinks printOptions pageMargins pageSetup headerFooter rowBreaks colBreaks customProperties cellWatches ignoredErrors smartTags drawing legacyDrawing legacyDrawingHF drawingHF picture oleObjects controls webPublishItems tableParts extLst".split(" ");

interface Shell {
  /** The part around its rows. */
  before: string;
  after: string;
  /** As it was read. */
  sheet: Sheet;
  hasShared: boolean;
}

export class XlsxFile {
  readonly styles: Styles;
  /** As it is on disk. */
  readonly book: Book;
  private readonly pack: OfficePackage;
  private readonly main: string;
  private readonly shells = new Map<string, Shell>();
  private readonly strings: string[] = [];
  private readonly texts: (string | undefined)[] = [];
  private last: { book: Book; text: string } | null = null;
  private drawingIds = 0;

  constructor(private readonly base64: string) {
    this.pack = new OfficePackage(base64);
    this.main = this.pack.main();
    const rels = this.pack.rels(this.main);
    const part = (type: string) => {
      const path = rels.find((rel) => rel.type.endsWith(`/${type}`) && !rel.external)?.target;
      return path && this.pack.has(path) ? path : null;
    };
    const root = this.pack.xml(this.main).documentElement;
    if (root.localName !== "workbook") throw new Error("it isn't a workbook.");
    const [theme, styles, strings] = [part("theme"), part("styles"), part("sharedStrings")];
    this.styles = new Styles(styles && this.pack.text(styles), theme ? this.pack.xml(theme) : null);
    if (strings) this.strings = splitStrings(plainNames(this.pack.text(strings)));
    const date1904 = root.querySelector("workbookPr")?.getAttribute("date1904") ?? kid(root, "workbookPr")?.getAttribute("date1904");
    const is1904 = date1904 === "1" || date1904 === "true";
    const sheets: Sheet[] = [];
    for (const one of kids(kid(root, "sheets"))) {
      const rel = this.pack.rel(this.main, one.getAttributeNS(REL, "id") ?? one.getAttribute("r:id"));
      const name = one.getAttribute("name") ?? `Sheet${sheets.length + 1}`;
      const state = one.getAttribute("state");
      if (!rel || !this.pack.has(rel.target)) continue;
      // A chart on a sheet of its own stays in the file, but isn't shown.
      if (!rel.type.endsWith("/worksheet")) continue;
      sheets.push(this.readSheet(rel.target, name, state === "hidden" || state === "veryHidden", is1904));
    }
    if (!sheets.length) throw new Error("it has no sheets.");
    const byIndex = kids(kid(root, "sheets")).map((one) => sheets.find(({ name }) => name === one.getAttribute("name"))?.id ?? null);
    const names: Name[] = kids(kid(root, "definedNames")).map((one) => ({
      name: one.getAttribute("name") ?? "",
      formula: fromFile(one.textContent ?? ""),
      sheet: one.hasAttribute("localSheetId") ? (byIndex[Number(one.getAttribute("localSheetId"))] ?? null) : null,
      hidden: isOn(one, "hidden") && one.hasAttribute("hidden"),
    }));
    this.book = { sheets, names, date1904: is1904, log: [] };
  }
  /** The sheet that was in front. */
  get active(): number {
    const view = kid(kid(this.pack.xml(this.main).documentElement, "bookViews"), "workbookView");
    const name = kids(kid(this.pack.xml(this.main).documentElement, "sheets"))[Number(view?.getAttribute("activeTab") ?? 0)]?.getAttribute("name");
    const { sheets } = this.book;
    return (sheets.find((sheet) => sheet.name === name && !sheet.hidden) ?? sheets.find(({ hidden }) => !hidden) ?? sheets[0]!).id;
  }
  bytes = (path: string) => this.pack.bytes(path);
  xml = (path: string) => this.pack.xml(path);
  text = (index: number): string => (this.texts[index] ??= richText(this.strings[index] ?? ""));

  private readSheet(path: string, name: string, hidden: boolean, date1904: boolean): Sheet {
    const text = plainNames(this.pack.text(path));
    const open = /<sheetData\b[^>]*?(\/)?>/.exec(text);
    if (!open) throw new Error(`the sheet “${name}” is damaged.`);
    const from = open.index + open[0].length;
    const to = open[1] ? from : text.lastIndexOf("</sheetData>");
    if (to < 0) throw new Error(`the sheet “${name}” is damaged.`);
    const [before, after] = [text.slice(0, open.index), text.slice(open[1] ? to : to + 12)];
    const root = parseXml(`${before}<sheetData/>${after}`).documentElement;
    const shared = new Map<string, { row: number; col: number; formula: string }>();
    const hasShared = text.includes('t="shared"');
    const read = (row: Row) => this.readCells(row, shared, date1904);

    const list: (Row | undefined)[] = [];
    const rows = new Map<number, RowInfo>();
    let cols = 0;
    let next = 0;
    for (let at = text.indexOf("<row", from); at >= 0 && at < to; ) {
      const close = text.indexOf(">", at);
      const single = text[close - 1] === "/";
      const end = single ? close + 1 : text.indexOf("</row>", close) + 6;
      if (close < 0 || end < 6) throw new Error(`the sheet “${name}” is damaged.`);
      const tag = text.slice(at, close);
      const index = numberIn(tag, ' r="');
      const row = index === null ? next : index - 1;
      if (row < 0 || row > 1_048_575) throw new Error(`the sheet “${name}” is damaged.`);
      const raw = text.slice(at, end);
      if (tag.length > 14 && /\b(?:ht|hidden|customFormat)=/.test(tag)) {
        const height = numberIn(tag, ' ht="');
        const info: RowInfo = { ...(height === null ? {} : { height: ptPx(height) }), ...(/\bhidden="(?:1|true)"/.test(tag) ? { hidden: true } : {}), ...(/\bcustomHeight="(?:1|true)"/.test(tag) ? { custom: true } : {}), ...(/\bcustomFormat="(?:1|true)"/.test(tag) ? { style: numberIn(tag, ' s="') ?? 0 } : {}) };
        if (Object.keys(info).length) rows.set(row, info);
      }
      list[row] = { raw, at: row, cells: null, read };
      if (!single) {
        const last = raw.lastIndexOf("<c ");
        const match = last < 0 ? null : /\sr="([A-Z]+)/.exec(raw.slice(last, last + 60));
        const width = match ? colIndex(match[1]!) + 1 : last < 0 ? 0 : raw.split("<c ").length - 1;
        if (width > cols) cols = width;
        if (hasShared && raw.includes('t="shared"')) {
          for (const found of raw.matchAll(/<c\b[^>]*?\sr="([A-Z]+)\d+"[^>]*><f\b([^>]*\bt="shared"[^>]*)>([^<]+)<\/f>/g)) shared.set(/\bsi="(\d+)"/.exec(found[2]!)?.[1] ?? "", { row, col: colIndex(found[1]!), formula: fromFile(unescapeXml(found[3]!)) });
        }
      }
      next = row + 1;
      at = text.indexOf("<row", end);
    }
    for (let i = 0; i < list.length; i += 1) if (!(i in list)) list[i] = undefined;

    const format = kid(root, "sheetFormatPr");
    const defaultWidth = format?.hasAttribute("defaultColWidth") ? widthPx(Number(format.getAttribute("defaultColWidth"))) : format?.hasAttribute("baseColWidth") ? widthPx(Number(format.getAttribute("baseColWidth"))) + 5 : 64;
    const columns = new Map<number, ColInfo>();
    for (const one of kids(kid(root, "cols"))) {
      const [min, max] = [Number(one.getAttribute("min")), Number(one.getAttribute("max"))];
      const style = Number(one.getAttribute("style") ?? 0);
      const info: ColInfo = { ...(one.hasAttribute("width") ? { width: widthPx(Number(one.getAttribute("width"))) } : {}), ...(isOn(one, "hidden") && one.hasAttribute("hidden") ? { hidden: true } : {}), ...(style ? { style } : {}) };
      for (let col = min - 1; col < Math.min(max, 16_384); col += 1) columns.set(col, info);
    }
    const view = kid(kid(root, "sheetViews"), "sheetView");
    const pane = kid(view, "pane");
    const frozen = pane && /^frozen/.test(pane.getAttribute("state") ?? "") ? { rows: Math.round(Number(pane.getAttribute("ySplit") ?? 0)), cols: Math.round(Number(pane.getAttribute("xSplit") ?? 0)) } : { rows: 0, cols: 0 };
    const zoom = Number(view?.getAttribute("zoomScale") ?? 100) / 100;
    const rels = this.pack.rels(path);
    const relOf = (id: string | null) => rels.find((rel) => rel.id === id);
    const links = new Map<number, Link>();
    for (const one of kids(kid(root, "hyperlinks"))) {
      const range = parseRange(one.getAttribute("ref") ?? "");
      const rel = relOf(one.getAttributeNS(REL, "id"));
      const place = one.getAttribute("location");
      const url = (rel?.target ?? "") + (place ? `#${place}` : "");
      if (range && url) for (let row = range.r1; row <= Math.min(range.r2, range.r1 + 999); row += 1) for (let col = range.c1; col <= Math.min(range.c2, range.c1 + 99); col += 1) links.set(keyOf(row, col), { url, ...(one.getAttribute("tooltip") ? { tip: one.getAttribute("tooltip")! } : {}) });
    }
    const drawing = rels.find(({ type }) => type.endsWith("/drawing"));
    const sheet: Sheet = {
      ...emptySheet(name),
      color: this.styles.color(kid(kid(root, "sheetPr"), "tabColor")),
      hidden,
      blocks: toBlocks(list),
      rowCount: list.length,
      colCount: cols,
      rows,
      cols: columns,
      defaultHeight: format?.hasAttribute("defaultRowHeight") ? ptPx(Number(format.getAttribute("defaultRowHeight"))) : 20,
      defaultWidth,
      merges: kids(kid(root, "mergeCells")).flatMap((one) => parseRange(one.getAttribute("ref") ?? "") ?? []),
      frozen,
      gridlines: !/^(0|false)$/.test(view?.getAttribute("showGridLines") ?? "1"),
      zoom: zoom >= 0.1 && zoom <= 4 ? zoom : 1,
      filter: readFilter(kid(root, "autoFilter")),
      conditions: this.readConditions(root),
      validations: readValidations(root),
      comments: this.readComments(path),
      links,
      tables: rels.filter(({ type, target }) => type.endsWith("/table") && this.pack.has(target)).map(({ target }) => readTable(target, this.pack.xml(target).documentElement)),
      path,
      protected: kid(root, "sheetProtection") !== null && isOn(kid(root, "sheetProtection"), "sheet") && kid(root, "sheetProtection")!.hasAttribute("sheet"),
      fixed: rels.some(({ type }) => type.endsWith("/pivotTable")) ? "This sheet has a pivot table, which only Excel can move." : undefined,
    };
    const whole = drawing && this.pack.has(drawing.target) ? { ...sheet, drawings: this.readDrawings(drawing.target, sheet) } : sheet;
    if (text.includes('t="array"')) this.readArrays(whole);
    this.shells.set(path, { before, after, sheet: whole, hasShared });
    return whole;
  }

  private readCells(row: Row, shared: Map<string, { row: number; col: number; formula: string }>, date1904: boolean): Cells {
    const cells: (Cell | undefined)[] = [];
    const raw = row.raw!;
    const rule = /<c\b([^>]*?)(?:\/>|>([^]*?)<\/c>)/g;
    let next = 0;
    for (let match = rule.exec(raw); match; match = rule.exec(raw)) {
      const [all, attributes, inside = ""] = match as unknown as [string, string, string?];
      let [col, style, type, keep] = [next, 0, "n", ""];
      for (const attribute of attributes.matchAll(/([\w:]+)="([^"]*)"/g)) {
        const [text, name, value] = attribute as unknown as [string, string, string];
        if (name === "r") col = colIndex(value.replace(/\d+$/, ""));
        else if (name === "s") style = Number(value);
        else if (name === "t") type = value;
        else keep += ` ${text}`;
      }
      next = col + 1;
      if (col < 0 || col >= 16_384) continue;
      while (cells.length < col) cells.push(undefined);
      let formula: string | undefined;
      let size: [number, number] | undefined;
      const f = inside.includes("<f") ? /<f\b([^>]*?)(?:\/>|>([^]*?)<\/f>)/.exec(inside) : null;
      if (f) {
        const kind = /\bt="(\w+)"/.exec(f[1]!)?.[1];
        if (f[2]) formula = fromFile(unescapeXml(f[2]));
        if (kind === "shared" && !formula) {
          const from = shared.get(/\bsi="(\d+)"/.exec(f[1]!)?.[1] ?? "");
          if (from) formula = moveFormula(from.formula, row.at - from.row, col - from.col);
        } else if (kind === "array") {
          const range = parseRange(/\bref="([^"]*)"/.exec(f[1]!)?.[1] ?? "");
          if (range) size = [range.r2 - range.r1 + 1, range.c2 - range.c1 + 1];
        } else if (kind === "dataTable") formula = undefined;
      }
      let value: Scalar = null;
      let rich: string | undefined;
      if (type === "inlineStr") {
        const is = /<is>([^]*)<\/is>/.exec(inside)?.[1] ?? "";
        value = richText(is);
        if (/<r[ >]/.test(is)) rich = is;
      } else {
        const v = /<v(?:\s[^>]*)?>([^]*?)<\/v>/.exec(inside)?.[1];
        if (v !== undefined && !(v === "" && type !== "str")) {
          if (type === "s") {
            value = this.text(Number(v));
            const item = this.strings[Number(v)];
            if (item && /<r[ >]/.test(item)) rich = item;
          } else if (type === "str") value = unescapeXml(v);
          else if (type === "b") value = v === "1" || v === "true";
          else if (type === "e") value = CellError.of(v);
          else if (type === "d") {
            const [, y, m, d, h = 0, min = 0, s = 0] = /^(\d+)-(\d+)-(\d+)(?:T(\d+):(\d+):([\d.]+))?/.exec(v) ?? [];
            value = y ? serialOf(Number(y), Number(m), Number(d), Number(h), Number(min), Number(s), date1904) : v;
          } else value = Number.isFinite(Number(v)) ? Number(v) : v;
        }
      }
      cells[col] = { v: value, s: style, raw: all, ...(formula === undefined ? {} : { f: formula }), ...(size && size[0] * size[1] > 1 ? { size } : {}), ...(rich ? { rich } : {}), ...(keep ? { keep } : {}) };
    }
    return cells;
  }
  /** Marks the cells that a formula beside them fills. */
  private readArrays(sheet: Sheet) {
    for (let i = 0; i < sheet.rowCount; i += 1) {
      const row = rowAt(sheet, i);
      if (!row?.raw?.includes('t="array"')) continue;
      cellsOf(row).forEach((cell, col) => {
        if (!cell?.size) return;
        for (let r = 0; r < Math.min(cell.size[0], 100_000); r += 1) {
          const there = rowAt(sheet, i + r);
          if (!there) continue;
          const cells = [...cellsOf(there)];
          for (let c = 0; c < cell.size[1]; c += 1) if ((r || c) && cells[col + c] && cells[col + c]!.f === undefined) cells[col + c] = { ...cells[col + c]!, up: [r, c] };
          there.cells = cells;
        }
      });
    }
  }

  private readConditions(root: Element): CondRule[] {
    return kids(root, "conditionalFormatting").flatMap((block) => {
      const ranges = parseRanges(block.getAttribute("sqref") ?? "");
      return kids(block, "cfRule").map((rule): CondRule => {
        const given = (name: string) => rule.getAttribute(name) ?? undefined;
        const yes = (name: string) => rule.hasAttribute(name) && isOn(rule, name);
        const scale = kid(rule, "colorScale") ?? kid(rule, "dataBar") ?? kid(rule, "iconSet");
        return {
          ranges,
          type: given("type") ?? "",
          priority: Number(given("priority") ?? 1),
          stop: yes("stopIfTrue"),
          dxf: given("dxfId") === undefined ? undefined : Number(given("dxfId")),
          operator: given("operator") ?? (given("timePeriod") as string | undefined),
          formulas: kids(rule, "formula").map((one) => fromFile(one.textContent ?? "")),
          text: given("text"),
          rank: given("rank") === undefined ? undefined : Number(given("rank")),
          percent: yes("percent"),
          bottom: yes("bottom"),
          below: rule.hasAttribute("aboveAverage") && !isOn(rule, "aboveAverage"),
          equal: yes("equalAverage"),
          points: kids(scale, "cfvo").map((one) => ({ type: one.getAttribute("type") ?? "num", value: one.getAttribute("val") })),
          colors: kids(scale, "color").map((one) => this.styles.color(one) ?? "#000000"),
          icons: scale?.localName === "iconSet" ? (scale.getAttribute("iconSet") ?? "3TrafficLights1") : undefined,
          reverse: scale !== null && scale.hasAttribute("reverse") && isOn(scale, "reverse"),
          hideValue: scale !== null && scale.getAttribute("showValue") === "0",
          xml: new XMLSerializer().serializeToString(rule),
        };
      });
    });
  }

  private readComments(path: string): Map<number, Comment> {
    const comments = new Map<number, Comment>();
    const rels = this.pack.rels(path);
    const people = this.pack.rels(this.main).filter(({ type, target }) => type.endsWith("/person") && this.pack.has(target)).flatMap(({ target }) => kids(this.pack.xml(target).documentElement));
    for (const { type, target } of rels) {
      if (!type.endsWith("/comments") || !this.pack.has(target)) continue;
      const root = this.pack.xml(target).documentElement;
      const authors = kids(kid(root, "authors")).map((one) => one.textContent ?? "");
      for (const one of kids(kid(root, "commentList"))) {
        const at = parseRange(one.getAttribute("ref") ?? "");
        const text = Array.from(kid(one, "text")?.getElementsByTagName("*") ?? []).filter(({ localName }) => localName === "t").map((part) => part.textContent).join("");
        if (at) comments.set(keyOf(at.r1, at.c1), { author: authors[Number(one.getAttribute("authorId"))] ?? "", text });
      }
    }
    for (const { type, target } of rels) {
      if (!type.endsWith("/threadedComment") || !this.pack.has(target)) continue;
      const threads = new Map<number, string[]>();
      for (const one of kids(this.pack.xml(target).documentElement, "threadedComment")) {
        const at = parseRange(one.getAttribute("ref") ?? "");
        const who = people.find((person) => person.getAttribute("id") === one.getAttribute("personId"))?.getAttribute("displayName") ?? "";
        if (at) threads.set(keyOf(at.r1, at.c1), [...(threads.get(keyOf(at.r1, at.c1)) ?? []), `${who ? `${who}: ` : ""}${kid(one, "text")?.textContent ?? ""}`]);
      }
      for (const [key, texts] of threads) comments.set(key, { author: "", text: texts.join("\n"), thread: true });
    }
    return comments;
  }

  private readDrawings(path: string, sheet: Sheet): Drawing[] {
    const rels = this.pack.rels(path);
    return kids(this.pack.xml(path).documentElement).flatMap((anchor, index): Drawing[] => {
      if (!anchor.localName.endsWith("Anchor")) return [];
      const number = (from: Element | null, name: string) => Number(kid(from, name)?.textContent ?? 0);
      const all = Array.from(anchor.getElementsByTagName("*"));
      const named = all.find(({ localName }) => localName === "cNvPr");
      if (!named || isOn(named, "hidden") && named.hasAttribute("hidden")) return [];
      const at = (from: Element | null) => ({ row: number(from, "row"), col: number(from, "col"), dx: Math.round(number(from, "colOff") / EMU_PER_PX), dy: Math.round(number(from, "rowOff") / EMU_PER_PX) });
      const start = at(kid(anchor, "from"));
      const [ext, to] = [kid(anchor, "ext"), kid(anchor, "to")];
      let [width, height] = [Number(ext?.getAttribute("cx") ?? 0) / EMU_PER_PX, Number(ext?.getAttribute("cy") ?? 0) / EMU_PER_PX];
      if (to) {
        const end = at(to);
        [width, height] = [end.dx - start.dx, end.dy - start.dy];
        for (let col = start.col; col < Math.min(end.col, start.col + 500); col += 1) width += sheet.cols.get(col)?.hidden ? 0 : (sheet.cols.get(col)?.width ?? sheet.defaultWidth);
        for (let row = start.row; row < Math.min(end.row, start.row + 5000); row += 1) height += sheet.rows.get(row)?.hidden ? 0 : (sheet.rows.get(row)?.height ?? sheet.defaultHeight);
      }
      const target = (name: string, attribute: string) => {
        const id = all.find(({ localName }) => localName === name)?.getAttributeNS(REL, attribute);
        const rel = id ? rels.find((one) => one.id === id) : undefined;
        return rel && !rel.external && this.pack.has(rel.target) ? rel.target : null;
      };
      const [chart, image] = [target("chart", "id"), target("blip", "embed")];
      this.drawingIds += 1;
      return [{ id: this.drawingIds, kind: chart ? "chart" : image ? "image" : "other", name: named.getAttribute("descr") || named.getAttribute("name") || "", anchor: { ...start, width: Math.max(8, Math.round(width)), height: Math.max(8, Math.round(height)) }, path: chart ?? image, index }];
    });
  }

  // ---- Writing. ----

  /** The file with this book in it: exactly the one that was opened when nothing is different. */
  write(book: Book, original: Book = this.book): string {
    if (book === original) return this.base64;
    if (this.last?.book === book) return this.last.text;
    const text = this.build(book, original).save();
    this.last = { book, text };
    return text;
  }
  /** The same without holding up the window. */
  async writeLater(book: Book, original: Book = this.book): Promise<string> {
    if (book === original) return this.base64;
    if (this.last?.book === book) return this.last.text;
    const text = await this.build(book, original).saveLater();
    this.last = { book, text };
    return text;
  }
  private build(book: Book, original: Book): OfficePackage {
    const pack = new OfficePackage(this.base64);
    const styles = pack.rels(this.main).find(({ type }) => type.endsWith("/styles"));
    if (this.styles.changed) {
      if (styles) pack.set(styles.target, this.styles.xml());
      else {
        const path = pack.free("xl/styles", ".xml");
        pack.add(path, this.styles.xml(), "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml");
        pack.addRel(this.main, `${REL}/styles`, path);
      }
    }
    const paths = new Map<number, string>();
    const tables = { next: 1 + pack.paths().filter((path) => /\/tables\//.test(path)).reduce((most, path) => Math.max(most, Number(pack.xml(path).documentElement.getAttribute("id")) || 0), 0) };
    for (const sheet of book.sheets) {
      const path = sheet.path ?? pack.free("xl/worksheets/sheet", ".xml");
      paths.set(sheet.id, path);
      const shell = sheet.path ? this.shells.get(sheet.path)! : sheet.copyOf ? this.copied(sheet.copyOf) : NEW_SHELL;
      if (!sheet.path) pack.add(path, "<x/>", "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml");
      if (sheet === shell.sheet && !book.log.length) continue;
      this.writeSheet(pack, path, sheet, shell, book, tables);
    }
    this.writeBook(pack, book, original, paths);
    if (book.log.length) for (const path of pack.paths()) if (/\/charts\/chart[^/]*\.xml$|\/pivotCache\/pivotCacheDefinition[^/]*\.xml$/.test(path)) followLog(pack, path, book.log);
    return pack;
  }
  /** Without what belongs to the first one only. */
  private copied(path: string): Shell {
    const shell = this.shells.get(path);
    if (!shell) return NEW_SHELL;
    const drop = (text: string) => text.replace(/<(drawing|legacyDrawing|legacyDrawingHF|picture|oleObjects|controls|tableParts|hyperlinks|customProperties|extLst)\b(?:[^>]*\/>|[^]*<\/\1>)/g, "").replace(/(<pageSetup\b[^>]*?)\sr:id="[^"]*"/, "$1").replace(/\stabSelected="[^"]*"/, "").replace(/\scodeName="[^"]*"/, "").replace(/\sxr:uid="[^"]*"/, "");
    return { before: drop(shell.before), after: drop(shell.after), sheet: { ...emptySheet(""), cols: shell.sheet.cols, frozen: shell.sheet.frozen, gridlines: shell.sheet.gridlines, zoom: shell.sheet.zoom, merges: shell.sheet.merges, filter: shell.sheet.filter, conditions: shell.sheet.conditions, validations: shell.sheet.validations.filter(({ newer }) => !newer), color: shell.sheet.color, defaultHeight: shell.sheet.defaultHeight, defaultWidth: shell.sheet.defaultWidth }, hasShared: true };
  }

  private writeSheet(pack: OfficePackage, path: string, sheet: Sheet, shell: Shell, book: Book, tables: { next: number }) {
    const old = shell.sheet;
    let { before, after } = shell;
    const is = (...names: (keyof Sheet)[]) => names.every((name) => sheet[name] === old[name]);
    if (!is("color", "rowCount", "colCount", "cols", "merges", "frozen", "gridlines", "zoom", "filter", "conditions", "validations", "comments", "links", "tables", "drawings", "defaultHeight", "defaultWidth") || book.log.length) {
      const doc = parseXml(`${before}<sheetData/>${after}`);
      this.writeShell(pack, path, doc, sheet, old, book, tables);
      const text = xmlText(doc);
      const at = text.search(/<sheetData\s*\/>|<sheetData><\/sheetData>/);
      [before, after] = [text.slice(0, at), text.slice(text.indexOf(">", at) + 1).replace(/^<\/sheetData>/, "")];
    }
    const rows = this.rowsText(sheet, shell);
    pack.set(path, `${before}<sheetData>${rows}</sheetData>${after}`);
  }

  private rowsText(sheet: Sheet, shell: Shell): string {
    const old = shell.sheet;
    // One formula can stand for many cells. When any of them changed, each gets its own.
    const expand = shell.hasShared && sheet.blocks !== old.blocks;
    const out: string[] = [];
    let most = sheet.rowCount;
    for (const row of sheet.rows.keys()) if (row >= most) most = row + 1;
    for (let i = 0; i < most; i += 1) {
      const row = rowAt(sheet, i);
      const info = sheet.rows.get(i);
      if (!row && !info) continue;
      const same = row !== undefined && (info === old.rows.get(row.at) || (row.raw !== null && row.at >= 0 && sheet.rows === old.rows));
      if (row?.raw != null && !(expand && row.raw.includes('t="shared"'))) {
        if (row.at === i && same) {
          out.push(row.raw);
          continue;
        }
        const close = row.raw.indexOf(">");
        const inside = row.raw[close - 1] === "/" ? "" : row.raw.slice(close + 1, -6);
        const moved = row.at === i ? inside : inside.replace(/(<c\b[^>]*?\sr=")([A-Z]+)\d+"/g, `$1$2${i + 1}"`);
        out.push(`${rowTag(i, info, row.raw.slice(0, close))}>${moved}</row>`);
        continue;
      }
      const cells = cellsOf(row);
      let text = "";
      for (let col = 0; col < cells.length; col += 1) if (cells[col]) text += cellXml(cells[col]!, i, col, expand);
      if (text || info || row?.at === i) out.push(`${rowTag(i, info, "")}>${text}</row>`);
    }
    return out.join("");
  }

  private writeShell(pack: OfficePackage, path: string, doc: Document, sheet: Sheet, old: Sheet, book: Book, tables: { next: number }) {
    const root = doc.documentElement;
    const make = (name: string, attributes: Record<string, string | number | undefined> = {}, text?: string) => {
      const element = doc.createElementNS(MAIN, name);
      for (const [key, value] of Object.entries(attributes)) if (value !== undefined) element.setAttribute(key, String(value));
      if (text !== undefined) element.textContent = text;
      return element;
    };
    const place = (element: Element) => {
      const after = ORDER.slice(ORDER.indexOf(element.localName) + 1);
      root.insertBefore(element, kids(root).find(({ localName }) => after.includes(localName)) ?? null);
      return element;
    };
    const need = (name: string) => kid(root, name) ?? place(make(name));
    const renew = (name: string, element: Element | null) => {
      kids(root, name).forEach((one) => one.remove());
      if (element) place(element);
    };
    if (book.log.length && sheet.path) followShell(root, sheet.name, old.name, book.log);
    kid(root, "dimension")?.setAttribute("ref", sheet.rowCount && sheet.colCount ? rangeName({ r1: 0, c1: 0, r2: sheet.rowCount - 1, c2: sheet.colCount - 1 }) : "A1");
    if (sheet.color !== old.color) {
      const properties = need("sheetPr");
      kid(properties, "tabColor")?.remove();
      if (sheet.color) properties.prepend(make("tabColor", { rgb: `FF${sheet.color.slice(1).toUpperCase()}` }));
    }
    if (sheet.frozen !== old.frozen || sheet.gridlines !== old.gridlines || sheet.zoom !== old.zoom) {
      const views = need("sheetViews");
      const view = kid(views, "sheetView") ?? views.appendChild(make("sheetView", { workbookViewId: 0 }));
      if (sheet.gridlines) view.removeAttribute("showGridLines");
      else view.setAttribute("showGridLines", "0");
      if (sheet.zoom !== old.zoom) {
        view.setAttribute("zoomScale", String(Math.round(sheet.zoom * 100)));
        view.setAttribute("zoomScaleNormal", String(Math.round(sheet.zoom * 100)));
      }
      if (sheet.frozen !== old.frozen) {
        kids(view).filter(({ localName }) => localName === "pane" || localName === "selection").forEach((one) => one.remove());
        const { rows, cols } = sheet.frozen;
        if (rows || cols) view.prepend(make("pane", { xSplit: cols || undefined, ySplit: rows || undefined, topLeftCell: cellName(rows, cols), activePane: rows && cols ? "bottomRight" : rows ? "bottomLeft" : "topRight", state: "frozen" }));
      }
    }
    if (sheet.cols !== old.cols) {
      const cols = make("cols");
      const sorted = [...sheet.cols].sort(([a], [b]) => a - b);
      for (let i = 0; i < sorted.length; ) {
        const [col, info] = sorted[i]!;
        let last = i;
        while (sorted[last + 1]?.[0] === sorted[last]![0] + 1 && sameInfo(sorted[last + 1]![1], info)) last += 1;
        cols.append(make("col", { min: col + 1, max: sorted[last]![0] + 1, width: pxWidth(info.width ?? sheet.defaultWidth), style: info.style || undefined, hidden: info.hidden ? 1 : undefined, customWidth: 1 }));
        i = last + 1;
      }
      renew("cols", cols.children.length ? cols : null);
    }
    if (sheet.merges !== old.merges) {
      const merges = make("mergeCells", { count: sheet.merges.length });
      for (const range of sheet.merges) merges.append(make("mergeCell", { ref: rangeName(range) }));
      renew("mergeCells", sheet.merges.length ? merges : null);
    }
    if (sheet.filter !== old.filter) {
      renew("sortState", null);
      renew("autoFilter", sheet.filter ? writeFilter(sheet.filter, make, doc) : null);
    }
    if (sheet.conditions !== old.conditions) {
      kids(root, "conditionalFormatting").forEach((one) => one.remove());
      sheet.conditions.forEach((rule, i) => {
        const block = make("conditionalFormatting", { sqref: rangesText(rule.ranges) });
        block.append(writeCondition(rule, i + 1, make, doc));
        place(block);
      });
    }
    if (sheet.validations !== old.validations) {
      const own = sheet.validations.filter(({ newer }) => !newer);
      const all = make("dataValidations", { count: own.length });
      for (const one of own) {
        const element = make("dataValidation", { type: one.type === "any" ? undefined : one.type, operator: one.operator === "between" ? undefined : one.operator, errorStyle: one.style === "stop" ? undefined : one.style, allowBlank: one.blank ? 1 : undefined, showDropDown: one.hideList ? 1 : undefined, showInputMessage: 1, showErrorMessage: 1, errorTitle: one.errorTitle, error: one.error, promptTitle: one.promptTitle, prompt: one.prompt, sqref: rangesText(one.ranges) });
        if (one.formula1) element.append(make("formula1", {}, toFile(one.formula1)));
        if (one.formula2) element.append(make("formula2", {}, toFile(one.formula2)));
        all.append(element);
      }
      renew("dataValidations", own.length ? all : null);
      const newer = sheet.validations.filter((one) => one.newer);
      if (newer.length !== old.validations.filter((one) => one.newer).length) {
        const kept = new Set(newer.map((one) => rangesText(one.ranges)));
        for (const one of Array.from(root.getElementsByTagName("*"))) if (one.localName === "dataValidation" && one.namespaceURI !== MAIN && !kept.has(rangesText(parseRanges(kid(one, "sqref")?.textContent ?? "")))) one.remove();
        for (const list of Array.from(root.getElementsByTagName("*"))) if (list.localName === "dataValidations" && list.namespaceURI !== MAIN) {
          list.setAttribute("count", String(list.children.length));
          if (!list.children.length) list.parentElement!.remove();
        }
        const ext = kid(root, "extLst");
        if (ext && !ext.children.length) ext.remove();
      }
    }
    if (sheet.links !== old.links) {
      for (const rel of pack.rels(path)) if (rel.type.endsWith("/hyperlink")) pack.removeRel(path, rel.id);
      const links = make("hyperlinks");
      for (const [key, { url, tip }] of sheet.links) {
        const [file, place] = url.startsWith("#") ? ["", url.slice(1)] : [url, undefined];
        const element = make("hyperlink", { ref: cellName(...placeOf(key)), location: place, tooltip: tip });
        if (file) element.setAttributeNS(REL, "r:id", pack.addRel(path, `${REL}/hyperlink`, file, true));
        links.append(element);
      }
      renew("hyperlinks", links.children.length ? links : null);
    }
    if (sheet.comments !== old.comments) this.writeComments(pack, path, sheet, renew, make);
    if (sheet.drawings !== old.drawings) this.writeDrawings(pack, path, sheet, old, book, renew, make);
    this.writeTables(pack, path, sheet, old, renew, make, tables);
  }

  private writeTables(pack: OfficePackage, path: string, sheet: Sheet, old: Sheet, renew: (name: string, element: Element | null) => void, make: Maker, ids: { next: number }) {
    if (sheet.tables === old.tables) return;
    const gone = old.tables.filter((table) => !sheet.tables.some((one) => one.path === table.path));
    for (const table of gone) {
      const rel = pack.rels(path).find(({ target }) => target === table.path);
      if (rel) pack.removeRel(path, rel.id);
      pack.drop(table.path);
    }
    for (const table of sheet.tables) {
      if (!table.path || old.tables.includes(table)) continue;
      const root = pack.xml(table.path).documentElement;
      const before = old.tables.find((one) => one.path === table.path);
      root.setAttribute("ref", rangeName(table.range));
      root.setAttribute("name", table.name);
      root.setAttribute("displayName", table.name);
      kid(root, "autoFilter")?.setAttribute("ref", rangeName({ ...table.range, r2: table.range.r2 - (table.totals ? 1 : 0) }));
      if (before?.columns !== table.columns) {
        const list = kid(root, "tableColumns")!;
        const known = kids(list);
        const taken = new Set<Element>();
        let next = Math.max(0, ...known.map((one) => Number(one.getAttribute("id")))) + 1;
        // By name, then by place: a column that was renamed is still the one at its place.
        const found = table.columns.map((name) => known.find((one) => one.getAttribute("name") === name && !taken.has(one) && taken.add(one)));
        list.replaceChildren(...table.columns.map((name, i) => {
          let element = found[i];
          if (!element && table.columns.length === known.length && !taken.has(known[i]!)) element = known[i]!;
          if (!element) {
            element = root.ownerDocument.createElementNS(MAIN, "tableColumn");
            element.setAttribute("id", String((next += 1) - 1));
          }
          element.setAttribute("name", name);
          return element;
        }));
        list.setAttribute("count", String(table.columns.length));
      }
      pack.touch(table.path);
    }
    const added = sheet.tables.map((table) => {
      if (table.path) return pack.rels(path).find(({ target }) => target === table.path)?.id;
      const target = pack.free("xl/tables/table", ".xml");
      const id = ids.next;
      ids.next += 1;
      pack.add(target, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<table xmlns="${MAIN}" id="${id}" name="${escapeXml(table.name)}" displayName="${escapeXml(table.name)}" ref="${rangeName(table.range)}" totalsRowShown="0"><autoFilter ref="${rangeName(table.range)}"/><tableColumns count="${table.columns.length}">${table.columns.map((name, i) => `<tableColumn id="${i + 1}" name="${escapeXml(name)}"/>`).join("")}</tableColumns><tableStyleInfo name="${table.style ?? "TableStyleMedium2"}" showFirstColumn="0" showLastColumn="0" showRowStripes="${table.banded ? 1 : 0}" showColumnStripes="0"/></table>`, "application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml");
      return pack.addRel(path, `${REL}/table`, target);
    });
    const parts = make("tableParts", { count: added.length });
    for (const id of added) if (id) {
      const element = make("tablePart");
      element.setAttributeNS(REL, "r:id", id);
      parts.append(element);
    }
    renew("tableParts", added.length ? parts : null);
  }

  private writeComments(pack: OfficePackage, path: string, sheet: Sheet, renew: (name: string, element: Element | null) => void, make: Maker) {
    const rels = pack.rels(path);
    const own = rels.find(({ type }) => type.endsWith("/comments"));
    const vml = rels.find(({ type }) => type.endsWith("/vmlDrawing"));
    // Newer discussions are in a part of their own, and only those that are still there stay.
    const threads = rels.find(({ type }) => type.endsWith("/threadedComment"));
    const places = [...sheet.comments].sort(([a], [b]) => a - b);
    if (threads && pack.has(threads.target)) {
      const root = pack.xml(threads.target).documentElement;
      const still = new Set(places.filter(([, { thread }]) => thread).map(([key]) => cellName(...placeOf(key))));
      const before = this.shells.get(path)?.sheet.comments ?? new Map<number, Comment>();
      const moved = new Map([...before].filter(([, { thread }]) => thread).map(([key, comment]) => [cellName(...placeOf(key)), places.find(([, one]) => one === comment)?.[0]]));
      for (const one of kids(root)) {
        const to = moved.get(one.getAttribute("ref") ?? "");
        if (to === undefined) one.remove();
        else one.setAttribute("ref", cellName(...placeOf(to)));
      }
      if (root.children.length && still.size) pack.touch(threads.target);
      else {
        pack.removeRel(path, threads.id);
        pack.drop(threads.target);
      }
    }
    const kept = vml && pack.has(vml.target) ? pack.text(vml.target).replace(/<v:shape\b(?:(?!<\/v:shape>)[^])*?ObjectType="Note"[^]*?<\/v:shape>/g, "") : null;
    if (!places.length) {
      if (own) {
        pack.removeRel(path, own.id);
        pack.drop(own.target);
      }
      if (vml && kept !== null) {
        if (kept.includes("<v:shape ")) pack.set(vml.target, kept);
        else {
          pack.removeRel(path, vml.id);
          pack.drop(vml.target);
          renew("legacyDrawing", null);
        }
      }
      return;
    }
    const authors = [...new Set(places.map(([, { author }]) => author))];
    const old = own && pack.has(own.target) ? pack.xml(own.target) : null;
    const oldTexts = new Map(kids(kid(old?.documentElement, "commentList")).map((one) => [one.getAttribute("ref"), new XMLSerializer().serializeToString(kid(one, "text") ?? one)]));
    const list = places.map(([key, comment]) => {
      const ref = cellName(...placeOf(key));
      const text = comment.thread && oldTexts.has(ref) ? oldTexts.get(ref)! : `<text><r><rPr><sz val="9"/><color indexed="81"/><rFont val="Tahoma"/><family val="2"/></rPr><t xml:space="preserve">${escapeXml(comment.text)}</t></r></text>`;
      return `<comment ref="${ref}" authorId="${authors.indexOf(comment.author)}">${text}</comment>`;
    });
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<comments xmlns="${MAIN}"><authors>${authors.map((author) => `<author>${escapeXml(author)}</author>`).join("")}</authors><commentList>${list.join("")}</commentList></comments>`;
    if (own) pack.set(own.target, xml);
    else {
      const target = pack.free("xl/comments", ".xml");
      pack.add(target, xml, "application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml");
      pack.addRel(path, `${REL}/comments`, target);
    }
    const shapes = places.map(([key], i) => {
      const [row, col] = placeOf(key);
      return `<v:shape xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" id="_x0000_s${1025 + i}" type="#_x0000_t202" style="position:absolute;margin-left:60pt;margin-top:2pt;width:144pt;height:72pt;z-index:${i + 1};visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto"><v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/><v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox><x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>${col + 1}, 15, ${Math.max(0, row - 1)}, 10, ${col + 3}, 31, ${row + 4}, 9</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>${row}</x:Row><x:Column>${col}</x:Column></x:ClientData></v:shape>`;
    }).join("");
    if (vml && kept !== null && kept.includes("</xml>") && kept.includes("_x0000_t202")) pack.set(vml.target, kept.replace("</xml>", `${shapes}</xml>`));
    else {
      const target = vml?.target ?? pack.free("xl/drawings/vmlDrawing", ".vml");
      pack.add(target, `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="1"/></o:shapelayout><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>${shapes}</xml>`, "application/vnd.openxmlformats-officedocument.vmlDrawing");
      if (!vml) {
        const element = make("legacyDrawing");
        element.setAttributeNS(REL, "r:id", pack.addRel(path, `${REL}/vmlDrawing`, target));
        renew("legacyDrawing", element);
      }
    }
  }

  private writeDrawings(pack: OfficePackage, path: string, sheet: Sheet, old: Sheet, book: Book, renew: (name: string, element: Element | null) => void, make: Maker) {
    let rel = pack.rels(path).find(({ type }) => type.endsWith("/drawing"));
    if (!rel) {
      if (!sheet.drawings.length) return;
      const target = pack.free("xl/drawings/drawing", ".xml");
      pack.add(target, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="${XDR}" xmlns:a="${DML}"/>`, "application/vnd.openxmlformats-officedocument.drawing+xml");
      const element = make("drawing");
      element.setAttributeNS(REL, "r:id", pack.addRel(path, `${REL}/drawing`, target));
      renew("drawing", element);
      rel = pack.rels(path).find(({ type }) => type.endsWith("/drawing"))!;
    }
    const { target } = rel;
    const doc = pack.xml(target);
    const anchors = kids(doc.documentElement);
    for (const drawing of old.drawings) if (!sheet.drawings.some(({ index }) => index === drawing.index)) anchors[drawing.index!]?.remove();
    const end = (drawing: Drawing) => {
      let { row, col, dx, dy, width, height } = drawing.anchor;
      const [wide, tall] = [(at: number) => (sheet.cols.get(at)?.hidden ? 0 : (sheet.cols.get(at)?.width ?? sheet.defaultWidth)), (at: number) => (sheet.rows.get(at)?.hidden ? 0 : (sheet.rows.get(at)?.height ?? sheet.defaultHeight))];
      for (width += dx; width > wide(col) && col < 16_383; col += 1) width -= wide(col);
      for (height += dy; height > tall(row) && row < 1_048_575; row += 1) height -= tall(row);
      [dx, dy] = [width, height];
      return { row, col, dx, dy };
    };
    const put = (element: Element | null, at: { row: number; col: number; dx: number; dy: number }) => {
      for (const [name, value] of [["col", at.col], ["colOff", Math.round(at.dx * EMU_PER_PX)], ["row", at.row], ["rowOff", Math.round(at.dy * EMU_PER_PX)]] as const) {
        const child = kid(element, name);
        if (child) child.textContent = String(value);
      }
    };
    let id = Math.max(1, ...Array.from(doc.getElementsByTagName("*")).filter(({ localName }) => localName === "cNvPr").map((one) => Number(one.getAttribute("id")) || 0));
    for (const drawing of sheet.drawings) {
      if (old.drawings.includes(drawing)) continue;
      const element = drawing.index === undefined ? null : anchors[drawing.index];
      if (element) {
        put(kid(element, "from"), drawing.anchor);
        if (kid(element, "to")) put(kid(element, "to"), end(drawing));
        const ext = kid(element, "ext");
        ext?.setAttribute("cx", String(drawing.anchor.width * EMU_PER_PX));
        ext?.setAttribute("cy", String(drawing.anchor.height * EMU_PER_PX));
        continue;
      }
      if (!drawing.chart) continue;
      const chart = pack.free("xl/charts/chart", ".xml");
      pack.add(chart, chartXml(drawing.chart, book), "application/vnd.openxmlformats-officedocument.drawingml.chart+xml");
      const place = (at: ReturnType<typeof end>, name: string) => `<xdr:${name}><xdr:col>${at.col}</xdr:col><xdr:colOff>${Math.round(at.dx * EMU_PER_PX)}</xdr:colOff><xdr:row>${at.row}</xdr:row><xdr:rowOff>${Math.round(at.dy * EMU_PER_PX)}</xdr:rowOff></xdr:${name}>`;
      const made = parseXml(`<xdr:twoCellAnchor xmlns:xdr="${XDR}" xmlns:a="${DML}">${place(drawing.anchor, "from")}${place(end(drawing), "to")}<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${(id += 1)}" name="${escapeXml(drawing.name || `Chart ${id}`)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${CHART}"><c:chart xmlns:c="${CHART}" xmlns:r="${REL}" r:id="${pack.addRel(target, `${REL}/chart`, chart)}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`);
      doc.documentElement.append(doc.importNode(made.documentElement, true));
    }
    pack.touch(target);
  }

  private writeBook(pack: OfficePackage, book: Book, original: Book, paths: Map<number, string>) {
    const doc = pack.xml(this.main);
    const root = doc.documentElement;
    const ns = root.namespaceURI ?? MAIN;
    const make = (name: string, attributes: Record<string, string | number | undefined> = {}, text?: string) => {
      const element = doc.createElementNS(ns, root.prefix ? `${root.prefix}:${name}` : name);
      for (const [key, value] of Object.entries(attributes)) if (value !== undefined) element.setAttribute(key, String(value));
      if (text !== undefined) element.textContent = text;
      return element;
    };
    const list = kid(root, "sheets")!;
    const known = kids(list);
    const isSame = book.sheets.length === original.sheets.length && book.sheets.every((sheet, i) => sheet.id === original.sheets[i]!.id && sheet.name === original.sheets[i]!.name && sheet.hidden === original.sheets[i]!.hidden);
    const order = known.map((one) => one.getAttribute("name"));
    if (!isSame) {
      // A chart on a sheet of its own stays where it was, after the sheet before it.
      const others = known.filter((one) => !this.book.sheets.some(({ name }) => name === one.getAttribute("name")));
      const relOf = (path: string) => pack.rels(this.main).find((rel) => rel.target === path);
      const elements = new Map(known.map((one) => [pack.rel(this.main, one.getAttributeNS(REL, "id"))?.target ?? "", one]));
      let next = Math.max(0, ...known.map((one) => Number(one.getAttribute("sheetId"))));
      const now = book.sheets.map((sheet) => {
        const path = paths.get(sheet.id)!;
        let element = elements.get(path);
        if (!element) {
          element = make("sheet", { name: sheet.name, sheetId: (next += 1) });
          element.setAttributeNS(REL, "r:id", pack.addRel(this.main, `${REL}/worksheet`, path));
        }
        element.setAttribute("name", sheet.name);
        if (sheet.hidden && !element.hasAttribute("state")) element.setAttribute("state", "hidden");
        else if (!sheet.hidden) element.removeAttribute("state");
        return element;
      });
      for (const sheet of original.sheets) if (!book.sheets.some(({ id }) => id === sheet.id)) {
        const rel = relOf(sheet.path!);
        // Its pictures, notes and tables go with it.
        for (const own of pack.rels(sheet.path!)) if (!own.external && /\/(?:drawing|vmlDrawing|comments|threadedComment|table)$/.test(own.type)) {
          for (const inner of pack.rels(own.target)) if (inner.type.endsWith("/chart")) pack.drop(inner.target);
          pack.drop(own.target);
        }
        pack.drop(sheet.path!);
        if (rel) pack.removeRel(this.main, rel.id);
      }
      list.replaceChildren(...now);
      for (const one of others) list.insertBefore(one, list.children[order.indexOf(one.getAttribute("name"))] ?? null);
      const view = kid(kid(root, "bookViews"), "workbookView");
      const shown = kids(list).findIndex((one) => !one.hasAttribute("state"));
      if (view) {
        const active = Number(view.getAttribute("activeTab") ?? 0);
        if (active >= list.children.length || list.children[active]?.hasAttribute("state")) view.setAttribute("activeTab", String(Math.max(0, shown)));
        view.removeAttribute("firstSheet");
      }
    }
    if (book.names !== original.names || !isSame || book.sheets.some((sheet) => sheet.filter !== original.sheets.find(({ id }) => id === sheet.id)?.filter)) {
      const old = kid(root, "definedNames");
      const oldNames = kids(old);
      const positions = new Map(kids(list).map((one, i) => [one.getAttribute("name"), i]));
      const names = make("definedNames");
      for (const name of book.names) {
        const sheet = name.sheet === null ? null : book.sheets.find(({ id }) => id === name.sheet);
        if (sheet === undefined) continue; // it was on a sheet that is gone
        let formula = toFile(name.formula);
        if (name.name === "_xlnm._FilterDatabase") {
          if (!sheet?.filter) continue;
          formula = `${quoteSheet(sheet.name)}!${rangeName(sheet.filter.range).replace(/([A-Z]+)(\d+)/g, "$$$1$$$2")}`;
        }
        const element = (oldNames.find((one) => one.getAttribute("name") === name.name && (one.hasAttribute("localSheetId") ? order[Number(one.getAttribute("localSheetId"))] === this.book.sheets.find(({ id }) => id === name.sheet)?.name : name.sheet === null))?.cloneNode(false) as Element | undefined) ?? make("definedName", { name: name.name });
        element.textContent = formula;
        if (sheet) element.setAttribute("localSheetId", String(positions.get(sheet.name)));
        else element.removeAttribute("localSheetId");
        names.append(element);
      }
      if (old) names.children.length ? old.replaceWith(names) : old.remove();
      else if (names.children.length) (kid(root, "externalReferences") ?? kid(root, "functionGroups") ?? list).after(names);
    }
    // Excel works out all formulas again when it opens the file, and makes its list of them anew.
    let calc = kid(root, "calcPr");
    if (!calc) {
      calc = make("calcPr", { calcId: 191029 });
      (kid(root, "definedNames") ?? kid(root, "externalReferences") ?? kid(root, "functionGroups") ?? list).after(calc);
    }
    calc.setAttribute("fullCalcOnLoad", "1");
    const chain = pack.rels(this.main).find(({ type }) => type.endsWith("/calcChain"));
    if (chain) {
      pack.removeRel(this.main, chain.id);
      pack.drop(chain.target);
    }
    pack.touch(this.main);
  }
}

type Maker = (name: string, attributes?: Record<string, string | number | undefined>, text?: string) => Element;
const XDR = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";
const DML = "http://schemas.openxmlformats.org/drawingml/2006/main";
const CHART = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const NEW_SHELL: Shell = { before: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>`, after: '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>', sheet: emptySheet(""), hasShared: true };

/** Some programs write `<x:row>`. */
function plainNames(text: string): string {
  const prefix = /<(\w+):(?:worksheet|sst)\b/.exec(text.slice(0, 2000))?.[1];
  return prefix ? text.replaceAll(`<${prefix}:`, "<").replaceAll(`</${prefix}:`, "</").replace(`xmlns:${prefix}=`, "xmlns=") : text;
}
const numberIn = (tag: string, before: string): number | null => {
  const at = tag.indexOf(before);
  if (at < 0) return null;
  const value = Number(tag.slice(at + before.length, tag.indexOf('"', at + before.length)));
  return Number.isFinite(value) ? value : null;
};
function splitStrings(text: string): string[] {
  const all: string[] = [];
  for (let at = text.indexOf("<si"); at >= 0; ) {
    const close = text.indexOf(">", at);
    if (close < 0) break;
    if (text[close - 1] === "/") {
      all.push("");
      at = text.indexOf("<si", close);
      continue;
    }
    const end = text.indexOf("</si>", close);
    if (end < 0) break;
    all.push(text.slice(close + 1, end));
    at = text.indexOf("<si", end);
  }
  return all;
}
const sameInfo = (a: ColInfo, b: ColInfo) => a.width === b.width && a.hidden === b.hidden && a.style === b.style;

function rowTag(index: number, info: RowInfo | undefined, tag: string): string {
  let text = `<row r="${index + 1}"`;
  for (const [all, name] of tag.matchAll(/\s([\w:]+)="[^"]*"/g)) if (!/^(?:r|spans|ht|hidden|customHeight|s|customFormat)$/.test(name!)) text += all;
  if (info?.style !== undefined) text += ` s="${info.style}" customFormat="1"`;
  if (info?.height !== undefined) text += ` ht="${Math.round((info.height / PX_PER_PT) * 100) / 100}"${info.custom ? ' customHeight="1"' : ""}`;
  return info?.hidden ? `${text} hidden="1"` : text;
}

function cellXml(cell: Cell, row: number, col: number, expand: boolean): string {
  const ref = `${colName(col)}${row + 1}`;
  if (cell.raw?.includes(' r="') && !(expand && cell.raw.includes('t="shared"'))) return cell.raw.replace(/^(<c\b[^>]*?\sr=")[A-Z]+\d+"/, `$1${ref}"`);
  const head = `<c r="${ref}"${cell.s ? ` s="${cell.s}"` : ""}${cell.f === undefined ? (cell.keep?.replace(/\s(?:cm|vm)="[^"]*"/g, "") ?? "") : (cell.keep?.replace(/\svm="[^"]*"/g, "") ?? "")}`;
  let formula = "";
  if (cell.f !== undefined) {
    const range = cell.size ? { r1: row, c1: col, r2: row + cell.size[0] - 1, c2: col + cell.size[1] - 1 } : null;
    const isList = range !== null || /\bcm="/.test(cell.keep ?? "");
    formula = `<f${isList ? ` t="array" ref="${rangeName(range ?? { r1: row, c1: col, r2: row, c2: col })}"` : ""}>${escapeXml(toFile(cell.f))}</f>`;
  }
  const { v } = cell;
  if (v === null) return formula ? `${head}>${formula}</c>` : cell.s || cell.keep ? `${head}/>` : "";
  if (typeof v === "number") return `${head}>${formula}<v>${v}</v></c>`;
  if (typeof v === "boolean") return `${head} t="b">${formula}<v>${v ? 1 : 0}</v></c>`;
  if (v instanceof CellError) return `${head} t="e">${formula}<v>${escapeXml(v.code)}</v></c>`;
  if (formula) return `${head} t="str">${formula}<v>${escapeXml(v)}</v></c>`;
  return `${head} t="inlineStr"><is>${cell.rich ?? `<t${/^\s|\s$|\n/.test(v) ? ' xml:space="preserve"' : ""}>${escapeXml(v)}</t>`}</is></c>`;
}

const OPS: Record<string, TestOp> = { equal: "=", notEqual: "<>", greaterThan: ">", greaterThanOrEqual: ">=", lessThan: "<", lessThanOrEqual: "<=" };
function readFilter(element: Element | null): Filter | null {
  const range = element && parseRange(element.getAttribute("ref") ?? "");
  if (!range) return null;
  const columns = new Map<number, FilterRule>();
  for (const column of kids(element, "filterColumn")) {
    const inside = column.firstElementChild;
    const at = Number(column.getAttribute("colId"));
    if (!inside) continue;
    if (inside.localName === "filters" && !kid(inside, "dateGroupItem")) columns.set(at, { kind: "values", show: new Set([...kids(inside, "filter").map((one) => one.getAttribute("val") ?? ""), ...(isOn(inside, "blank") && inside.hasAttribute("blank") ? [""] : [])]) });
    else if (inside.localName === "customFilters") {
      const tests = kids(inside).map((one) => {
        const [op, value] = [OPS[one.getAttribute("operator") ?? "equal"] ?? "=", one.getAttribute("val") ?? ""];
        const [start, end] = [value.startsWith("*"), value.length > 1 && value.endsWith("*")];
        if ((op === "=" || op === "<>") && (start || end)) {
          const text = value.slice(start ? 1 : 0, end ? -1 : undefined);
          if (start && end) return { op: op === "=" ? ("contains" as const) : ("excludes" as const), value: text };
          if (op === "=") return { op: start ? ("ends" as const) : ("begins" as const), value: text };
        }
        return { op, value };
      });
      columns.set(at, { kind: "test", tests, and: isOn(inside, "and") && inside.hasAttribute("and") });
    } else columns.set(at, { kind: "kept", xml: new XMLSerializer().serializeToString(inside) });
  }
  return { range, columns };
}
function writeFilter({ range, columns }: Filter, make: Maker, doc: Document): Element {
  const filter = make("autoFilter", { ref: rangeName(range) });
  for (const [at, rule] of [...columns].sort(([a], [b]) => a - b)) {
    const column = make("filterColumn", { colId: at });
    if (rule.kind === "values") {
      const list = make("filters", { blank: rule.show.has("") ? 1 : undefined });
      for (const value of rule.show) if (value !== "") list.append(make("filter", { val: value }));
      column.append(list);
    } else if (rule.kind === "test") {
      const list = make("customFilters", { and: rule.and ? 1 : undefined });
      for (const { op, value } of rule.tests) {
        const name = Object.entries(OPS).find(([, sign]) => sign === op)?.[0];
        list.append(make("customFilter", { operator: name === "equal" ? undefined : (name ?? (op === "excludes" ? "notEqual" : undefined)), val: op === "contains" || op === "excludes" ? `*${value}*` : op === "begins" ? `${value}*` : op === "ends" ? `*${value}` : value }));
      }
      column.append(list);
    } else column.append(doc.importNode(parseXml(rule.xml).documentElement, true));
    filter.append(column);
  }
  return filter;
}

function readValidations(root: Element): Validation[] {
  return Array.from(root.getElementsByTagName("*")).filter(({ localName }) => localName === "dataValidation").map((one): Validation => {
    const newer = one.namespaceURI !== root.namespaceURI;
    const given = (name: string) => one.getAttribute(name) || undefined;
    const formula = (name: string) => fromFile((newer ? kid(kid(one, name), "f") : kid(one, name))?.textContent ?? "");
    return {
      ranges: parseRanges((newer ? kid(one, "sqref")?.textContent : given("sqref")) ?? ""),
      type: given("type") ?? "any",
      operator: given("operator") ?? "between",
      formula1: formula("formula1"),
      formula2: formula("formula2"),
      blank: one.hasAttribute("allowBlank") && isOn(one, "allowBlank"),
      hideList: one.hasAttribute("showDropDown") && isOn(one, "showDropDown"),
      style: one.hasAttribute("showErrorMessage") && isOn(one, "showErrorMessage") ? (given("errorStyle") ?? "stop") : "none",
      errorTitle: given("errorTitle"),
      error: given("error"),
      promptTitle: given("promptTitle"),
      prompt: given("prompt"),
      ...(newer ? { newer } : {}),
    };
  });
}

function writeCondition(rule: CondRule, priority: number, make: Maker, doc: Document): Element {
  if (rule.xml) {
    const element = doc.importNode(parseXml(rule.xml).documentElement, true);
    element.setAttribute("priority", String(priority));
    kids(element, "formula").forEach((one, i) => void (one.textContent = toFile(rule.formulas[i] ?? "")));
    return element;
  }
  const scale = rule.type === "colorScale" || rule.type === "dataBar" || rule.type === "iconSet";
  const element = make("cfRule", { type: rule.type, priority, dxfId: rule.dxf, operator: rule.operator, text: rule.text, rank: rule.rank, percent: rule.percent ? 1 : undefined, bottom: rule.bottom ? 1 : undefined, aboveAverage: rule.below ? 0 : undefined, stopIfTrue: rule.stop ? 1 : undefined });
  if (scale) {
    const inside = make(rule.type, { iconSet: rule.icons, reverse: rule.reverse ? 1 : undefined });
    for (const { type, value } of rule.points ?? []) inside.append(make("cfvo", { type, val: value ?? undefined }));
    for (const color of rule.colors ?? []) inside.append(make("color", { rgb: `FF${color.slice(1).toUpperCase()}` }));
    element.append(inside);
  } else for (const formula of rule.formulas) element.append(make("formula", {}, toFile(formula)));
  return element;
}

const readTable = (path: string, root: Element): Table => ({
  name: root.getAttribute("displayName") ?? root.getAttribute("name") ?? "",
  path,
  range: parseRange(root.getAttribute("ref") ?? "") ?? { r1: 0, c1: 0, r2: 0, c2: 0 },
  columns: kids(kid(root, "tableColumns")).map((one) => (one.getAttribute("name") ?? "").replace(/_x([0-9a-f]{4})_/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))),
  header: root.getAttribute("headerRowCount") !== "0",
  totals: Number(root.getAttribute("totalsRowCount") ?? 0) > 0,
  style: kid(root, "tableStyleInfo")?.getAttribute("name") ?? null,
  banded: kid(root, "tableStyleInfo")?.getAttribute("showRowStripes") === "1",
});

/** A formula after all that happened to the book since it was read. */
export const followed = (formula: string, own: string, log: readonly Change[]): string => log.reduce((now, change) => ("rename" in change ? renameSheet(now, change.rename, change.to) : shiftFormula(now, own, change)), formula);

/** Puts references in a part right that isn't in the book: charts, and where pivot tables get their data. */
function followLog(pack: OfficePackage, path: string, log: readonly Change[]) {
  const doc = pack.xml(path);
  let changed = false;
  for (const one of Array.from(doc.getElementsByTagName("*"))) {
    if (one.localName === "f" && one.children.length === 0) {
      const now = followed(one.textContent ?? "", "", log);
      if (now === one.textContent) continue;
      one.textContent = now;
      changed = true;
    } else if (one.localName === "worksheetSource" && one.hasAttribute("ref") && one.hasAttribute("sheet")) {
      const now = followed(`${quoteSheet(one.getAttribute("sheet")!)}!${one.getAttribute("ref")}`, "", log);
      const at = now.lastIndexOf("!");
      if (at < 0 || now.includes("#REF!")) continue;
      one.setAttribute("ref", now.slice(at + 1));
      one.setAttribute("sheet", now.slice(0, at).replace(/^'(.*)'$/, "$1").replaceAll("''", "'"));
      changed = true;
    }
  }
  if (changed) pack.touch(path);
}
/** The same for what is in a sheet's part but not in the book: page breaks, protected areas, newer rules and small charts in cells. */
function followShell(root: Element, now: string, before: string, log: readonly Change[]) {
  const shifts: Shift[] = [];
  let name = before;
  for (const change of log) {
    if (!("rename" in change)) change.sheet === name && shifts.push(change);
    else if (change.rename === name && change.to !== null) name = change.to;
  }
  const move = (text: string) => rangesText(parseRanges(text).flatMap((range) => shifts.reduce<Range | null>((moved, shift) => moved && shiftRange(moved, shift), range) ?? []));
  const held = new Set(["mergeCell", "hyperlink", "autoFilter", "conditionalFormatting", "dataValidation", "dimension"]);
  for (const one of Array.from(root.getElementsByTagName("*"))) {
    const isNewer = one.namespaceURI !== MAIN;
    if (one.localName === "sqref" && isNewer) {
      const moved = move(one.textContent ?? "");
      if (moved) one.textContent = moved;
      else one.parentElement?.remove();
    } else if (one.localName === "f" && isNewer) one.textContent = toFile(followed(fromFile(one.textContent ?? ""), now, log));
    else if (!isNewer && !held.has(one.localName)) for (const name of ["sqref", "ref", "activeCell"]) {
      const text = one.getAttribute(name);
      if (text === null) continue;
      const moved = move(text);
      if (moved) one.setAttribute(name, moved);
      else if (one.localName !== "selection" && one.localName !== "pane" && one.localName !== "sheetView") one.remove();
    }
    if (one.localName === "brk" && !isNewer) {
      const isRow = one.parentElement?.localName === "rowBreaks";
      const at = Number(one.getAttribute("id"));
      const cell = shifts.reduce<Range | null>((moved, shift) => moved && shiftRange(moved, shift), { r1: isRow ? at : 0, r2: isRow ? at : 0, c1: isRow ? 0 : at, c2: isRow ? 0 : at });
      const moved = cell && (isRow ? cell.r1 : cell.c1);
      if (moved) one.setAttribute("id", String(moved));
      else one.remove();
    }
  }
}

/** The areas of a chart: the names, the labels and the values of each series. */
export function seriesOf(spec: ChartSpec): { name: Range | null; labels: Range | null; values: Range }[] {
  const { range, headerRow, headerCol } = spec;
  const [top, left] = [range.r1 + (headerRow ? 1 : 0), range.c1 + (headerCol ? 1 : 0)];
  const labels = headerCol ? { r1: top, r2: range.r2, c1: range.c1, c2: range.c1 } : null;
  const all: { name: Range | null; labels: Range | null; values: Range }[] = [];
  for (let col = left; col <= range.c2; col += 1) all.push({ name: headerRow ? { r1: range.r1, r2: range.r1, c1: col, c2: col } : null, labels, values: { r1: top, r2: range.r2, c1: col, c2: col } });
  return all;
}
export const CHART_COLORS = ["#4472c4", "#ed7d31", "#a5a5a5", "#ffc000", "#5b9bd5", "#70ad47", "#264478", "#9e480e", "#636363", "#997300"];

function chartXml(spec: ChartSpec, book: Book): string {
  const sheet = book.sheets.find(({ id }) => id === spec.sheet);
  const ref = (range: Range) => `${quoteSheet(sheet?.name ?? "Sheet1")}!${rangeName(range).replace(/([A-Z]+)(\d+)/g, "$$$1$$$2")}`;
  const cells = (range: Range) => {
    const all: Scalar[] = [];
    for (let row = range.r1; row <= range.r2; row += 1) for (let col = range.c1; col <= range.c2; col += 1) all.push(cellsOf(sheet && rowAt(sheet, row))[col]?.v ?? null);
    return all;
  };
  const points = (values: Scalar[]) => `<c:ptCount val="${values.length}"/>${values.map((value, i) => (value === null ? "" : `<c:pt idx="${i}"><c:v>${escapeXml(String(value))}</c:v></c:pt>`)).join("")}`;
  const texts = (range: Range) => `<c:strRef><c:f>${escapeXml(ref(range))}</c:f><c:strCache>${points(cells(range))}</c:strCache></c:strRef>`;
  const numbers = (range: Range) => `<c:numRef><c:f>${escapeXml(ref(range))}</c:f><c:numCache><c:formatCode>General</c:formatCode>${points(cells(range).map((value) => (typeof value === "number" ? value : null)))}</c:numCache></c:numRef>`;
  const { kind, stacked } = spec;
  const [isPie, isLine, isScatter] = [kind === "pie" || kind === "doughnut", kind === "line", kind === "scatter"];
  const fill = (color: string) => `<a:solidFill><a:srgbClr val="${color.slice(1).toUpperCase()}"/></a:solidFill>`;
  const series = seriesOf(spec).slice(0, isPie ? 1 : 255).map(({ name, labels, values }, i) => {
    const color = CHART_COLORS[i % CHART_COLORS.length]!;
    const look = isPie ? "" : isScatter ? '<c:spPr><a:ln w="19050"><a:noFill/></a:ln></c:spPr>' : isLine ? `<c:spPr><a:ln w="28575" cap="rnd">${fill(color)}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>` : `<c:spPr>${fill(color)}</c:spPr><c:invertIfNegative val="0"/>`;
    const pie = isPie ? Array.from({ length: Math.min(values.r2 - values.r1 + 1, 100) }, (_, at) => `<c:dPt><c:idx val="${at}"/><c:bubble3D val="0"/><c:spPr>${fill(CHART_COLORS[at % CHART_COLORS.length]!)}</c:spPr></c:dPt>`).join("") : "";
    const marks = isScatter ? `<c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr>${fill(color)}</c:spPr></c:marker>` : "";
    const data = isScatter ? `${labels ? `<c:xVal>${numbers(labels)}</c:xVal>` : ""}<c:yVal>${numbers(values)}</c:yVal><c:smooth val="0"/>` : `${labels ? `<c:cat>${texts(labels)}</c:cat>` : ""}<c:val>${numbers(values)}</c:val>${isLine ? '<c:smooth val="0"/>' : ""}`;
    return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${name ? `<c:tx>${texts(name)}</c:tx>` : ""}${kind === "area" ? look.replace('<c:invertIfNegative val="0"/>', "") : look}${marks}${pie}${data}</c:ser>`;
  }).join("");
  const axes = '<c:axId val="111111111"/><c:axId val="222222222"/>';
  const grouping = `<c:grouping val="${stacked ? "stacked" : kind === "column" || kind === "bar" ? "clustered" : "standard"}"/><c:varyColors val="0"/>`;
  const plot = isPie
    ? kind === "pie" ? `<c:pieChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/></c:pieChart>` : `<c:doughnutChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/><c:holeSize val="55"/></c:doughnutChart>`
    : isScatter ? `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${series}${axes}</c:scatterChart>`
      : isLine ? `<c:lineChart>${grouping}${series}<c:marker val="1"/>${axes}</c:lineChart>`
        : kind === "area" ? `<c:areaChart>${grouping}${series}${axes}</c:areaChart>`
          : `<c:barChart><c:barDir val="${kind === "bar" ? "bar" : "col"}"/>${grouping}${series}<c:gapWidth val="80"/>${stacked ? '<c:overlap val="100"/>' : ""}${axes}</c:barChart>`;
  const grid = '<c:majorGridlines><c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>';
  const axis = (name: string, id: string, other: string, at: string, inside: string) => `<c:${name}><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${at}"/>${inside}<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="${other}"/><c:crosses val="autoZero"/>${name === "catAx" ? '<c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/>' : '<c:crossBetween val="between"/>'}</c:${name}>`;
  const [low, side] = kind === "bar" ? ["l", "b"] : ["b", "l"];
  const both = isPie ? "" : `${axis(isScatter ? "valAx" : "catAx", "111111111", "222222222", low, "").replace(isScatter ? "between" : "\0", isScatter ? "midCat" : "\0")}${axis("valAx", "222222222", "111111111", side, grid)}`;
  const title = spec.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:rPr lang="en-US" sz="1400"/><a:t>${escapeXml(spec.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="${CHART}" xmlns:a="${DML}" xmlns:r="${REL}"><c:roundedCorners val="0"/><c:chart>${title}<c:autoTitleDeleted val="${spec.title ? 0 : 1}"/><c:plotArea><c:layout/>${plot}${both}</c:plotArea>${spec.legend ? '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>' : ""}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
}
/** The same chart, for the screen. */
export const chartDoc = (spec: ChartSpec, book: Book) => parseXml(chartXml(spec, book));

/** The cells of a book as lines, to compare two versions. */
export function bookText(book: Book, show: (cell: Cell) => string): string {
  const lines: string[] = [];
  for (const sheet of book.sheets) {
    if (book.sheets.length > 1) lines.push(`# ${sheet.name}`);
    for (let i = 0; i < sheet.rowCount; i += 1) {
      const texts = cellsOf(rowAt(sheet, i)).map((cell) => (isEmpty(cell) || cell!.up ? "" : cell!.f !== undefined ? `=${cell!.f}` : show(cell!).replace(/\s*\n\s*/g, " ")));
      while (texts.length && texts[texts.length - 1] === "") texts.pop();
      lines.push(texts.join(" | "));
    }
    while (lines[lines.length - 1] === "") lines.pop();
    lines.push("");
  }
  return lines.join("\n");
}
