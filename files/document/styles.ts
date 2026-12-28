// The styles of a Word file: what each one makes of the text, and that as CSS. Colours and fonts can come from its theme.
import { parseXml } from "../office/package";
import { attr, esc, flag, hexOf, kid, kids, number, val } from "./source";
import { merged, PARA, readBorders, readPara, readRun, RUN, type Colours, type ParaProps, type RunProps } from "./props";

const NAMES: Record<string, string> = { text1: "dk1", background1: "lt1", text2: "dk2", background2: "lt2", dark1: "dk1", light1: "lt1", dark2: "dk2", light2: "lt2", hyperlink: "hlink", followedHyperlink: "folHlink" };
const THEME_LABELS: Record<string, string> = { lt1: "Background", dk1: "Text", lt2: "Background 2", dk2: "Text 2", accent1: "Accent 1", accent2: "Accent 2", accent3: "Accent 3", accent4: "Accent 4", accent5: "Accent 5", accent6: "Accent 6" };

/** Lighter or darker, as Word does it: the lightness of the colour changes. */
function lit(hex: string, change: (light: number) => number): string {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const light = (max + min) / 2;
  const spread = max - min;
  const strong = spread === 0 ? 0 : spread / (1 - Math.abs(2 * light - 1));
  const hue = spread === 0 ? 0 : max === r ? ((g - b) / spread + 6) % 6 : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
  const now = Math.min(1, Math.max(0, change(light)));
  const c = (1 - Math.abs(2 * now - 1)) * strong;
  const x = c * (1 - Math.abs((hue % 2) - 1));
  const low = now - c / 2;
  const parts = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(hue)]!;
  return `#${parts.map((part) => Math.round((part + low) * 255).toString(16).padStart(2, "0")).join("")}`;
}

export class Theme implements Colours {
  private readonly colours = new Map<string, string>();
  private readonly fonts = new Map<string, string>();
  constructor(root: Element | null) {
    const elements = kid(root, "themeElements");
    for (const one of kids(kid(elements, "clrScheme"))) {
      const colour = one.firstElementChild;
      const hex = hexOf(colour?.getAttribute("lastClr") ?? colour?.getAttribute("val"));
      if (hex) this.colours.set(one.localName, hex);
    }
    for (const [name, which] of [["major", "majorFont"], ["minor", "minorFont"]] as const) {
      const font = kid(kid(kid(elements, "fontScheme"), which), "latin")?.getAttribute("typeface");
      if (font) this.fonts.set(name, font);
    }
  }
  of(element: Element | null, which = "val"): string | null {
    const own = attr(element, which);
    const prefix = which === "fill" ? "themeFill" : "theme";
    const name = attr(element, which === "fill" ? "themeFill" : "themeColor");
    const base = name && this.colours.get(NAMES[name] ?? name);
    if (!base) return hexOf(own);
    const share = (kind: string) => {
      const text = attr(element, prefix + kind);
      return text === null ? null : parseInt(text, 16) / 255;
    };
    const [tint, shade] = [share("Tint"), share("Shade")];
    return tint !== null ? lit(base, (light) => light * tint + 1 - tint) : shade !== null ? lit(base, (light) => light * shade) : base;
  }
  font = (theme: string | null) => (theme === null ? null : (this.fonts.get(theme.startsWith("major") ? "major" : "minor") ?? null));
  get palette() {
    return Object.entries(THEME_LABELS).flatMap(([name, label]) => (this.colours.has(name) ? [{ value: this.colours.get(name)!, label }] : []));
  }
}

export interface Style {
  id: string;
  /** As people know it: `Heading 1`. */
  name: string;
  type: string;
  based: string | null;
  next: string | null;
  run: RunProps;
  para: ParaProps;
  /** No space between two paragraphs of it. */
  tight: boolean | null;
  outline: number | null;
  shown: boolean;
  order: number;
  element: Element;
  /** Not in the file yet. */
  made?: string;
}
export interface Look {
  run: RunProps;
  para: ParaProps;
  tight: boolean;
}

const HEADING = (level: number, size: number) => `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${level === 1 ? 360 : 200}" w:after="80"/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr>${level > 2 ? "<w:b/>" : ""}<w:color w:val="2F5496"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
/** What every document offers, also one without them. */
const BUILT_IN: Record<string, string> = {
  Title: '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="10"/><w:qFormat/><w:pPr><w:spacing w:after="80" w:line="240" w:lineRule="auto"/><w:contextualSpacing/></w:pPr><w:rPr><w:sz w:val="56"/><w:szCs w:val="56"/></w:rPr></w:style>',
  Subtitle: '<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="11"/><w:qFormat/><w:rPr><w:color w:val="595959"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>',
  "Heading 1": HEADING(1, 40), "Heading 2": HEADING(2, 32), "Heading 3": HEADING(3, 28), "Heading 4": HEADING(4, 24), "Heading 5": HEADING(5, 22), "Heading 6": HEADING(6, 22),
  Quote: '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="29"/><w:qFormat/><w:pPr><w:spacing w:before="160" w:after="160"/><w:ind w:left="720" w:right="720"/></w:pPr><w:rPr><w:i/><w:iCs/><w:color w:val="404040"/></w:rPr></w:style>',
};
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

export class Styles {
  readonly all = new Map<string, Style>();
  /** The style of a paragraph that names none. */
  readonly normal: Style | null;
  private readonly defaults: { run: RunProps; para: ParaProps };
  private readonly looks = new Map<string, Look>();
  readonly namespace: string;

  constructor(root: Element | null, readonly theme: Theme) {
    this.namespace = root?.namespaceURI ?? W;
    const defaults = kid(root, "docDefaults");
    this.defaults = { run: merged<RunProps>({ ...RUN, font: "Times New Roman", size: 10, color: "auto" }, readRun(kid(kid(defaults, "rPrDefault"), "rPr"), theme)), para: merged<ParaProps>({ ...PARA, align: "left", left: 0, right: 0, first: 0, before: 0, after: 0, line: "1" }, readPara(kid(kid(defaults, "pPrDefault"), "pPr"), theme)) };
    let normal: Style | null = null;
    for (const element of kids(root)) {
      if (element.localName !== "style") continue;
      const style = this.read(element);
      this.all.set(style.id, style);
      if (style.type === "paragraph" && /^(?:1|true|on)$/.test(attr(element, "default") ?? "")) normal = style;
    }
    this.normal = normal ?? [...this.all.values()].find(({ type, name }) => type === "paragraph" && name === "Normal") ?? null;
    const names = new Set([...this.all.values()].map(({ name }) => name));
    for (const [name, xml] of Object.entries(BUILT_IN)) {
      if (names.has(name)) continue;
      const id = this.all.has(name.replace(" ", "")) ? `${name.replace(" ", "")}Markwright` : name.replace(" ", "");
      const text = xml.replace(/w:styleId="\w+"/, `w:styleId="${id}"`).replace(/ w:val="Normal"/g, ` w:val="${esc(this.normal?.id ?? "Normal")}"`);
      this.all.set(id, { ...this.read(parseXml(text.replace("<w:style", `<w:style xmlns:w="${W}"`)).documentElement), made: text });
    }
  }
  private read(element: Element): Style {
    const name = val(element, "name") ?? attr(element, "styleId") ?? "";
    const pPr = kid(element, "pPr");
    const para = readPara(pPr, this.theme);
    return {
      id: attr(element, "styleId") ?? "",
      name: name === name.toLowerCase() ? name.slice(0, 1).toUpperCase() + name.slice(1) : name,
      type: attr(element, "type") ?? "paragraph",
      based: val(element, "basedOn"),
      next: val(element, "next"),
      run: readRun(kid(element, "rPr"), this.theme),
      para: { ...para, style: null },
      tight: flag(pPr, "contextualSpacing"),
      outline: number(val(pPr, "outlineLvl")) ?? (/^heading [1-9]$/i.test(name) ? Number(name.slice(-1)) - 1 : null),
      shown: !flag(element, "semiHidden") && (flag(element, "qFormat") ?? attr(element, "customStyle") === "1"),
      order: number(val(element, "uiPriority")) ?? 99,
      element,
    };
  }
  /** It and those it is based on, the first of them first. */
  chain(id: string | null): Style[] {
    const chain: Style[] = [];
    for (let style = id === null ? undefined : this.all.get(id); style && !chain.includes(style); style = style.based === null ? undefined : this.all.get(style.based)) chain.unshift(style);
    return chain;
  }
  /** What a paragraph of this style looks like. */
  look(id: string | null): Look {
    const key = id !== null && this.all.get(id)?.type === "paragraph" ? id : (this.normal?.id ?? "");
    let look = this.looks.get(key);
    if (!look) {
      const chain = this.chain(key);
      look = { run: merged(this.defaults.run, ...chain.map(({ run }) => run)), para: merged(this.defaults.para, ...chain.map(({ para }) => para)), tight: chain.reduce<boolean>((tight, style) => style.tight ?? tight, false) };
      this.looks.set(key, look);
    }
    return look;
  }
  /** What a style of characters changes. */
  char = (id: string | null): RunProps => merged(RUN, ...this.chain(id).map(({ run }) => run));
  /** 0 for a title of the first level. Null: no heading. */
  level(id: string | null): number | null {
    let level: number | null = null;
    for (const { outline } of this.chain(id)) level = outline ?? level;
    return level !== null && level < 9 ? level : null;
  }
  byName = (name: string) => [...this.all.values()].find((style) => style.name === name && style.type === "paragraph") ?? null;
}

// As CSS. Everything here comes from a file: a colour is six digits, a length is a number, and a font has only letters.

/** On dark paper, dark becomes light and light becomes dark, so what stood out from its background still does. Text of a
 * colour between the two becomes light. */
export const ink = (hex: string | null, isText = false) => (hex === "auto" || hex === null || !/^#[0-9a-f]{6}$/.test(hex) ? "var(--bbmd-doc-ink)" : `light-dark(${hex}, oklch(from ${hex} calc(1 - 0.82 * l${isText ? " * l" : ""}) c h))`);

const LIKE: [RegExp, string][] = [
  [/calibri|carlito/i, 'Carlito, "Helvetica Neue", Arial, sans-serif'],
  [/cambria|caladea/i, "Caladea, Georgia, serif"],
  [/courier|consol|mono|menlo|code/i, "Menlo, Consolas, monospace"],
  [/times|georgia|garamond|palatino|book|serif(?<!sans.serif)|roman|minion|century|didot|baskerville|liberation serif/i, '"Times New Roman", Times, serif'],
];
export function fontStack(name: string): string {
  const safe = name.replace(/[^\p{L}\p{N} _.&'+-]/gu, "");
  return `"${safe}", ${LIKE.find(([pattern]) => pattern.test(safe))?.[1] ?? 'Aptos, "Helvetica Neue", Arial, sans-serif'}`;
}

export function runCss(run: Partial<RunProps>): string {
  const css: string[] = [];
  if (run.font) css.push(`font-family:${fontStack(run.font)}`);
  if (run.size) css.push(`font-size:${+run.size}pt`);
  if (run.b !== null && run.b !== undefined) css.push(`font-weight:${run.b ? 700 : 400}`);
  if (run.i !== null && run.i !== undefined) css.push(`font-style:${run.i ? "italic" : "normal"}`);
  const line = run.u && run.u !== "none";
  if (line || run.strike) css.push(`text-decoration:${line ? "underline" : ""} ${run.strike ? "line-through" : ""} ${line ? ({ double: "double", dotted: "dotted", dash: "dashed", wave: "wavy" }[run.u!] ?? "") : ""}`);
  if (run.color) css.push(`color:${ink(run.color, true)}`);
  if (run.hl) css.push(`background-color:${ink(run.hl)}`);
  if (run.v === "superscript" || run.v === "subscript") css.push(`vertical-align:${run.v === "superscript" ? "super" : "sub"};line-height:0${run.size ? `;font-size:${run.size * 0.65}pt` : ";font-size:0.65em"}`);
  if (run.caps) css.push("text-transform:uppercase");
  if (run.small) css.push("font-variant-caps:small-caps");
  if (run.hide) css.push("opacity:0.45;text-decoration:underline dotted");
  return css.join(";");
}

function lineHeight(line: string): string {
  return line.includes("pt") ? `${parseFloat(line)}pt` : String(Math.round(parseFloat(line) * 1.2 * 1000) / 1000);
}
const LINES: Record<string, string> = { double: "double", dotted: "dotted", dashed: "dashed", dashSmallGap: "dashed", dotDash: "dashed", dotDotDash: "dotted" };
export function borderCss(borders: string): string {
  return borders.split("|").map((line) => {
    const [side, value, size, color, space] = line.split(":") as [string, string, string, string, string];
    if (!["top", "left", "bottom", "right"].includes(side)) return "";
    if (value === "nil" || value === "none") return `border-${side}:0`;
    const width = Math.max(0.75, (parseFloat(size) || 4) / 8) * (value === "double" ? 3 : 1);
    return `border-${side}:${width}pt ${LINES[value] ?? "solid"} ${ink(color === "auto" ? null : `#${color}`)}${parseFloat(space) ? `;padding-${side}:${parseFloat(space)}pt` : ""}`;
  }).join(";");
}
/** A frame is around the text and not around the space above it, so that space is outside. */
export function paraCss(para: Partial<ParaProps>): string {
  const css: string[] = [];
  const has = (value: unknown) => value !== null && value !== undefined;
  const framed = has(para.border) && para.border !== "";
  if (para.align) css.push(`text-align:${/^(?:left|center|right|justify)$/.test(para.align) ? para.align : "left"}`);
  if (has(para.left)) css.push(`${framed ? "margin" : "padding"}-left:${Math.max(framed ? -72 : 0, +para.left!)}pt`);
  if (has(para.right)) css.push(`${framed ? "margin" : "padding"}-right:${Math.max(0, +para.right!)}pt`);
  if (has(para.first)) css.push(`text-indent:${+para.first!}pt${+para.first! < 0 ? `;--hang:${-para.first!}pt` : ""}`);
  if (has(para.before)) css.push(`${framed ? "margin" : "padding"}-top:${+para.before!}pt`);
  if (has(para.after)) css.push(`margin-bottom:${+para.after!}pt`);
  if (para.line) css.push(`line-height:${lineHeight(para.line)}`);
  if (para.shade) css.push(`background-color:${ink(para.shade)};background-clip:${framed ? "border-box" : "content-box"}`);
  if (framed) css.push(borderCss(para.border!));
  if (has(para.rtl)) css.push(`direction:${para.rtl ? "rtl" : "ltr"}`);
  return css.join(";");
}

/** The class of a style, of whatever its id is made. */
export const styleClass = (id: string | null) => `s-${(id ?? "").replace(/[^A-Za-z0-9-]/g, (sign) => `_${sign.charCodeAt(0).toString(16)}`)}`;

/** The rules of a style of tables. `scope`: the selector of the document. */
export function tableCss(styles: Styles, id: string, scope: string): string {
  const table = `${scope} table.${styleClass(id)}`;
  const cell = "> tbody > tr > td";
  const out: string[] = [];
  for (const { element } of styles.chain(id)) {
    const rules = (from: Element, where: (what: string) => string, whole: boolean) => {
      const own = kid(from, "tcPr");
      const borders = kid(own, "tcBorders") ?? kid(kid(from, "tblPr"), "tblBorders");
      const css: string[] = [];
      const fill = styles.theme.of(kid(own, "shd"), "fill");
      if (fill) css.push(`background-color:${ink(fill)}`);
      if (!whole && borders) css.push(borderCss(readBorders(borders, styles.theme) ?? ""));
      if (css.length) out.push(`${where("")}{${css.join(";")}}`);
      if (whole && borders) out.push(tableBorders(borders, styles.theme, table));
      const text = runCss(readRun(kid(from, "rPr"), styles.theme));
      if (text) out.push(`${where(` p.${styleClass(null)}`)}{${text}}`);
      const para = readPara(kid(from, "pPr"), styles.theme);
      const normal = merged(PARA, ...styles.chain(styles.normal?.id ?? null).map((style) => style.para));
      const space = paraCss({ before: normal.before === null ? para.before : null, after: normal.after === null ? para.after : null, line: normal.line === null ? para.line : null, align: para.align });
      if (space) out.push(`${where(` p.${styleClass(null)}`)}{${space}}`);
    };
    rules(element, (what) => `${table} ${cell}${what}`, true);
    // The rows in turn, from the first one below the header.
    const row = (which: string) => `> tbody > tr:nth-child(${which}) > td`;
    const parts: [string, string, string][] = [
      ["band1Horz", ".hb.fr", row("even")], ["band1Horz", ".hb:not(.fr)", row("odd")], ["band2Horz", ".hb.fr", row("odd")], ["band2Horz", ".hb:not(.fr)", row("even")],
      ["firstCol", ".fc", "> tbody > tr > td:first-child"], ["lastCol", ".lc", "> tbody > tr > td:last-child"],
      ["firstRow", ".fr", "> tbody > tr:first-child > td"], ["lastRow", ".lr", "> tbody > tr:last-child > td"],
    ];
    for (const [name, look, where] of parts) {
      const from = kids(element).find((one) => one.localName === "tblStylePr" && attr(one, "type") === name);
      if (from) rules(from, (what) => `${table}${look} ${where}${what}`, false);
    }
  }
  return out.join("\n");
}
/** Of a table: around it, and between its cells. */
export function tableBorders(borders: Element, theme: Colours, table: string): string {
  const of = (side: string) => {
    const line = kid(borders, side) ?? kid(borders, side === "left" ? "start" : side === "right" ? "end" : side);
    return line ? [attr(line, "val") ?? "none", attr(line, "sz") ?? "4", theme.of(line, "color")?.slice(1) ?? "auto", "0"].join(":") : null;
  };
  const [top, left, bottom, right, h, v] = ["top", "left", "bottom", "right", "insideH", "insideV"].map(of);
  const rule = (where: string, sides: Record<string, string | null | undefined>) => {
    const css = Object.entries(sides).flatMap(([side, line]) => (line ? [borderCss(`${side}:${line}`)] : []));
    return css.length ? `${table} > tbody > ${where}{${css.join(";")}}` : "";
  };
  return [rule("tr > td", { top: h, bottom: h, left: v, right: v }), rule("tr:first-child > td", { top }), rule("tr:last-child > td", { bottom }), rule("tr > td:first-child", { left }), rule("tr > td:last-child", { right })].filter(Boolean).join("\n");
}
