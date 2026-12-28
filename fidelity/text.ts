// Byte-level pieces of a Markdown file the editor never models: BOM, line
// endings and YAML front matter. They are split off on load and put back on save.

const FRONT_MATTER = /^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/;

export interface FileParts {
  bom: string;
  /** Front matter exactly as written (LF-normalized), or "" when there is none. */
  frontMatter: string;
  /** Everything after the front matter, LF-normalized. This is what the editor sees. */
  body: string;
}

/** The file's dominant line ending; ties and files without newlines count as LF. */
function dominantEol(text: string): "\n" | "\r\n" {
  const crlf = text.match(/\r\n/g)?.length ?? 0;
  const lf = (text.match(/\n/g)?.length ?? 0) - crlf;
  return crlf > lf ? "\r\n" : "\n";
}

export function splitFile(text: string): FileParts {
  const bom = text.startsWith("﻿") ? "﻿" : "";
  const lf = text.slice(bom.length).replace(/\r\n?/g, "\n");
  const match = FRONT_MATTER.exec(lf);
  const frontMatter = match ? match[0] : "";
  return { bom, frontMatter, body: lf.slice(frontMatter.length) };
}

/** How far below a line of the file its text is looked for again. */
const MAX_SHIFT = 100;

/**
 * The file's text for `body`. In a file with more than one kind of line end, each line of
 * `original` keeps its own, and a new line gets that of the line above it.
 */
export function joinFile(parts: Omit<FileParts, "body">, body: string, original: string): string {
  // A divider that is now at the top, with another one below, would be front matter. Not after an empty line.
  const text = parts.frontMatter + (!parts.frontMatter && FRONT_MATTER.test(body) ? "\n" : "") + body;
  const before = original.slice(parts.bom.length);
  const ends = before.match(/\r\n|\r|\n/g) ?? ["\n"];
  if (ends.every((end) => end === ends[0])) return parts.bom + (ends[0] === "\n" ? text : text.replace(/\n/g, ends[0]!));

  const old = before.split(/\r\n|\r|\n/);
  const lines = text.split("\n");
  // The last line has no end. The lines below the change are found from there.
  let same = 0;
  while (same < Math.min(old.length, lines.length) && old[old.length - 1 - same] === lines[lines.length - 1 - same]) same += 1;
  let at = 0;
  let end = dominantEol(original) as string;
  let out = parts.bom;
  lines.forEach((line, i) => {
    if (i === lines.length - 1) return void (out += line);
    if (i >= lines.length - same) at = old.length - lines.length + i;
    else if (old[at] !== line && line.trim()) {
      const found = old.slice(at, at + MAX_SHIFT).indexOf(line);
      if (found > 0) at += found;
    }
    // A changed line counts as the one it stands in for, a line that was added as none.
    const added = old[at] !== line && lines.slice(i + 1, i + 1 + MAX_SHIFT).includes(old[at] ?? "");
    if (!added && at < ends.length) end = ends[at++]!;
    out += line + end;
  });
  return out;
}
