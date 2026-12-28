// How JSON looks: the colours of its text, and what a value says about itself.
import type { Node } from "jsonc-parser";
import type { Part, Syntax } from "../../opener/source-lines";

/** A line longer than this has one colour: each piece is an element. */
const LONGEST = 20_000;
const WORD = /("(?:[^"\\]|\\.)*"?)(\s*:)?|(\/\/.*|\/\*.*?(?:\*\/|$))|(-?\d[\w.+-]*)|\b(true|false|null)\b|[{}[\],:]+/g;

/** The state is "/*" in a comment of more than one line. */
export const json: Syntax = {
  stateAfter(line, state) {
    if (!state && (!line.includes("/*") || line.length > LONGEST)) return "";
    let rest = line;
    if (state) {
      const end = line.indexOf("*/");
      if (end < 0) return state;
      rest = line.slice(end + 2);
    }
    let open = false;
    for (const { 3: comment } of rest.matchAll(WORD)) if (comment?.startsWith("/*")) open = comment.length < 4 || !comment.endsWith("*/");
    return open ? "/*" : "";
  },
  partsOf(line, state) {
    if (!line) return [];
    if (line.length > LONGEST) return [[line, ""]];
    const parts: Part[] = [];
    let at = 0;
    if (state) {
      const end = line.indexOf("*/");
      if (end < 0) return [[line, "meta"]];
      at = end + 2;
      parts.push([line.slice(0, at), "meta"]);
    }
    WORD.lastIndex = at;
    for (let match = WORD.exec(line); match; match = WORD.exec(line)) {
      if (match.index > at) parts.push([line.slice(at, match.index), ""]);
      const [word, text, colon, comment, number, literal] = match;
      if (text !== undefined) {
        parts.push([text, colon === undefined ? "tag" : "head"]);
        if (colon !== undefined) parts.push([colon, "sign"]);
      } else parts.push([word, comment ? "meta" : number ? "code" : literal ? "strong" : "sign"]);
      at = match.index + word.length;
    }
    if (at < line.length) parts.push([line.slice(at), ""]);
    return parts;
  },
};

export interface Hint {
  /** A colour, to show it. */
  color?: string;
  text?: string;
  /** An address that can be opened. */
  link?: string;
}

const COLOR = /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|hsl)a?\([\d\s.,%/deg-]{5,40}\))$/i;
const DATE = /^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?$/;
const TIME_KEY = /time|date|stamp|epoch|expir|since|until|(?:^|[_a-z])(?:at|ts|iat|exp|nbf)$|^(?:created|updated|modified)/i;
let written: Intl.DateTimeFormat | undefined;
const dateText = (date: Date) => (Number.isNaN(date.getTime()) ? undefined : (written ??= new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" })).format(date));

/** What to show beside a value. `key`: whole numbers can be a time, when their name says so. */
export function hintOf(value: Node, key: string | null): Hint | null {
  if (value.type === "string") {
    const text = value.value as string;
    if (text.length < 45 && COLOR.test(text)) return { color: text };
    if (text.length < 40 && text.length > 10 && DATE.test(text)) return { text: dateText(new Date(text)) };
    if (/^(?:https?:\/\/|mailto:)[^\s]+$/i.test(text) && text.length < 2000) return { link: text };
    return text.length > 60 || text.includes("\n") ? { text: `${text.length.toLocaleString("en")} letters${text.includes("\n") ? `, ${text.split("\n").length} lines` : ""}` } : null;
  }
  if (value.type !== "number" || !Number.isInteger(value.value)) return null;
  const number = value.value as number;
  if (number > 1e12 && number < 4.2e12) return { text: dateText(new Date(number)) };
  return number > 1e8 && number < 4.2e9 && key !== null && TIME_KEY.test(key) ? { text: dateText(new Date(number * 1000)) } : null;
}
