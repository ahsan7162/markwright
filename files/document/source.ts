// The XML of one part of a Word file, with the exact text of each element in it. What nobody changed is written back
// as that text, so nothing is lost or rewritten, and a save is only putting strings together.
import { NS, parseXml } from "../office/package";

const WORD = ["http://schemas.openxmlformats.org/wordprocessingml/2006/main", "http://purl.oclc.org/ooxml/wordprocessingml/main"];

/** Where each element starts and ends, and where its content does, in the order of their start tags. */
export function offsetsOf(text: string): Int32Array {
  let out = new Int32Array(1 << 14);
  const open: number[] = [];
  let count = 0;
  let at = text.indexOf("<");
  while (at >= 0) {
    const next = text.charCodeAt(at + 1);
    let end: number;
    if (next === 0x3f) end = text.indexOf("?>", at) + 1; // <?
    else if (next === 0x21) end = text.startsWith("<!--", at) ? text.indexOf("-->", at + 4) + 2 : text.startsWith("<![CDATA[", at) ? text.indexOf("]]>", at) + 2 : text.indexOf(">", at);
    else {
      end = at + 1;
      for (let quote = 0; ; end += 1) {
        const sign = text.charCodeAt(end);
        if (Number.isNaN(sign)) throw new Error("A part of this file is damaged.");
        if (quote) quote = sign === quote ? 0 : quote;
        else if (sign === 0x22 || sign === 0x27) quote = sign;
        else if (sign === 0x3e) break;
      }
      if (next === 0x2f) {
        const from = open.pop()!;
        out[from + 2] = at;
        out[from + 3] = end + 1;
      } else {
        const from = 4 * count;
        count += 1;
        if (from + 4 > out.length) {
          const larger = new Int32Array(out.length * 2);
          larger.set(out);
          out = larger;
        }
        out[from] = at;
        out[from + 1] = end + 1;
        if (text.charCodeAt(end - 1) === 0x2f) {
          out[from + 2] = end + 1;
          out[from + 3] = end + 1;
        } else open.push(from);
      }
    }
    if (end < at) throw new Error("A part of this file is damaged.");
    at = text.indexOf("<", end);
  }
  return out.subarray(0, 4 * count);
}

export class Part {
  readonly root: Element;
  private readonly offsets: Int32Array;
  private readonly places = new Map<Element, number>();

  constructor(readonly path: string, readonly text: string) {
    this.root = parseXml(text).documentElement;
    this.offsets = offsetsOf(text);
    let count = 0;
    const walk = document.createTreeWalker(this.root, NodeFilter.SHOW_ELEMENT);
    for (let element: Node | null = this.root; element; element = walk.nextNode()) this.places.set(element as Element, 4 * count++);
    if (4 * count !== this.offsets.length) throw new Error("A part of this file is damaged.");
    if (!WORD.includes(this.root.lookupNamespaceURI("w") ?? "") || this.root.prefix !== "w") throw new Error("it is in a form of Word file that Markwright doesn't know.");
  }
  private at = (element: Element, which: number) => this.offsets[this.places.get(element)! + which]!;
  /** An element exactly as it is in the file. */
  slice = (element: Element) => this.text.slice(this.at(element, 0), this.at(element, 3));
  /** Its start tag, `<w:p …>`, even when it has no content. */
  open = (element: Element) => this.text.slice(this.at(element, 0), this.at(element, 1)).replace(/\s*\/>$/, ">");
  before = (element: Element) => this.text.slice(0, this.at(element, 1)).replace(/\s*\/>$/, ">");
  after = (element: Element) => (this.at(element, 2) === this.at(element, 3) ? `</${element.tagName}>` : this.text.slice(this.at(element, 2), this.at(element, 3))) + this.text.slice(this.at(element, 3));
  /** For an attribute in the namespace of relationships. */
  get relations() {
    return this.root.lookupNamespaceURI("r") ? "" : ` xmlns:r="${NS.r}"`;
  }
}

export const esc = (text: string) => text.replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");

export const kids = (element: Element | null | undefined) => (element ? Array.from(element.children) : []);
export function kid(element: Element | null | undefined, name: string): Element | null {
  for (let child = element?.firstElementChild ?? null; child; child = child.nextElementSibling) if (child.localName === name) return child;
  return null;
}
/** An attribute of Word's own, with or without its `w:`. */
export const attr = (element: Element | null | undefined, name: string): string | null => element?.getAttribute(`w:${name}`) ?? element?.getAttribute(name) ?? null;
export const val = (element: Element | null | undefined, name: string) => attr(kid(element, name), "val");
/** `<w:b/>` is on, and `<w:b w:val="0"/>` is off. Null: it isn't said. */
export function flag(element: Element | null | undefined, name: string): boolean | null {
  const child = kid(element, name);
  return child ? !/^(?:0|false|off)$/.test(attr(child, "val") ?? "") : null;
}
export const number = (text: string | null | undefined): number | null => (text != null && /^-?\d+(?:\.\d+)?/.test(text) ? parseFloat(text) : null);
/** Of twentieths of a point, or `12pt` in Strict files. */
export function points(text: string | null | undefined): number | null {
  const value = number(text);
  if (value === null) return null;
  const unit = /[a-z]+$/.exec(text!)?.[0];
  return unit ? value * ({ pt: 1, in: 72, cm: 72 / 2.54, mm: 72 / 25.4, pc: 12, pi: 12 }[unit] ?? 1) : value / 20;
}
export const twips = (value: number) => String(Math.round(value * 20));
export const hexOf = (text: string | null | undefined): string | null => (text && /^#?[0-9a-f]{6}$/i.test(text) ? `#${text.replace("#", "").toLowerCase()}` : null);
/** With an attribute of a tag in it set. */
export function withAttr(tag: string, name: string, value: string): string {
  const pattern = new RegExp(`(\\s${name}\\s*=\\s*)(?:"[^"]*"|'[^']*')`);
  return pattern.test(tag) ? tag.replace(pattern, (_, before: string) => `${before}"${esc(value)}"`) : tag.replace(/\s*(\/?>)$/, (_, end: string) => ` ${name}="${esc(value)}"${end}`);
}
export const withoutAttrs = (tag: string, names: RegExp) => tag.replace(/\s([\w:]+)\s*=\s*(?:"[^"]*"|'[^']*')/g, (all, name: string) => (names.test(name) ? "" : all));
