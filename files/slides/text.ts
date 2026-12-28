// How a text looks: each paragraph and run says only what is different from its place in the layout, the master or the
// defaults. What a level gives goes on the paragraph's element, and a run adds what it says itself, so the drawn text
// and the text being edited are the same elements.
import type { CSSProperties } from "react";
import { PX_PER_PT } from "../office/package";
import { ancestorsOf, colorOf, css, kinOf, placeholderOf, rgbOf, type Rgba, type Scene } from "./scene";
import { at, flag, kids, num, rid } from "./xml";

export interface TextLook {
  scene: Scene;
  /** Lists of `lvl1pPr` to `lvl9pPr`, the nearest first. */
  near: Element[];
  /** From the shape's style, or the style of its table. */
  style: { color: Rgba | null; font: string | null; bold?: boolean; italic?: boolean };
  far: Element[];
  /** Notes: no sizes, fonts and colours. */
  plain?: boolean;
}
export interface BodyLook {
  insets: [left: number, top: number, right: number, bottom: number];
  anchor: "t" | "ctr" | "b";
  middle: boolean;
  wrap: boolean;
  vertical: "" | "vert" | "vert270";
  /** Shrink the text, or grow the shape. */
  fit: "none" | "shrink" | "grow";
  scale: number;
  tighter: number;
  columns: number;
}
export type Style = CSSProperties & Record<`--${string}`, string | number>;

const defaults = (scene: Scene) => at(scene.deck.xml(scene.deck.presentation).documentElement, "defaultTextStyle");
const found = (list: (Element | null | undefined)[]) => list.filter((el): el is Element => Boolean(el));
export const bodyOf = (shape: Element) => at(shape, "txBody");

export function lookOf(shape: Element, scene: Scene): TextLook {
  const ph = placeholderOf(shape);
  const up = ancestorsOf(shape, scene);
  const kin = ph && kinOf(up[0] ? placeholderOf(up[0])! : ph);
  const styles = ph && scene.master ? at(scene.deck.xml(scene.master).documentElement, "txStyles", kin === "title" ? "titleStyle" : kin === "body" ? "bodyStyle" : "otherStyle") : null;
  const ref = at(shape, "style", "fontRef");
  return {
    scene,
    near: found([...[shape, ...up].map((one) => at(bodyOf(one), "lstStyle")), styles]),
    style: { color: colorOf(ref, scene), font: ref ? (ref.getAttribute("idx") === "major" ? scene.theme.major : scene.theme.minor) : null },
    far: found([defaults(scene)]),
  };
}

export function bodyLook(shape: Element, scene: Scene): BodyLook {
  const list = [shape, ...ancestorsOf(shape, scene)].map((one) => at(bodyOf(one), "bodyPr")).filter((el): el is Element => el !== null);
  const get = (name: string) => list.find((el) => el.hasAttribute(name))?.getAttribute(name) ?? null;
  const inset = (name: string, otherwise: number) => Number(get(name) ?? otherwise) / 9525 || 0;
  const fit = list.flatMap(kids).find(({ localName }) => /^(no|norm)Autofit$|^spAutoFit$/.test(localName));
  const anchor = get("anchor");
  const vertical = get("vert");
  return {
    insets: [inset("lIns", 91440), inset("tIns", 45720), inset("rIns", 91440), inset("bIns", 45720)],
    anchor: anchor === "ctr" || anchor === "b" ? anchor : "t",
    middle: flag(list.find((el) => el.hasAttribute("anchorCtr")), "anchorCtr"),
    wrap: get("wrap") !== "none",
    vertical: vertical === "vert270" ? "vert270" : vertical && vertical !== "horz" ? "vert" : "",
    fit: fit?.localName === "normAutofit" ? "shrink" : fit?.localName === "spAutoFit" ? "grow" : "none",
    scale: fit?.localName === "normAutofit" ? num(fit, "fontScale", 100000) / 100000 : 1,
    tighter: fit?.localName === "normAutofit" ? num(fit, "lnSpcReduction") / 100000 : 0,
    columns: Math.max(1, Number(get("numCol")) || 1),
  };
}

export const levelOf = (pPr: Element | null) => Math.min(8, Math.max(0, num(pPr, "lvl")));
const listed = (lists: Element[], level: number) => found(lists.map((list) => at(list, `lvl${level + 1}pPr`)));

// Fonts

const SERIF = /times|georgia|cambria|garamond|palatino|roman|book|serif|baskerville|didot|century/i;
const MONO = /courier|consol|mono|menlo|lucida console/i;
/** Free fonts with the same widths, for those many computers don't have. */
const ALIKE: Record<string, string> = { Calibri: "Carlito", Cambria: "Caladea", Arial: "Liberation Sans, Helvetica", "Times New Roman": "Liberation Serif", Aptos: "Inter" };
export const fontCss = (name: string) => `"${name.replace(/["\\;{}<>]/g, "")}"${ALIKE[name] ? `, ${ALIKE[name]}` : ""}, ${MONO.test(name) ? "monospace" : SERIF.test(name) && !/sans/i.test(name) ? "serif" : "sans-serif"}`;
export const fontName = (typeface: string, scene: Scene) => (/^\+mj/.test(typeface) ? scene.theme.major : /^\+mn/.test(typeface) ? scene.theme.minor : typeface);

// Runs

export interface RunLook {
  /** In points. */
  size: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  font: string;
  color: Rgba;
  highlight: Rgba | null;
  link: string | null;
}
/** `LINK_ATTRIBUTE` holds the address while a text is being edited; the file has the id of a relationship. */
export const LINK_ATTRIBUTE = "bbmd-to";
export function linkOf(rPr: Element | null, scene: Scene): string | null {
  const el = at(rPr, "hlinkClick");
  if (!el) return null;
  if (el.hasAttribute(LINK_ATTRIBUTE)) return el.getAttribute(LINK_ATTRIBUTE);
  const rel = scene.deck.relOf(scene.path, rid(el));
  return rel ? (rel.external ? rel.target : `#${rel.target}`) : "";
}
const isUnder = (value: string | null) => value !== null && value !== "none";
const isStruck = (value: string | null) => value !== null && value !== "noStrike";

/** With all it gets from its level. */
export function runLook(rPr: Element | null, level: number, look: TextLook): RunLook {
  const { scene, style } = look;
  const near = found([rPr, ...listed(look.near, level).map((el) => at(el, "defRPr"))]);
  const far = found(listed(look.far, level).map((el) => at(el, "defRPr")));
  const every = [...near, ...far];
  const get = (name: string) => every.find((el) => el.hasAttribute(name))?.getAttribute(name) ?? null;
  const on = (name: string, styled?: boolean) => {
    const el = near.find((one) => one.hasAttribute(name));
    return el ? flag(el, name) : (styled ?? flag(far.find((one) => one.hasAttribute(name)), name));
  };
  const colorIn = (list: Element[]) => list.map((el) => colorOf(at(el, "solidFill") ?? at(el, "gradFill", "gsLst", "gs"), scene)).find(Boolean) ?? null;
  const fontIn = (list: Element[]) => list.map((el) => at(el, "latin")?.getAttribute("typeface")).find(Boolean) ?? null;
  const link = linkOf(rPr, scene);
  return {
    size: (Number(get("sz")) || 1800) / 100,
    bold: on("b", style.bold),
    italic: on("i", style.italic),
    underline: isUnder(get("u")) || link !== null,
    strike: isStruck(get("strike")),
    font: fontName(fontIn(near) ?? style.font ?? fontIn(far) ?? "+mn-lt", scene),
    color: (link !== null ? rgbOf(scene.theme.colors[scene.map.hlink ?? "hlink"]!) : colorIn(near)) ?? style.color ?? colorIn(far) ?? rgbOf(scene.theme.colors[scene.map.tx1!] ?? "#000000"),
    highlight: colorOf(at(rPr, "highlight"), scene),
    link,
  };
}

/** Only what the run says itself. `fit` in the CSS: the text shrinks to fit its shape. */
export function runStyle(rPr: Element | null, look: TextLook): Style {
  const style: Style = {};
  if (!rPr) return style;
  const { scene } = look;
  const link = linkOf(rPr, scene) !== null;
  if (rPr.hasAttribute("b")) style.fontWeight = flag(rPr, "b") ? 700 : 400;
  if (rPr.hasAttribute("i")) style.fontStyle = flag(rPr, "i") ? "italic" : "normal";
  const lines = [isUnder(rPr.getAttribute("u")) || link ? "underline" : "", isStruck(rPr.getAttribute("strike")) ? "line-through" : ""].filter(Boolean).join(" ");
  if (lines) style.textDecorationLine = lines;
  if (look.plain) return style;
  const color = link ? rgbOf(scene.theme.colors[scene.map.hlink ?? "hlink"]!) : colorOf(at(rPr, "solidFill") ?? at(rPr, "gradFill", "gsLst", "gs"), scene);
  if (color) style.color = css(color);
  if (Number(rPr.getAttribute("sz"))) style["--fs"] = `${(Number(rPr.getAttribute("sz")) / 100) * PX_PER_PT}px`;
  const font = at(rPr, "latin")?.getAttribute("typeface");
  if (font) style.fontFamily = fontCss(fontName(font, scene));
  const highlight = colorOf(at(rPr, "highlight"), scene);
  if (highlight) style.background = css(highlight);
  const raised = num(rPr, "baseline");
  if (raised) Object.assign(style, { "--raised": 0.66, verticalAlign: `${raised / 1000}%` });
  const caps = rPr.getAttribute("cap");
  if (caps === "all") style.textTransform = "uppercase";
  else if (caps === "small") style.fontVariantCaps = "small-caps";
  if (num(rPr, "spc")) style.letterSpacing = `${(num(rPr, "spc") / 100) * PX_PER_PT}px`;
  return style;
}

// Paragraphs

export interface Bullet {
  char: string | null;
  /** Such as `arabicPeriod`. */
  auto: string | null;
  start: number;
}
export interface ParagraphLook {
  align: "left" | "center" | "right" | "justify";
  /** 1 is one line. Null: a height in points. */
  spacing: number | null;
  left: number;
  indent: number;
  bullet: Bullet | null;
}
const ALIGN: Record<string, ParagraphLook["align"]> = { ctr: "center", r: "right", just: "justify", dist: "justify", justLow: "justify" };
// Signs of picture fonts, which are letters in other fonts.
const SIGNS: Record<string, Record<string, string>> = {
  wingdings: { "§": "▪", "Ø": "➢", "ü": "✓", q: "❑", v: "❖", n: "■", l: "●", "à": "➔", "è": "➔", w: "⬥", u: "◆", o: "□", "¨": "□", "þ": "☑", "ý": "☒", "Ÿ": "•" },
  symbol: { "·": "•" },
};
const sourcesOf = (pPr: Element | null, look: TextLook) => found([pPr, ...listed(look.near, levelOf(pPr)), ...listed(look.far, levelOf(pPr))]);

export function paragraphLook(pPr: Element | null, look: TextLook): ParagraphLook {
  const sources = sourcesOf(pPr, look);
  const get = (name: string) => sources.find((el) => el.hasAttribute(name))?.getAttribute(name) ?? null;
  const child = (name: string) => sources.map((el) => at(el, name)).find(Boolean) ?? null;
  const kind = sources.flatMap((el) => kids(el)).find(({ localName }) => /^bu(None|Char|AutoNum|Blip)$/.test(localName));
  const lines = child("lnSpc");
  return {
    align: ALIGN[get("algn") ?? ""] ?? (get("rtl") === "1" && !get("algn") ? "right" : "left"),
    spacing: at(lines, "spcPts") ? null : num(at(lines, "spcPct"), "val", 100000) / 100000,
    left: Number(get("marL") ?? 0) / 9525,
    indent: Number(get("indent") ?? 0) / 9525,
    bullet: !kind || kind.localName === "buNone" ? null : { char: kind.localName === "buAutoNum" ? null : signOf(kind.getAttribute("char") ?? "•", sources), auto: kind.localName === "buAutoNum" ? kind.getAttribute("type") : null, start: num(kind, "startAt", 1) },
  };
}
function signOf(char: string, sources: Element[]): string {
  const font = sources.map((el) => at(el, "buFont")?.getAttribute("typeface")).find(Boolean)?.toLowerCase() ?? "";
  const signs = font.startsWith("wingdings") ? SIGNS.wingdings! : font.startsWith("symbol") ? SIGNS.symbol! : null;
  if (!signs) return char;
  // Some files have the sign's code in the private part of Unicode.
  const code = char.charCodeAt(0);
  return signs[code >= 0xf000 && code <= 0xf0ff ? String.fromCharCode(code - 0xf000) : char] ?? "•";
}

const letters = (n: number) => String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.ceil(n / 26));
const roman = (n: number) => [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]].reduce((out, [value, sign]) => { while (n >= (value as number)) { out += sign; n -= value as number; } return out; }, "");
export function numberText(type: string, n: number): string {
  const word = type.startsWith("alpha") ? letters(n) : type.startsWith("roman") ? roman(n) : String(n);
  const cased = /^(alpha|roman)Uc/.test(type) ? word.toUpperCase() : word;
  return type.endsWith("ParenBoth") ? `(${cased})` : type.endsWith("ParenR") ? `${cased})` : type.endsWith("Plain") ? cased : `${cased}.`;
}
/** The sign before each paragraph, or "". Numbers go on past deeper levels. */
export function signsOf(list: readonly { level: number; bullet: Bullet | null; empty: boolean }[]): string[] {
  const counts: ({ type: string; n: number } | null)[] = [];
  return list.map(({ level, bullet, empty }) => {
    counts.length = level + 1;
    if (!bullet?.auto) {
      counts[level] = null;
      return empty ? "" : (bullet?.char ?? "");
    }
    if (empty) return "";
    const before = counts[level];
    const now = before?.type === bullet.auto ? { type: bullet.auto, n: before.n + 1 } : { type: bullet.auto, n: bullet.start };
    counts[level] = now;
    return numberText(now.type, now.n);
  });
}

const space = (el: Element | null, size: number) => {
  const points = at(el, "spcPts");
  if (points) return `calc(${(num(points, "val") / 100) * PX_PER_PT}px * var(--fit, 1))`;
  const share = num(at(el, "spcPct"), "val") / 100000;
  return share ? `calc(${share * size * 1.2 * PX_PER_PT}px * var(--fit, 1))` : 0;
};
/** `runs`: the `rPr` of each run in it, or the one at its end when it is empty. */
export function paragraphStyle(pPr: Element | null, runs: readonly (Element | null)[], look: TextLook, tighter = 0): Style {
  const { align, left, indent, bullet } = paragraphLook(pPr, look);
  const level = levelOf(pPr);
  const style: Style = {};
  if (left) style.paddingLeft = left;
  if (indent) style.textIndent = indent;
  if (align !== "left") style.textAlign = align;
  const sources = sourcesOf(pPr, look);
  if (sources.find((el) => el.hasAttribute("rtl"))?.getAttribute("rtl") === "1") Object.assign(style, { direction: "rtl", paddingLeft: undefined, paddingRight: left });
  if (bullet) style["--bw"] = `${Math.max(0, -indent)}px`;
  if (look.plain) return style;
  const given = runLook(null, level, look);
  Object.assign(style, { "--fs": `${given.size * PX_PER_PT}px`, color: css(given.color), fontFamily: fontCss(given.font) });
  if (given.bold) style.fontWeight = 700;
  if (given.italic) style.fontStyle = "italic";
  // The line is as high as its largest text, also when all of it is smaller than the level says.
  const sizes = runs.map((rPr) => Number(rPr?.getAttribute("sz")) / 100 || given.size);
  style["--least"] = `${Math.min(...(sizes.length ? sizes : [given.size])) * PX_PER_PT}px`;
  const child = (name: string) => sources.map((el) => at(el, name)).find(Boolean) ?? null;
  const lines = child("lnSpc");
  const exact = at(lines, "spcPts");
  const share = num(at(lines, "spcPct"), "val", 100000) / 100000 - tighter;
  if (exact) style.lineHeight = `calc(${(num(exact, "val") / 100) * PX_PER_PT}px * var(--fit, 1))`;
  else if (Math.abs(share - 1) > 0.001) style.lineHeight = Math.round(share * 1.2 * 1000) / 1000;
  const size = sizes[0] ?? given.size;
  const [before, after] = [space(child("spcBef"), size), space(child("spcAft"), size)];
  if (before) style.paddingTop = before;
  if (after) style.paddingBottom = after;
  if (bullet) {
    const first = runs.length ? runLook(runs[0]!, level, look) : given;
    const color = colorOf(child("buClr"), look.scene) ?? first.color;
    const scale = num(child("buSzPct"), "val", 100000) / 100000;
    const points = num(child("buSzPts"), "val") / 100;
    style["--bs"] = `${(points || first.size * scale) * PX_PER_PT}px`;
    style["--bc"] = css(color);
  }
  return style;
}

/** Sets a style on an element of its own, so a name from the file can't add other rules. */
export function styleText(style: Style): string {
  const el = document.createElement("i");
  for (const [name, value] of Object.entries(style)) {
    if (value === undefined || value === null) continue;
    if (name.startsWith("--")) el.style.setProperty(name, String(value));
    else (el.style as unknown as Record<string, string>)[name] = typeof value === "number" && /^(padding|textIndent)/.test(name) ? `${value}px` : String(value);
  }
  return el.getAttribute("style") ?? "";
}

/** The runs of a paragraph, and what else is in its line. */
export const inlinesOf = (p: Element) => kids(p).filter(({ localName }) => localName !== "pPr" && localName !== "endParaRPr");
export const paragraphsOf = (body: Element | null) => kids(body).filter(({ localName }) => localName === "p");
export const textOfInline = (el: Element): string => (el.localName === "br" ? "\n" : el.localName === "r" || el.localName === "fld" ? (at(el, "t")?.textContent ?? "") : "");
export const plainText = (body: Element | null) => paragraphsOf(body).map((p) => inlinesOf(p).map(textOfInline).join("")).join("\n");
