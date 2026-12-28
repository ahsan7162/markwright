// Changes of the look of text, as changes of its XML: what the tools do not know about stays on it.
import { colorXml, hexOf, type Scene } from "./scene";
import { inlinesOf, LINK_ATTRIBUTE, levelOf, paragraphLook, paragraphsOf, runLook, type ParagraphLook, type TextLook } from "./text";
import { A, at, FILL_NAMES, make, num, part, put, strip, write } from "./xml";

export interface TextChange {
  run?(rPr: Element): void;
  paragraph?(pPr: Element): void;
}
/** Null: not the same for all of it. */
export interface TextState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  size: number | null;
  font: string | null;
  color: string | null;
  highlight: string | null;
  link: string | null;
  align: ParagraphLook["align"] | null;
  bullet: "none" | "char" | "auto";
  spacing: number | null;
}

export const setBold = (on: boolean): TextChange => ({ run: (el) => write(el, { b: on ? 1 : 0 }) });
export const setItalic = (on: boolean): TextChange => ({ run: (el) => write(el, { i: on ? 1 : 0 }) });
export const setUnderline = (on: boolean): TextChange => ({ run: (el) => write(el, { u: on ? "sng" : "none" }) });
export const setStrike = (on: boolean): TextChange => ({ run: (el) => write(el, { strike: on ? "sngStrike" : "noStrike" }) });
export const setSize = (points: number): TextChange => ({ run: (el) => write(el, { sz: points * 100 }) });
export const setFont = (name: string): TextChange => ({
  run: (el) => {
    strip(el, "latin", "ea", "cs", "sym");
    put(el, make(el, A, "latin", { typeface: name }));
    if (name.startsWith("+")) for (const other of ["ea", "cs"]) put(el, make(el, A, other, { typeface: name.replace("-lt", `-${other}`) }));
    else put(el, make(el, A, "cs", { typeface: name }));
  },
});
export const setColor = (hex: string | null, scene: Scene): TextChange => ({
  run: (el) => {
    strip(el, ...FILL_NAMES);
    if (hex) put(el, part(el, `<a:solidFill>${colorXml(hex, scene)}</a:solidFill>`));
  },
});
export const setHighlight = (hex: string | null): TextChange => ({
  run: (el) => {
    strip(el, "highlight");
    if (hex) put(el, part(el, `<a:highlight><a:srgbClr val="${hex.slice(1).toUpperCase()}"/></a:highlight>`));
  },
});
/** An address, or `#` and the part of a slide. Null takes the link away. */
export const setLink = (to: string | null): TextChange => ({
  run: (el) => {
    strip(el, "hlinkClick");
    if (to === null) return;
    put(el, make(el, A, "hlinkClick", { [LINK_ATTRIBUTE]: to, action: to.startsWith("#") ? "ppaction://hlinksldjump" : null }));
  },
});
export const NO_LOOK: TextChange = {
  run: (el) => {
    const link = at(el, "hlinkClick");
    for (const { name } of Array.from(el.attributes)) if (!/^(lang|altLang|xmlns)/.test(name)) el.removeAttribute(name);
    el.replaceChildren(...(link ? [link] : []));
  },
};

export const setAlign = (align: ParagraphLook["align"]): TextChange => ({ paragraph: (el) => write(el, { algn: { left: "l", center: "ctr", right: "r", justify: "just" }[align] }) });
/** 1 is one line. */
export const setSpacing = (lines: number): TextChange => ({
  paragraph: (el) => {
    strip(el, "lnSpc");
    put(el, part(el, `<a:lnSpc><a:spcPct val="${Math.round(lines * 100000)}"/></a:lnSpc>`));
  },
});
const BULLETS = ["buClrTx", "buSzTx", "buNone", "buAutoNum", "buChar", "buBlip", "buFont", "buFontTx"];
/** `sign`: a character, or a kind of number such as `arabicPeriod`. */
export const setBullet = (kind: "none" | "char" | "auto", look: TextLook, sign = kind === "auto" ? "arabicPeriod" : "•"): TextChange => ({
  paragraph: (el) => {
    strip(el, ...BULLETS);
    const { bullet, indent } = paragraphLook(el, look);
    if (kind === "none") {
      if (bullet) put(el, make(el, A, "buNone"));
      write(el, { marL: 0, indent: 0 });
      return;
    }
    put(el, make(el, A, "buFont", { typeface: kind === "auto" ? "+mj-lt" : "Arial" }));
    put(el, kind === "auto" ? make(el, A, "buAutoNum", { type: sign }) : make(el, A, "buChar", { char: sign }));
    // The sign hangs before the text. A list in a layout has its own room for it.
    if (indent >= 0 || el.getAttribute("indent") === "0") {
      const room = kind === "auto" ? 342900 : 285750;
      write(el, { marL: null, indent: null });
      if (paragraphLook(el, look).indent >= 0) write(el, { marL: levelOf(el) * 457200 + room, indent: -room });
    }
  },
});
export const setLevel = (by: 1 | -1): TextChange => ({
  paragraph: (el) => {
    const now = levelOf(el);
    const next = Math.min(8, Math.max(0, now + by));
    if (next === now) return;
    write(el, { lvl: next || null, marL: el.hasAttribute("marL") ? Math.max(0, num(el, "marL") + (next - now) * 457200) : null });
  },
});

const same = <T>(values: readonly T[]): T | null => (values.length && values.every((value) => value === values[0]) ? values[0]! : null);
/** At most this many are looked at: all of a long text would be slow, and the answer is nearly always the same. */
const MOST = 300;
export function stateOf(runs: readonly { rPr: Element | null; level: number }[], paragraphs: readonly (Element | null)[], look: TextLook): TextState {
  const looks = runs.slice(0, MOST).map(({ rPr, level }) => runLook(rPr, level, look));
  const all = paragraphs.slice(0, MOST).map((pPr) => paragraphLook(pPr, look));
  const color = same(looks.map((one) => hexOf(one.color)));
  const kinds = same(all.map(({ bullet }) => (!bullet ? "none" : bullet.auto ? "auto" : "char")));
  return {
    bold: looks.length > 0 && looks.every((one) => one.bold),
    italic: looks.length > 0 && looks.every((one) => one.italic),
    underline: looks.length > 0 && looks.every((one) => one.underline),
    strike: looks.length > 0 && looks.every((one) => one.strike),
    size: same(looks.map((one) => one.size)),
    font: same(looks.map((one) => one.font)),
    color,
    highlight: same(looks.map((one) => (one.highlight ? hexOf(one.highlight) : ""))) || null,
    link: same(looks.map((one) => one.link)),
    align: same(all.map((one) => one.align)),
    bullet: (kinds as TextState["bullet"] | null) ?? "none",
    spacing: same(all.map((one) => one.spacing)),
  };
}
export function stateOfBody(body: Element, look: TextLook): TextState {
  const list = paragraphsOf(body);
  return stateOf(
    list.flatMap((p) => {
      const level = levelOf(at(p, "pPr"));
      const inlines = inlinesOf(p);
      return inlines.length ? inlines.map((el) => ({ rPr: at(el, "rPr"), level })) : [{ rPr: at(p, "endParaRPr"), level }];
    }),
    list.map((p) => at(p, "pPr")),
    look,
  );
}
/** To all of a text. */
export function changeBody(body: Element, change: TextChange) {
  for (const p of paragraphsOf(body)) {
    if (change.run) {
      for (const el of inlinesOf(p)) {
        if (!["r", "br", "fld"].includes(el.localName)) continue;
        let rPr = at(el, "rPr");
        if (!rPr) el.prepend((rPr = make(el, A, "rPr")));
        change.run(rPr);
      }
      const end = at(p, "endParaRPr") ?? (inlinesOf(p).length ? null : put(p, make(p, A, "endParaRPr")));
      if (end) change.run(end);
      if (end) strip(end, "hlinkClick");
    }
    if (change.paragraph) {
      let pPr = at(p, "pPr");
      if (!pPr) p.prepend((pPr = make(p, A, "pPr")));
      change.paragraph(pPr);
    }
  }
}

export type Anchor = "t" | "ctr" | "b";
export const setAnchor = (body: Element, anchor: Anchor) => write(at(body, "bodyPr") ?? put(body, make(body, A, "bodyPr")), { anchor });
export function setFit(body: Element, fit: "none" | "shrink" | "grow") {
  const bodyPr = at(body, "bodyPr")!;
  strip(bodyPr, "noAutofit", "normAutofit", "spAutoFit");
  put(bodyPr, make(bodyPr, A, { none: "noAutofit", shrink: "normAutofit", grow: "spAutoFit" }[fit]));
}
