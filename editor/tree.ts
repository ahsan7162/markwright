// A folder tree written as text, with ├── and └── lines, as `tree` prints it and agents write it. It is
// drawn on its own text, which stays as it is: joined lines, an icon before each name, quiet comments.

/** The letters [from, to) of the code, and the class for them. */
export interface TreePart {
  from: number;
  to: number;
  class: string;
}

const LINES_ONLY = /^[\s│|]*$/;
const BRANCH = /^([\s│|]*)([├└][─-]*)\s?/;
/** The last line `tree` prints. */
const COUNT = /^\d+ director(?:y|ies)(?:, \d+ files?)?$/;
/** Where a name ends: at two spaces, or one before a comment. */
const NAME_END = /\s(?:\s|(?=#|\/\/|←|<-|->|[(—–]|- ))/;
/** Not `.github`: that can be either. */
const HAS_EXTENSION = /[^/]\.\p{L}[\p{L}\p{N}]*$/u;

/** Null when it is anything else, such as a diagram or a tree of decisions. Those have the same lines. */
export function treeOf(code: string): TreePart[] | null {
  if (!/[├└]/.test(code)) return null;
  const parts: TreePart[] = [];
  const entries: { at: number; name: string; depth: number }[] = [];
  let at = 0;
  let branches = 0;
  for (const line of code.split("\n")) {
    const start = at;
    at += line.length + 1;
    if (LINES_ONLY.test(line) || COUNT.test(line)) {
      addLines(parts, line, start);
      continue;
    }
    const branch = BRANCH.exec(line);
    if (!branch && /^[\s│|]/.test(line)) return null;
    const [before, lines, fork] = branch ?? ["", "", ""];
    addLines(parts, lines, start);
    if (branch) {
      branches += 1;
      parts.push({ from: start + lines.length, to: start + lines.length + fork.length, class: fork[0] === "├" ? "bbmd-tree-fork" : "bbmd-tree-end" });
    }
    const rest = line.slice(before.length);
    const end = rest.search(NAME_END);
    const name = (end < 0 ? rest : rest.slice(0, end)).trimEnd();
    if (/\s/.test(name) && !HAS_EXTENSION.test(name)) return null;
    if (name) entries.push({ at: start + before.length, name, depth: branch ? lines.length : -1 });
    if (end >= 0) parts.push({ from: start + before.length + end, to: start + line.length, class: "bbmd-tree-comment" });
  }
  if (branches < 2 || !entries.some(({ name }) => name === "." || name.endsWith("/") || HAS_EXTENSION.test(name))) return null;
  entries.forEach(({ at: from, name, depth }, i) => {
    const file = HAS_EXTENSION.test(name); // also with something below it, such as the classes in it
    const folder = name.endsWith("/") || (!file && (entries[i + 1]?.depth ?? -1) > depth);
    // The icon is on one letter (or emoji), so a note or a mark on part of the name can't give it two.
    parts.push({ from, to: from + /^.\p{M}*/u.exec(name)![0].length, class: `bbmd-tree-icon${folder ? " bbmd-tree-folder" : file ? " bbmd-tree-file" : ""}` });
    if (folder) parts.push({ from, to: from + name.length, class: "bbmd-tree-name" });
  });
  return parts;
}

function addLines(parts: TreePart[], line: string, start: number) {
  for (const { index } of line.matchAll(/[│|]/g)) parts.push({ from: start + index, to: start + index + 1, class: "bbmd-tree-line" });
}
