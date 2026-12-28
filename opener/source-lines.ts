// The colours of the source view, line by line. Only colours: nothing here decides what a file means.
// What a line is can depend on the ones above it (a code block, the properties at the top), so each has a state.

/** "" text, "front" the properties at the top, "<!--" a comment, "$$" a formula, else the fence of a code block. */
export type LineState = string;
export type Part = [text: string, kind: "" | "sign" | "head" | "code" | "link" | "strong" | "tag" | "meta" | "error"];

const FENCE = /^(?:[ \t>]|[-*+] |\d+[.)] )*(`{3,}(?!.*`)|~{3,})/;
const INLINE = /(`+)(?!`).*?[^`]\1(?!`)|\*\*(?=\S).+?\*\*|__(?=\S).+?__|!?\[[^\]\n]*\](?:\([^)\n]*\)|\[[^\]\n]*\]|:)|<!--.*?-->|<\/?[A-Za-z][^<>]*>|https?:\/\/[^\s<>)]+/g;

const inline = (text: string): Part[] => {
  const parts: Part[] = [];
  let at = 0;
  for (const { 0: found, index } of text.matchAll(INLINE)) {
    if (index > at) parts.push([text.slice(at, index), ""]);
    parts.push([found, found[0] === "`" ? "code" : found[0] === "*" || found[0] === "_" ? "strong" : found.startsWith("<!--") ? "meta" : found[0] === "<" ? "tag" : "link"]);
    at = index + found.length;
  }
  if (at < text.length) parts.push([text.slice(at), ""]);
  return parts;
};

/** The state after this line. */
export function stateAfter(line: string, state: LineState, first: boolean): LineState {
  if (first && /^---\s*$/.test(line)) return "front";
  if (state === "front") return /^(?:---|\.\.\.)\s*$/.test(line) ? "" : state;
  if (state === "<!--") return line.includes("-->") ? "" : state;
  if (state === "$$") return /\$\$\s*$/.test(line) ? "" : state;
  const fence = FENCE.exec(line)?.[1];
  if (state) return fence && fence[0] === state[0] && fence.length >= state.length && line.trimEnd().endsWith(fence) ? "" : state;
  if (fence) return fence;
  if (/^\s{0,3}\$\$(?!.*\$\$)/.test(line)) return "$$";
  return line.lastIndexOf("<!--") > line.lastIndexOf("-->") ? "<!--" : "";
}

export function partsOf(line: string, state: LineState, after: LineState): Part[] {
  if (!line) return [];
  if (state === "front" || after === "front") {
    const key = /^(\s*(?:- )?)([\w-]+:)(.*)$/.exec(line);
    return key ? [[key[1]!, "meta"], [key[2]!, "tag"], [key[3]!, ""]] : [[line, "meta"]];
  }
  if (state === "<!--" || after === "<!--") return [[line, "meta"]];
  if (state || after) return [[line, state && after ? "code" : "sign"]];
  if (/^ {0,3}#{1,6}(?:\s|$)/.test(line)) return [[line, "head"]];
  const [, sign = "", rest = ""] = /^((?:\s*(?:>|[-*+](?=\s)|\d+[.)](?=\s))\s*(?:\[[ xX]\]\s+)?)*)(.*)$/s.exec(line)!;
  if (!sign && /^\s*(?:[-*_]\s*){3,}$/.test(rest)) return [[line, "sign"]];
  return [...(sign ? [[sign, "sign"] as Part] : []), ...inline(rest)];
}

export interface Syntax {
  stateAfter(line: string, state: LineState, first: boolean): LineState;
  partsOf(line: string, state: LineState, after: LineState): Part[];
}

/** The lines of a text with the state before each. A change only reads what it can have changed. */
export class SourceLines {
  lines: string[] = [""];
  /** One more than there are lines: the last is that after the last one. */
  states: LineState[] = ["", ""];

  /** What colours a kind of file. Markdown's, unless another is given. */
  constructor(private readonly syntax: Syntax = { stateAfter, partsOf }) {}

  /** What is different now: lines `from` to `to` are there in place of `removed` old ones. */
  update(text: string): { from: number; to: number; removed: number } {
    const [old, now] = [this.lines, text.split("\n")];
    let from = 0;
    while (from < old.length && from < now.length && old[from] === now[from]) from += 1;
    let same = 0;
    // Not the first line: only there `---` starts the properties.
    const most = Math.min(old.length, now.length) - Math.max(from, 1);
    while (same < most && old[old.length - 1 - same] === now[now.length - 1 - same]) same += 1;
    const shift = old.length - now.length;
    let to = now.length - same;
    const removed = old.length - same - from;
    const states = this.states.slice(0, from + 1);
    for (let i = from; i < now.length; i += 1) {
      if (i >= to && states[i] === this.states[i + shift]) {
        for (let rest = i + shift + 1; rest < this.states.length; rest += 1) states.push(this.states[rest]!);
        break;
      }
      states[i + 1] = this.syntax.stateAfter(now[i]!, states[i]!, i === 0);
      to = Math.max(to, i + 1);
    }
    [this.lines, this.states] = [now, states];
    return { from, to, removed: removed + to - (now.length - same) };
  }

  parts(index: number): Part[] {
    return this.syntax.partsOf(this.lines[index]!, this.states[index]!, this.states[index + 1]!);
  }
}

/** What a text field shows of a text: it has only one kind of line end. */
export const asShown = (text: string) => (text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text);

/** The text for what is now in the text field that showed `before`: what wasn't touched keeps its line ends. */
export function withLineEnds(before: string, now: string): string {
  if (!before.includes("\r")) return now;
  let [from, at] = [0, 0];
  while (from < before.length && at < now.length && (before[from] === "\r" ? "\n" : before[from]) === now[at]) {
    from += before[from] === "\r" && before[from + 1] === "\n" ? 2 : 1;
    at += 1;
  }
  let [to, end] = [before.length, now.length];
  while (to > from && end > at && (before[to - 1] === "\r" ? "\n" : before[to - 1]) === now[end - 1]) {
    to -= before[to - 1] === "\n" && before[to - 2] === "\r" && to - 2 >= from ? 2 : 1;
    end -= 1;
  }
  return before.slice(0, from) + now.slice(at, end).replace(/\n/g, /\r\n?|\n/.exec(before)![0]) + before.slice(to);
}
