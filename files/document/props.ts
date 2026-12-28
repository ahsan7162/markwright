// What the editor knows of the formatting of text and of paragraphs, read from the XML and written back into it. What it
// doesn't know stays where it was: only the elements of what changed are written anew.
import { attr, esc, flag, kid, kids, number, points, twips, val, withAttr, withoutAttrs, type Part } from "./source";

/** Null: not said here, so the style decides. */
export interface RunProps {
  style: string | null;
  font: string | null;
  size: number | null;
  b: boolean | null;
  i: boolean | null;
  u: string | null;
  strike: boolean | null;
  /** `superscript`, `subscript` or `baseline`. */
  v: string | null;
  /** `#rrggbb`, or `auto`. */
  color: string | null;
  hl: string | null;
  caps: boolean | null;
  small: boolean | null;
  hide: boolean | null;
  /** Who changed the formatting, while changes are tracked. */
  was: string | null;
}
export const RUN: RunProps = { style: null, font: null, size: null, b: null, i: null, u: null, strike: null, v: null, color: null, hl: null, caps: null, small: null, hide: null, was: null };

/** Lengths are in points. */
export interface ParaProps {
  style: string | null;
  align: string | null;
  left: number | null;
  right: number | null;
  /** Below 0: the first line hangs out. */
  first: number | null;
  before: number | null;
  after: number | null;
  /** `1.5` lines, `12pt`, or `12pt+` for at least so much. */
  line: string | null;
  /** The list, and `0` for none. */
  num: string | null;
  lvl: number | null;
  brk: boolean | null;
  shade: string | null;
  /** Such as `top:single:4:000000:1|bottom:…`: the side, the line, its width in eighths of a point, its colour, the space. */
  border: string | null;
  rtl: boolean | null;
  /** The end of the paragraph was put in or taken out, while changes are tracked. */
  mark: "ins" | "del" | null;
  was: string | null;
}
export const PARA: ParaProps = { style: null, align: null, left: null, right: null, first: null, before: null, after: null, line: null, num: null, lvl: null, brk: null, shade: null, border: null, rtl: null, mark: null, was: null };

/** Word's fifteen colours to highlight with. */
const HIGHLIGHTS: Record<string, string> = { yellow: "#ffff00", green: "#00ff00", cyan: "#00ffff", magenta: "#ff00ff", blue: "#0000ff", red: "#ff0000", darkBlue: "#000080", darkCyan: "#008080", darkGreen: "#008000", darkMagenta: "#800080", darkRed: "#800000", darkYellow: "#808000", darkGray: "#808080", lightGray: "#c0c0c0", black: "#000000" };

const RUN_ORDER = "rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish webHidden color spacing w kern position sz szCs highlight u effect bdr shd fitText vertAlign rtl cs em lang eastAsianLayout specVanish oMath * rPrChange".split(" ");
const PARA_ORDER = "pStyle keepNext keepLines pageBreakBefore framePr widowControl numPr suppressLineNumbers pBdr shd tabs suppressAutoHyphens kinsoku wordWrap overflowPunct topLinePunct autoSpaceDE autoSpaceDN bidi adjustRightInd snapToGrid spacing ind contextualSpacing mirrorIndents suppressOverlap jc textDirection textAlignment textboxTightWrap outlineLvl divId cnfStyle rPr sectPr * pPrChange".split(" ");
const CELL_ORDER = "cnfStyle tcW gridSpan hMerge vMerge tcBorders shd noWrap tcMar textDirection tcFitText vAlign hideMark headers cellIns cellDel cellMerge * tcPrChange".split(" ");
const TABLE_ORDER = "tblStyle tblpPr tblOverlap bidiVisual tblStyleRowBandSize tblStyleColBandSize tblW jc tblCellSpacing tblInd tblBorders shd tblLayout tblCellMar tblLook tblCaption tblDescription * tblPrChange".split(" ");
const ROW_ORDER = "cnfStyle divId gridBefore gridAfter wBefore wAfter cantSplit trHeight tblHeader tblCellSpacing jc hidden * ins del trPrChange".split(" ");
const ORDERS: Record<string, string[]> = { rPr: RUN_ORDER, pPr: PARA_ORDER, tcPr: CELL_ORDER, tblPr: TABLE_ORDER, trPr: ROW_ORDER };

/** `element` with some of its children written anew, in the order Word asks for. An empty text takes one away. */
export function patch(part: Part | null, element: Element | null, name: string, changes: Record<string, string>): string {
  const order = ORDERS[name]!;
  const place = (child: string) => (order.includes(child) ? order.indexOf(child) : order.indexOf("*"));
  const children = kids(element).filter((child) => !(child.prefix === "w" && child.localName in changes)).map((child) => ({ at: place(child.prefix === "w" ? child.localName : "*"), xml: part!.slice(child) }));
  for (const [child, xml] of Object.entries(changes)) if (xml) children.push({ at: place(child), xml });
  if (!children.length) return "";
  return `${element ? part!.open(element) : `<w:${name}>`}${children.sort((a, b) => a.at - b.at).map(({ xml }) => xml).join("")}</w:${name}>`;
}

export interface Colours {
  /** Of `w:color`, `w:shd` and so on: `which` is the name of the attribute with the colour. */
  of(element: Element | null, which?: string): string | null;
  font(theme: string | null): string | null;
}

export function readRun(rPr: Element | null, theme: Colours): RunProps {
  if (!rPr?.firstElementChild) return RUN;
  const props = { ...RUN };
  for (const child of kids(rPr)) {
    if (child.prefix !== "w") continue;
    const value = attr(child, "val");
    const on = !/^(?:0|false|off)$/.test(value ?? "");
    switch (child.localName) {
      case "rStyle": props.style = value; break;
      case "rFonts": props.font = theme.font(attr(child, "asciiTheme") ?? attr(child, "hAnsiTheme")) ?? attr(child, "ascii") ?? attr(child, "hAnsi"); break;
      case "sz": props.size = number(value) === null ? null : /pt$/.test(value!) ? number(value) : number(value)! / 2; break;
      case "b": props.b = on; break;
      case "i": props.i = on; break;
      case "u": props.u = value ?? "single"; break;
      case "strike": case "dstrike": props.strike = on || (props.strike ?? false); break;
      case "caps": props.caps = on; break;
      case "smallCaps": props.small = on; break;
      case "vanish": props.hide = on; break;
      case "vertAlign": props.v = value; break;
      case "color": props.color = value === "auto" && !attr(child, "themeColor") ? "auto" : theme.of(child, "val"); break;
      case "highlight": props.hl = HIGHLIGHTS[value ?? ""] ?? null; break;
      case "shd": props.hl ??= theme.of(child, "fill"); break;
      case "rPrChange": props.was = attr(child, "author") ?? "Someone"; break;
    }
  }
  return props;
}

const toggle = (names: string[], on: boolean | null) => Object.fromEntries(names.map((name) => [name, on === null ? "" : on ? `<w:${name}/>` : `<w:${name} w:val="0"/>`]));

/** `source`: the `w:rPr` these came from, or null for new text. */
export function writeRun(props: RunProps, part: Part | null, source: Element | null, theme: Colours): string {
  const old = readRun(source, theme);
  const changes: Record<string, string> = {};
  for (const key of Object.keys(RUN) as (keyof RunProps)[]) {
    if (props[key] === old[key]) continue;
    const value = props[key];
    if (key === "style") changes.rStyle = value === null ? "" : `<w:rStyle w:val="${esc(props.style!)}"/>`;
    else if (key === "b") Object.assign(changes, toggle(["b", "bCs"], props.b));
    else if (key === "i") Object.assign(changes, toggle(["i", "iCs"], props.i));
    else if (key === "strike") Object.assign(changes, toggle(["strike"], props.strike), { dstrike: "" });
    else if (key === "caps") Object.assign(changes, toggle(["caps"], props.caps));
    else if (key === "small") Object.assign(changes, toggle(["smallCaps"], props.small));
    else if (key === "hide") Object.assign(changes, toggle(["vanish"], props.hide));
    else if (key === "u") changes.u = value === null ? "" : `<w:u w:val="${esc(props.u!)}"/>`;
    else if (key === "v") changes.vertAlign = value === null ? "" : `<w:vertAlign w:val="${esc(props.v!)}"/>`;
    else if (key === "color") changes.color = value === null ? "" : `<w:color w:val="${props.color === "auto" ? "auto" : props.color!.slice(1).toUpperCase()}"/>`;
    else if (key === "was") changes.rPrChange = "";
    else if (key === "size") for (const name of ["sz", "szCs"]) changes[name] = value === null ? "" : `<w:${name} w:val="${Math.round(props.size! * 2)}"/>`;
    else if (key === "hl") {
      const name = Object.keys(HIGHLIGHTS).find((one) => HIGHLIGHTS[one] === value);
      changes.highlight = name ? `<w:highlight w:val="${name}"/>` : "";
      changes.shd = value && !name ? `<w:shd w:val="clear" w:color="auto" w:fill="${props.hl!.slice(1).toUpperCase()}"/>` : "";
    } else if (key === "font") {
      const fonts = kid(source, "rFonts");
      const rest = fonts ? withoutAttrs(part!.slice(fonts), /^w:(?:ascii|hAnsi|cs)/) : "<w:rFonts/>";
      changes.rFonts = value === null ? "" : ["ascii", "hAnsi", "cs"].reduce((tag, name) => withAttr(tag, `w:${name}`, props.font!), rest);
    }
  }
  return Object.keys(changes).length || !source ? patch(part, source, "rPr", changes) : part!.slice(source);
}

const SIDES = ["top", "left", "bottom", "right"];
export function readBorders(element: Element | null, theme: Colours): string | null {
  const sides = SIDES.flatMap((side) => {
    const line = kid(element, side) ?? kid(element, side === "left" ? "start" : side === "right" ? "end" : side);
    return line ? [[side, attr(line, "val") ?? "none", attr(line, "sz") ?? "4", theme.of(line, "color")?.slice(1) ?? "auto", attr(line, "space") ?? "0"].join(":")] : [];
  });
  return sides.length ? sides.join("|") : null;
}
export const writeBorders = (borders: string | null, name: string) =>
  borders === null ? "" : `<w:${name}>${borders.split("|").map((line) => {
    const [side, value, size, color, space] = line.split(":") as [string, string, string, string, string];
    return `<w:${side} w:val="${esc(value)}" w:sz="${esc(size)}" w:space="${esc(space)}" w:color="${esc(color)}"/>`;
  }).join("")}</w:${name}>`;

const ALIGN: Record<string, string> = { start: "left", left: "left", center: "center", end: "right", right: "right", both: "justify", distribute: "justify", lowKashida: "justify", mediumKashida: "justify", highKashida: "justify", thaiDistribute: "justify" };

export function readPara(pPr: Element | null, theme: Colours): ParaProps {
  if (!pPr?.firstElementChild) return PARA;
  const props = { ...PARA };
  for (const child of kids(pPr)) {
    const value = attr(child, "val");
    switch (child.localName) {
      case "pStyle": props.style = value; break;
      case "jc": props.align = ALIGN[value ?? ""] ?? null; break;
      case "pageBreakBefore": props.brk = flag(pPr, "pageBreakBefore"); break;
      case "bidi": props.rtl = flag(pPr, "bidi"); break;
      case "shd": props.shade = theme.of(child, "fill"); break;
      case "pBdr": props.border = readBorders(child, theme); break;
      case "pPrChange": props.was = attr(child, "author") ?? "Someone"; break;
      case "rPr": props.mark = kid(child, "ins") ? "ins" : kid(child, "del") ? "del" : null; break;
      case "numPr":
        props.num = val(child, "numId");
        props.lvl = number(val(child, "ilvl"));
        break;
      case "ind": {
        props.left = points(attr(child, "left") ?? attr(child, "start"));
        props.right = points(attr(child, "right") ?? attr(child, "end"));
        const hanging = points(attr(child, "hanging"));
        props.first = hanging !== null ? -hanging : points(attr(child, "firstLine"));
        break;
      }
      case "spacing": {
        const auto = (name: string) => /^(?:1|true|on)$/.test(attr(child, `${name}Autospacing`) ?? "");
        props.before = auto("before") ? 14 : points(attr(child, "before"));
        props.after = auto("after") ? 14 : points(attr(child, "after"));
        const line = attr(child, "line");
        const rule = attr(child, "lineRule") ?? "auto";
        const height = points(line);
        if (height) props.line = rule === "auto" ? String(Math.round((height / 12) * 1000) / 1000) : `${height}pt${rule === "atLeast" ? "+" : ""}`;
        break;
      }
    }
  }
  return props;
}

/** `section`: the `w:sectPr` of a section that ends with this paragraph. */
export function writePara(props: ParaProps, part: Part | null, source: Element | null, theme: Colours, section: string): string {
  const old = readPara(source, theme);
  const is = (...keys: (keyof ParaProps)[]) => keys.some((key) => props[key] !== old[key]);
  const changes: Record<string, string> = {};
  if (is("style")) changes.pStyle = props.style === null ? "" : `<w:pStyle w:val="${esc(props.style)}"/>`;
  if (is("align")) changes.jc = props.align === null ? "" : `<w:jc w:val="${props.align === "justify" ? "both" : esc(props.align)}"/>`;
  if (is("brk")) Object.assign(changes, toggle(["pageBreakBefore"], props.brk));
  if (is("rtl")) Object.assign(changes, toggle(["bidi"], props.rtl));
  if (is("num", "lvl")) changes.numPr = props.num === null ? "" : `<w:numPr><w:ilvl w:val="${props.lvl ?? 0}"/><w:numId w:val="${esc(props.num)}"/></w:numPr>`;
  if (is("shade")) changes.shd = props.shade === null ? "" : `<w:shd w:val="clear" w:color="auto" w:fill="${esc(props.shade.slice(1).toUpperCase())}"/>`;
  if (is("border")) changes.pBdr = writeBorders(props.border, "pBdr");
  if (is("was")) changes.pPrChange = "";
  if (is("mark") && props.mark === null) changes.rPr = patch(part, kid(source, "rPr"), "rPr", { ins: "", del: "" });
  /** A tag with some of its attributes written anew. */
  const tag = (name: string, gone: RegExp | null, values: Record<string, string | null>) => {
    const from = kid(source, name);
    let xml = from ? part!.slice(from) : `<w:${name}/>`;
    if (gone) xml = withoutAttrs(xml, gone);
    for (const [key, value] of Object.entries(values)) if (value !== null) xml = withAttr(xml, `w:${key}`, value);
    return /\sw:/.test(xml) ? xml : "";
  };
  if (is("before", "after", "line")) {
    const gone = [is("before") && "before\\w*", is("after") && "after\\w*", is("line") && "line\\w*"].filter(Boolean).join("|");
    const line = is("line") ? props.line : null;
    changes.spacing = tag("spacing", new RegExp(`^w:(?:${gone})$`), {
      before: is("before") && props.before !== null ? twips(props.before) : null,
      after: is("after") && props.after !== null ? twips(props.after) : null,
      line: line === null ? null : twips(parseFloat(line) * (line.includes("pt") ? 1 : 12)),
      lineRule: line === null ? null : line.endsWith("+") ? "atLeast" : line.endsWith("pt") ? "exact" : "auto",
    });
  }
  if (is("left", "right", "first")) {
    const gone = [is("left") && "left\\w*|start\\w*", is("right") && "right\\w*|end\\w*", is("first") && "firstLine\\w*|hanging\\w*"].filter(Boolean).join("|");
    changes.ind = tag("ind", new RegExp(`^w:(?:${gone})$`), {
      left: is("left") && props.left !== null ? twips(props.left) : null,
      right: is("right") && props.right !== null ? twips(props.right) : null,
      [props.first! < 0 ? "hanging" : "firstLine"]: is("first") && props.first !== null ? twips(Math.abs(props.first)) : null,
    });
  }
  if (section || kid(source, "sectPr")) changes.sectPr = section;
  return Object.keys(changes).length || !source ? patch(part, source, "pPr", changes) : part!.slice(source);
}

/** The later ones win. */
export function merged<T extends object>(base: T, ...more: Partial<T>[]): T {
  const out = { ...base };
  for (const props of more) for (const key in props) if (props[key] !== null && props[key] !== undefined) out[key] = props[key] as T[typeof key];
  return out;
}
