// How cells of an Excel file look. The list in the file only grows: what is there keeps its place and its details.
import { parseXml, xmlText } from "../office/package";
import { BUILT_IN } from "./format";

/** What sheets are written in. */
export const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

export interface Side {
  /** thin, medium, thick, dashed, dotted, double, hair and so on. */
  style: string;
  color: string | null;
}
export type SideName = "top" | "right" | "bottom" | "left";
export interface Look {
  font: string;
  /** In points. */
  size: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  /** Null: as text is. */
  color: string | null;
  fill: string | null;
  align: "left" | "center" | "right" | "justify" | "fill" | null;
  valign: "top" | "middle" | "bottom";
  wrap: boolean;
  shrink: boolean;
  indent: number;
  rotation: number;
  format: string;
  borders: Readonly<Record<SideName, Side | null>>;
  locked: boolean;
}
export type LookChange = Partial<Omit<Look, "borders">> & { borders?: Partial<Record<SideName, Side | null>> };
const NO_BORDERS = { top: null, right: null, bottom: null, left: null };
export const PLAIN: Look = { font: "Calibri", size: 11, bold: false, italic: false, underline: false, strike: false, color: null, fill: null, align: null, valign: "bottom", wrap: false, shrink: false, indent: 0, rotation: 0, format: "General", borders: NO_BORDERS, locked: true };

const INDEXED = "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF 000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333".split(" ");
const DEFAULT_THEME = ["#ffffff", "#000000", "#e7e6e6", "#44546a", "#4472c4", "#ed7d31", "#a5a5a5", "#ffc000", "#5b9bd5", "#70ad47", "#0563c1", "#954f72"];

export const kids = (element: Element | null | undefined, name?: string): Element[] => (element ? Array.from(element.children).filter(({ localName }) => name === undefined || localName === name) : []);
export const kid = (element: Element | null | undefined, name: string): Element | null => {
  for (let one = element?.firstElementChild ?? null; one; one = one.nextElementSibling) if (one.localName === name) return one;
  return null;
};
/** An "on" that is only there, or says so. */
export const isOn = (element: Element | null, name = "val") => element !== null && !/^(0|false|none|off)$/.test(element.getAttribute(name) ?? "1");

function tinted(hex: string, tint: number): string {
  if (!tint) return hex;
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  let light = (high + low) / 2;
  const range = high - low;
  const full = range === 0 ? 0 : range / (1 - Math.abs(2 * light - 1));
  const hue = range === 0 ? 0 : high === r ? ((g - b) / range + 6) % 6 : high === g ? (b - r) / range + 2 : (r - g) / range + 4;
  light = tint < 0 ? light * (1 + tint) : light * (1 - tint) + tint;
  const chroma = (1 - Math.abs(2 * light - 1)) * full;
  const second = chroma * (1 - Math.abs((hue % 2) - 1));
  const [x, y, z] = ([[chroma, second, 0], [second, chroma, 0], [0, chroma, second], [0, second, chroma], [second, 0, chroma], [chroma, 0, second]] as const)[Math.floor(hue) % 6]!;
  return `#${[x, y, z].map((part) => Math.round(Math.min(1, Math.max(0, part + light - chroma / 2)) * 255).toString(16).padStart(2, "0")).join("")}`;
}

const EMPTY = `<styleSheet xmlns="${MAIN}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>`;
/** The lists of a style part, in the order they have to be in. */
const LISTS = ["numFmts", "fonts", "fills", "borders", "cellStyleXfs", "cellXfs", "cellStyles", "dxfs", "tableStyles", "colors", "extLst"];
const FONT_ORDER = ["b", "i", "strike", "condense", "extend", "outline", "shadow", "u", "vertAlign", "sz", "color", "name", "family", "charset", "scheme"];

export class Styles {
  readonly theme: readonly string[];
  readonly themeFonts: { major: string; minor: string };
  readonly doc: Document;
  changed = false;
  private readonly formats = new Map<number, string>();
  private readonly looks: (Look | undefined)[] = [];
  private readonly diffs: (LookChange | undefined)[] = [];
  private readonly indexed: string[];
  private readonly made = new Map<string, number>();
  private readonly places = new Map<string, Map<string, number>>();
  private readonly serializer = new XMLSerializer();
  private readonly xfs: Element[];
  private readonly parts: Record<"fonts" | "fills" | "borders" | "dxfs", Element[]>;

  constructor(xml: string | null, theme: Document | null) {
    this.doc = parseXml(xml ?? EMPTY);
    const all = theme ? Array.from(theme.getElementsByTagName("*")) : [];
    const scheme = all.find(({ localName }) => localName === "clrScheme");
    const colors = kids(scheme).map((one, i) => {
      const color = one.firstElementChild;
      const hex = color?.getAttribute("lastClr") ?? color?.getAttribute("val");
      return hex && /^[0-9a-f]{6}$/i.test(hex) ? `#${hex.toLowerCase()}` : DEFAULT_THEME[[1, 0, 3, 2][i] ?? i]!;
    });
    // In the theme dark comes before light, in the numbers cells have it is the other way round.
    this.theme = colors.length >= 12 ? [colors[1]!, colors[0]!, colors[3]!, colors[2]!, ...colors.slice(4)] : DEFAULT_THEME;
    const face = (name: string) => kid(kid(all.find(({ localName }) => localName === "fontScheme"), name), "latin")?.getAttribute("typeface") || "Calibri";
    this.themeFonts = { major: face("majorFont"), minor: face("minorFont") };
    const own = kids(kid(kid(this.doc.documentElement, "colors"), "indexedColors"), "rgbColor").map((one) => one.getAttribute("rgb")?.slice(-6) ?? "000000");
    this.indexed = own.length ? own : INDEXED;
    for (const one of kids(this.list("numFmts"))) this.formats.set(Number(one.getAttribute("numFmtId")), one.getAttribute("formatCode") ?? "General");
    this.parts = { fonts: kids(this.list("fonts")), fills: kids(this.list("fills")), borders: kids(this.list("borders")), dxfs: kids(this.list("dxfs")) };
    this.xfs = kids(this.list("cellXfs"));
  }
  get count() {
    return this.xfs.length;
  }
  xml = () => xmlText(this.doc);

  private list(name: string): Element | null {
    return kid(this.doc.documentElement, name);
  }
  private needList(name: string): Element {
    let list = this.list(name);
    if (!list) {
      list = this.make(name);
      const after = LISTS.slice(LISTS.indexOf(name) + 1);
      this.doc.documentElement.insertBefore(list, kids(this.doc.documentElement).find(({ localName }) => after.includes(localName)) ?? null);
    }
    return list;
  }
  private make(name: string, attributes: Record<string, string | number> = {}): Element {
    const element = this.doc.createElementNS(this.doc.documentElement.namespaceURI ?? MAIN, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
    return element;
  }

  /** Null: automatic. */
  color(element: Element | null): string | null {
    if (!element) return null;
    const tint = Number(element.getAttribute("tint") ?? 0);
    const rgb = element.getAttribute("rgb");
    if (rgb && /^[0-9a-f]{6,8}$/i.test(rgb)) return tinted(`#${rgb.slice(-6).toLowerCase()}`, tint);
    const theme = element.getAttribute("theme");
    if (theme !== null) return this.theme[Number(theme)] ? tinted(this.theme[Number(theme)]!, tint) : null;
    const indexed = element.getAttribute("indexed");
    if (indexed !== null && this.indexed[Number(indexed)]) return tinted(`#${this.indexed[Number(indexed)]!.toLowerCase()}`, tint);
    return null;
  }

  private font(element: Element | null): LookChange {
    const look: LookChange = {};
    for (const one of kids(element)) {
      switch (one.localName) {
        case "b": look.bold = isOn(one); break;
        case "i": look.italic = isOn(one); break;
        case "u": look.underline = isOn(one); break;
        case "strike": look.strike = isOn(one); break;
        case "sz": look.size = Number(one.getAttribute("val")) || 11; break;
        case "name": case "rFont": look.font = one.getAttribute("val") ?? "Calibri"; break;
        case "color": look.color = one.getAttribute("theme") === "1" && !one.hasAttribute("tint") ? null : this.color(one);
      }
    }
    return look;
  }
  /** Of a part of a text. */
  fontLook = (element: Element | null): LookChange => this.font(element);
  private fill(element: Element | null, inRule = false): string | null {
    const pattern = kid(element, "patternFill");
    if (pattern) {
      const type = pattern.getAttribute("patternType") ?? (inRule ? "solid" : "none");
      if (type === "none") return null;
      const [front, back] = [this.color(kid(pattern, "fgColor")), this.color(kid(pattern, "bgColor"))];
      if (type === "solid") return inRule ? (back ?? front) : (front ?? back);
      return type === "gray125" && !front ? "#e5e5e5" : (back ?? front);
    }
    return this.color(kid(kid(kid(element, "gradientFill"), "stop"), "color"));
  }
  private border(element: Element | null): Record<SideName, Side | null> {
    const side = (...names: string[]): Side | null => {
      const one = names.map((name) => kid(element, name)).find(Boolean);
      const style = one?.getAttribute("style");
      return style && style !== "none" ? { style, color: this.color(kid(one, "color")) } : null;
    };
    return { top: side("top"), right: side("right", "end"), bottom: side("bottom"), left: side("left", "start") };
  }

  look(index: number): Look {
    let look = this.looks[index];
    if (look) return look;
    const xf = this.xfs[index];
    if (!xf) return this.xfs[0] ? this.look(0) : PLAIN;
    const at = (name: string) => Number(xf.getAttribute(name) ?? 0);
    const align = kid(xf, "alignment");
    const horizontal = align?.getAttribute("horizontal");
    const vertical = align?.getAttribute("vertical");
    const rotation = Number(align?.getAttribute("textRotation") ?? 0);
    const format = at("numFmtId");
    look = {
      ...PLAIN,
      ...this.font(this.parts.fonts[at("fontId")] ?? null),
      fill: at("fillId") === 0 ? null : this.fill(this.parts.fills[at("fillId")] ?? null),
      borders: this.border(this.parts.borders[at("borderId")] ?? null),
      format: this.formats.get(format) ?? BUILT_IN[format] ?? "General",
      align: horizontal === "center" || horizontal === "centerContinuous" ? "center" : horizontal === "left" || horizontal === "right" || horizontal === "justify" || horizontal === "fill" ? horizontal : horizontal === "distributed" ? "justify" : null,
      valign: vertical === "top" ? "top" : vertical === "center" || vertical === "justify" || vertical === "distributed" ? "middle" : "bottom",
      wrap: isOn(align, "wrapText") && align!.hasAttribute("wrapText"),
      shrink: isOn(align, "shrinkToFit") && align!.hasAttribute("shrinkToFit"),
      indent: Number(align?.getAttribute("indent") ?? 0),
      rotation: rotation === 255 ? 255 : rotation > 90 ? 90 - rotation : rotation,
      locked: isOn(kid(xf, "protection"), "locked") || kid(xf, "protection") === null,
    };
    return (this.looks[index] = look);
  }
  /** What a rule that colours cells changes. */
  diff(index: number): LookChange {
    let diff = this.diffs[index];
    if (diff) return diff;
    const element = this.parts.dxfs[index] ?? null;
    diff = { ...this.font(kid(element, "font")) };
    const fill = kid(element, "fill");
    if (fill) diff.fill = this.fill(fill, true);
    const border = kid(element, "border");
    if (border) diff.borders = Object.fromEntries(Object.entries(this.border(border)).filter(([, side]) => side));
    const format = kid(element, "numFmt")?.getAttribute("formatCode");
    if (format) diff.format = format;
    return (this.diffs[index] = diff);
  }

  /** The places in a list by what is there. */
  private known(list: keyof Styles["parts"] | "cellXfs"): Map<string, number> {
    let places = this.places.get(list);
    if (!places) {
      this.places.set(list, (places = new Map()));
      for (const [index, one] of (list === "cellXfs" ? this.xfs : this.parts[list]).entries()) {
        const text = this.serializer.serializeToString(one);
        if (!places.has(text)) places.set(text, index);
      }
    }
    return places;
  }
  /** The place of an element that is the same, or of this one, added at the end. */
  private place(list: keyof Styles["parts"] | "cellXfs", element: Element): number {
    const places = this.known(list);
    const text = this.serializer.serializeToString(element);
    let index = places.get(text);
    if (index !== undefined) return index;
    const all = list === "cellXfs" ? this.xfs : this.parts[list];
    const parent = this.needList(list);
    parent.append(element);
    index = all.push(element) - 1;
    parent.setAttribute("count", String(all.length));
    places.set(text, index);
    this.changed = true;
    return index;
  }
  private colorElement(name: string, color: string): Element {
    return this.make(name, { rgb: `FF${color.slice(1).toUpperCase()}` });
  }
  private setFont(font: Element, change: LookChange) {
    const set = (name: string, element: Element | null) => {
      kid(font, name)?.remove();
      if (!element) return;
      const after = FONT_ORDER.slice(FONT_ORDER.indexOf(name) + 1);
      font.insertBefore(element, kids(font).find(({ localName }) => after.includes(localName)) ?? null);
    };
    for (const [key, name] of [["bold", "b"], ["italic", "i"], ["strike", "strike"], ["underline", "u"]] as const) if (change[key] !== undefined) set(name, change[key] ? this.make(name) : null);
    if (change.size !== undefined) set("sz", this.make("sz", { val: change.size }));
    if (change.font !== undefined) {
      set("name", this.make("name", { val: change.font }));
      for (const other of ["family", "charset", "scheme"]) set(other, null);
    }
    if (change.color !== undefined) set("color", change.color ? this.colorElement("color", change.color) : null);
  }
  private borderElement(from: Element | null, sides: Partial<Record<SideName, Side | null>>): Element {
    const border = (from?.cloneNode(true) as Element | undefined) ?? this.make("border");
    for (const name of ["left", "right", "top", "bottom"] as const) {
      const side = sides[name];
      if (side === undefined) continue;
      const element = this.make(name);
      if (side) {
        element.setAttribute("style", side.style);
        element.append(side.color ? this.colorElement("color", side.color) : this.make("color", { auto: 1 }));
      }
      const old = kid(border, name) ?? kid(border, name === "left" ? "start" : name === "right" ? "end" : name);
      if (old) old.replaceWith(element);
      else border.insertBefore(element, kids(border).find(({ localName }) => ["left", "right", "top", "bottom", "diagonal"].indexOf(localName) > ["left", "right", "top", "bottom", "diagonal"].indexOf(name)) ?? null);
    }
    return border;
  }

  /** The place of a look like that of `index`, with a change. */
  with(index: number, change: LookChange): number {
    const key = `${index}${JSON.stringify(change)}`;
    const known = this.made.get(key);
    if (known !== undefined) return known;
    const xf = (this.xfs[index] ?? this.xfs[0]!).cloneNode(true) as Element;
    const at = (name: string) => Number(xf.getAttribute(name) ?? 0);
    const use = (name: string, value: number, applies: string) => {
      xf.setAttribute(name, String(value));
      xf.setAttribute(applies, "1");
    };
    if (["bold", "italic", "strike", "underline", "size", "font", "color"].some((name) => name in change)) {
      const font = (this.parts.fonts[at("fontId")]?.cloneNode(true) as Element | undefined) ?? this.make("font");
      this.setFont(font, change);
      use("fontId", this.place("fonts", font), "applyFont");
    }
    if (change.fill !== undefined) {
      if (change.fill === null) use("fillId", 0, "applyFill");
      else {
        const fill = this.make("fill");
        const pattern = this.make("patternFill", { patternType: "solid" });
        pattern.append(this.colorElement("fgColor", change.fill), this.make("bgColor", { indexed: 64 }));
        fill.append(pattern);
        use("fillId", this.place("fills", fill), "applyFill");
      }
    }
    if (change.borders) use("borderId", this.place("borders", this.borderElement(this.parts.borders[at("borderId")] ?? null, change.borders)), "applyBorder");
    if (change.format !== undefined) use("numFmtId", this.formatId(change.format), "applyNumberFormat");
    const aligns: Record<string, string | null> = {};
    if (change.align !== undefined) aligns.horizontal = change.align;
    if (change.valign !== undefined) aligns.vertical = change.valign === "middle" ? "center" : change.valign === "top" ? "top" : null;
    if (change.wrap !== undefined) aligns.wrapText = change.wrap ? "1" : null;
    if (change.shrink !== undefined) aligns.shrinkToFit = change.shrink ? "1" : null;
    if (change.indent !== undefined) aligns.indent = change.indent ? String(change.indent) : null;
    if (change.rotation !== undefined) aligns.textRotation = change.rotation ? String(change.rotation < 0 ? 90 - change.rotation : change.rotation) : null;
    if (Object.keys(aligns).length) {
      let align = kid(xf, "alignment");
      if (!align) xf.prepend((align = this.make("alignment")));
      for (const [name, value] of Object.entries(aligns)) if (value === null) align.removeAttribute(name);
        else align.setAttribute(name, value);
      if (!align.attributes.length) align.remove();
      xf.setAttribute("applyAlignment", "1");
    }
    const found = this.place("cellXfs", xf);
    this.made.set(key, found);
    return found;
  }
  private formatId(format: string): number {
    for (const [id, code] of this.formats) if (code === format) return id;
    for (const [id, code] of Object.entries(BUILT_IN)) if (code === format && !this.formats.has(Number(id))) return Number(id);
    const id = Math.max(163, ...this.formats.keys()) + 1;
    this.formats.set(id, format);
    const list = this.needList("numFmts");
    list.append(this.make("numFmt", { numFmtId: id, formatCode: format }));
    list.setAttribute("count", String(list.children.length));
    this.changed = true;
    return id;
  }
  addDiff(change: LookChange): number {
    const dxf = this.make("dxf");
    if (["bold", "italic", "strike", "underline", "color"].some((name) => name in change)) {
      const font = this.make("font");
      this.setFont(font, change);
      dxf.append(font);
    }
    if (change.fill) {
      const fill = this.make("fill");
      const pattern = this.make("patternFill");
      pattern.append(this.colorElement("bgColor", change.fill));
      fill.append(pattern);
      dxf.append(fill);
    }
    return this.place("dxfs", dxf);
  }
}
