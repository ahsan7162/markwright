// Where a value is, as a path other programs know, and the values such a path finds.
import type { Node } from "jsonc-parser";
import type { Doc } from "./doc";
import { isBranch, itemOf, keyOf, valueOf } from "./edit";

export type Step = string | number;

export function stepsOf(value: Node): Step[] {
  const steps: Step[] = [];
  for (let item = itemOf(value); item.parent; item = itemOf(item.parent)) steps.unshift(keyOf(item) ?? item.parent.children!.indexOf(item));
  return steps;
}

const NAME = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;
const written = (steps: readonly Step[]) => steps.map((step) => (typeof step === "number" ? `[${step}]` : NAME.test(step) ? `.${step}` : `[${JSON.stringify(step)}]`)).join("");
/** Such as `$.users[0].name`. */
export const jsonPath = (steps: readonly Step[]) => `$${written(steps)}`;
/** Where it is for someone who reads the file: `line 4, $.name` when each line is a value of its own. */
export function placeText(doc: Doc, steps: readonly Step[]): string {
  const line = typeof steps[0] === "number" ? doc.lines?.[steps[0]] : undefined;
  return line === undefined ? jsonPath(steps) : `line ${line}${steps.length > 1 ? `, ${jsonPath(steps.slice(1))}` : ""}`;
}
/** The value at a place as `placeText` and the table write it. Of a few rows, the first. */
export function atPlace({ root, lines }: Doc, place: string): Node | undefined {
  if (!root) return undefined;
  const words = lines && /^lines? (\d+)[^$]*(\$.*)?$/.exec(place);
  if (words) {
    const row = root.children![lines.findIndex((line) => line >= Number(words[1]))];
    return row && find(row, words[2] ?? "$")?.[0];
  }
  // Rows of a table are written as `[2:5]`, or with words after the path: the first one, or the list.
  return find(root, place.replace(/, \d+ rows.*$/, "").replace(/\[(\d+)[:,][^\]]*\]/, "[$1]"))?.[0];
}
/** The same in JavaScript, after the name of a variable. */
export const jsPath = (steps: readonly Step[]) => written(steps).replace(/^\./, "");

type Pick = (value: Node) => Node[];
interface Part {
  /** In all that is in it, too, not only at its own level. */
  deep: boolean;
  pick: Pick;
}

const inside = (value: Node) => (isBranch(value) ? value.children!.map(valueOf) : []);
const byKey = (key: string): Pick => (value) => (value.type === "object" ? value.children!.filter((item) => keyOf(item) === key).map(valueOf) : []);
const slice = (from: string, to: string, step: string): Pick => (value) =>
  value.type === "array" ? value.children!.slice(from ? Number(from) : undefined, to ? Number(to) : undefined).filter((_, i) => i % Math.max(1, Number(step) || 1) === 0) : [];

/** Splits where `by` is, but not in quotes. */
const splitBy = (text: string, by: RegExp): string[] => {
  const parts = [""];
  for (const { 0: piece } of text.matchAll(new RegExp(`"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|${by.source}|[^]`, "g"))) {
    if (new RegExp(`^${by.source}$`).test(piece)) parts.push("");
    else parts[parts.length - 1] += piece;
  }
  return parts;
};
const unquoted = (text: string) => text.slice(1, -1).replace(/\\(.)/g, "$1");
const literal = (text: string): unknown => {
  if (/^(["']).*\1$/s.test(text)) return unquoted(text);
  if (/^(?:true|false|null)$/.test(text) || /^-?\d+(?:\.\d+)?(?:e[-+]?\d+)?$/i.test(text)) return JSON.parse(text);
  throw new SyntaxError(text);
};

/** `@.price < 10 && @.name == "x"`. Each side of `&&` and `||` is one comparison, or only a path that has to be there. */
function condition(text: string): (value: Node) => boolean {
  const any = splitBy(text, /\|\|/).map((side) =>
    splitBy(side, /&&/).map((test) => {
      const match = /^\s*(!?)\s*@((?:\.[\p{L}\p{N}_$-]+|\[(?:\d+|"[^"]*"|'[^']*')\])*)\s*(?:(==|!=|<=|>=|<|>)\s*(.+?))?\s*$/su.exec(test);
      if (!match) throw new SyntaxError(test);
      const [, not, path, sign, other] = match;
      const parts = partsOf(path!);
      const wanted = sign ? literal(other!) : undefined;
      return (value: Node) => {
        const [found] = run(value, parts);
        if (!sign) return (found !== undefined) !== (not === "!");
        if (!found) return sign === "!=";
        const it = found.value as string | number | boolean | null;
        if (sign === "==" || sign === "!=") return (!isBranch(found) && it === wanted) === (sign === "==");
        if (typeof it !== typeof wanted || (typeof it !== "number" && typeof it !== "string")) return false;
        return sign === "<" ? it < wanted! : sign === "<=" ? it <= wanted! : sign === ">" ? it > wanted! : it >= wanted!;
      };
    }),
  );
  return (value) => any.some((all) => all.every((test) => test(value)));
}

function pickOf(text: string): Pick {
  const word = text.trim();
  if (word === "*") return inside;
  if (word[0] === "?") {
    const holds = condition(word.slice(1).trim().replace(/^\((.*)\)$/s, "$1"));
    return (value) => inside(value).filter(holds);
  }
  const range = /^(-?\d*)\s*:\s*(-?\d*)(?:\s*:\s*(\d*))?$/.exec(word);
  if (range) return slice(range[1]!, range[2]!, range[3] ?? "");
  const picks = splitBy(word, /,/).map((one): Pick => {
    const name = one.trim();
    if (/^(["']).*\1$/s.test(name)) return byKey(unquoted(name));
    if (!/^-?\d+$/.test(name)) throw new SyntaxError(name);
    return (value) => (value.type === "array" ? [value.children!.at(Number(name))].filter((item) => item !== undefined) : []);
  });
  return (value) => picks.flatMap((pick) => pick(value));
}

function partsOf(path: string): Part[] {
  const parts: Part[] = [];
  let at = 0;
  while (at < path.length) {
    const deep = path.startsWith("..", at);
    if (deep) at += path[at + 2] === "[" ? 2 : 1;
    if (path[at] === "[") {
      const { 0: piece } = /^\[(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\[[^\]]*\]|[^[\]"'])*\]/s.exec(path.slice(at)) ?? { 0: "" };
      if (!piece) throw new SyntaxError(path.slice(at));
      parts.push({ deep, pick: pickOf(piece.slice(1, -1)) });
      at += piece.length;
    } else {
      const name = /^\.([^.[\]\s]+)/.exec(path.slice(at));
      if (!name) throw new SyntaxError(path.slice(at));
      parts.push({ deep, pick: name[1] === "*" ? inside : byKey(name[1]!) });
      at += name[0].length;
    }
  }
  return parts;
}

function run(root: Node, parts: readonly Part[]): Node[] {
  let found = [root];
  for (const { deep, pick } of parts) {
    const next = new Set<Node>();
    const visit = (value: Node) => {
      for (const one of pick(value)) next.add(one);
      if (deep) inside(value).forEach(visit);
    };
    found.forEach(visit);
    found = [...next];
  }
  return found;
}

export const isPath = (text: string) => /^\$(?:$|[.[])/.test(text.trim());

/** The values a path like `$.users[*].name` finds, from the top. Null: it isn't such a path. */
export function find(root: Node, path: string): Node[] | null {
  try {
    const found = run(root, partsOf(path.trim().slice(1)));
    return found.sort((a, b) => a.offset - b.offset);
  } catch {
    return null;
  }
}
