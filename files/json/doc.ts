// A JSON text with what is in it. It is read anew after each edit: 5 MB take about as long as a frame or two.
import { parseTree, ParseErrorCode, type Node, type ParseError } from "jsonc-parser";

export interface Problem {
  at: number;
  text: string;
  /** The file can be read, but not by every program. */
  warning: boolean;
}
export interface Doc {
  text: string;
  /** With an error in the text: what could be read of it. */
  root: Node | undefined;
  problems: Problem[];
  /** There is an error, so nothing can be changed but the text. */
  broken: boolean;
  /** A file with one value on each line, such as .jsonl: the line of each. `root` is then a list that isn't in the text, so it can only be looked at. */
  lines?: number[];
}

const SAYS: Record<ParseErrorCode, string> = {
  [ParseErrorCode.InvalidSymbol]: "This isn't JSON. Text needs quotes around it",
  [ParseErrorCode.InvalidNumberFormat]: "This number isn't written as JSON writes one",
  [ParseErrorCode.PropertyNameExpected]: "A key in quotes is missing here",
  [ParseErrorCode.ValueExpected]: "A value is missing here",
  [ParseErrorCode.ColonExpected]: "A colon is missing here",
  [ParseErrorCode.CommaExpected]: "A comma is missing before this",
  [ParseErrorCode.CloseBraceExpected]: "A } is missing",
  [ParseErrorCode.CloseBracketExpected]: "A ] is missing",
  [ParseErrorCode.EndOfFileExpected]: "There is more after the end of the JSON",
  [ParseErrorCode.InvalidCommentToken]: "A comment. Some programs can't read JSON with comments",
  [ParseErrorCode.UnexpectedEndOfComment]: "This comment has no end",
  [ParseErrorCode.UnexpectedEndOfString]: "The quote at the end of this text is missing",
  [ParseErrorCode.UnexpectedEndOfNumber]: "This number isn't complete",
  [ParseErrorCode.InvalidUnicode]: "\\u needs four digits from 0 to F after it",
  [ParseErrorCode.InvalidEscapeCharacter]: "This isn't one of the signs that can follow a \\",
  [ParseErrorCode.InvalidCharacter]: "Text can't have a line end or a tab in it. Write \\n or \\t",
};

/** Files with .json at the end whose own programs read comments. */
const COMMENTS = /(?:^|\/)(?:[jt]sconfig[^/]*|\.eslintrc|\.babelrc|\.swcrc|deno|api-extractor)\.json$|\.jsonc$|(?:^|\/)\.(?:vscode|devcontainer)\/|\.code-workspace$/i;

/** A key without a value is no property yet. */
function dropHalf(node: Node) {
  if (!node.children) return;
  const whole = node.children.filter((item) => item.type !== "property" || item.children!.length === 2);
  if (whole.length < node.children.length) node.children.splice(0, Infinity, ...whole);
  node.children.forEach(dropHalf);
}

type Loose = { -readonly [Name in keyof Node]: Node[Name] };
const shift = (node: Loose, by: number): void => {
  node.offset += by;
  node.children?.forEach((item) => shift(item, by));
};
/** A line that can't be read is left out, as the last one is often only half written. */
function readLines(text: string): Doc {
  // One before the text, so that no value starts where the list does.
  const root: Node = { type: "array", offset: -1, length: text.length + 2, children: [] };
  const problems: Problem[] = [];
  const lines: number[] = [];
  let line = 0;
  for (let at = 0; at <= text.length; ) {
    const next = text.indexOf("\n", at);
    const end = next < 0 ? text.length : next;
    line += 1;
    const source = text.slice(at, end).replace(/^\uFEFF/, " ");
    if (source.trim()) {
      const errors: ParseError[] = [];
      let node: Node | undefined;
      try {
        node = parseTree(source, errors, { disallowComments: true });
      } catch {
        // Too many lists in each other.
      }
      if (node && !errors.length) {
        shift(node, at);
        (node as Loose).parent = root;
        root.children!.push(node);
        lines.push(line);
      } else problems.push({ at: at + (errors[0]?.offset ?? 0), text: errors[0] ? SAYS[errors[0].error] : "This line can't be read", warning: false });
    }
    at = end + 1;
  }
  return { text, root: root.children!.length ? root : undefined, problems, broken: problems.length > 0, lines };
}

function read(text: string, path: string): Doc {
  if (/\.(?:jsonl|ndjson)$/i.test(path)) return readLines(text);
  // The mark at the start of some files is no JSON. A space keeps all else in its place.
  const source = text.startsWith("\uFEFF") ? ` ${text.slice(1)}` : text;
  const errors: ParseError[] = [];
  let root: Node | undefined;
  try {
    root = parseTree(source, errors, { allowTrailingComma: true });
  } catch {
    return { text, root: undefined, problems: [{ at: 0, text: "There are too many lists and objects in each other to show this file as a tree", warning: false }], broken: true };
  }
  if (!text.trim()) errors.length = 0;
  if (errors.length && root) dropHalf(root);
  const problems = errors.slice(0, 100).map(({ error, offset }): Problem => ({ at: offset, text: SAYS[error], warning: false }));
  if (!errors.length && !COMMENTS.test(path) && (/,\s*[\]}]/.test(source) || /\/[/*]/.test(source))) {
    const strict: ParseError[] = [];
    parseTree(source, strict, { disallowComments: true });
    for (const { error, offset } of strict.slice(0, 100)) {
      if (problems.at(-1)?.at === offset) continue; // the same comma, twice
      const comment = error === ParseErrorCode.InvalidCommentToken;
      problems.push({ at: offset, text: comment ? SAYS[error] : "A comma after the last value. Some programs can't read that", warning: true });
    }
  }
  return { text, root, problems, broken: errors.length > 0 || (!root && !!text.trim()) };
}

// The window asks for the views of a file, and then the editor reads the same text.
let last: { path: string; doc: WeakRef<Doc> } | null = null;
export function readDoc(text: string, path: string): Doc {
  const known = last?.path === path ? last.doc.deref() : undefined;
  if (known?.text === text) return known;
  const doc = read(text, path);
  last = { path, doc: new WeakRef(doc) };
  return doc;
}

export const lineAndColumn = (text: string, at: number): [line: number, column: number] => {
  let line = 1;
  let start = 0;
  for (let i = text.indexOf("\n"); i >= 0 && i < at; i = text.indexOf("\n", i + 1)) {
    line += 1;
    start = i + 1;
  }
  return [line, at - start + 1];
};

