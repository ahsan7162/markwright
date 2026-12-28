// The sections of a file that is too large to open whole, and one of them as a file of its own: what is before
// and after it is never read again, and is written back as it was.
import { createMarked } from "../editor/marked";
import { MAX_RICH_BYTES } from "../fidelity/document";
import { splitFile } from "../fidelity/text";

export interface FileSection {
  /** 0: what is above the first heading. */
  level: number;
  title: string;
  from: number;
  to: number;
}
export interface FileSections {
  sections: FileSection[];
  /** The names of `[name]: address` lines anywhere in the file, for links in a section that use them. */
  labels: string[];
}

export const fits = ({ from, to }: FileSection) => to - from <= MAX_RICH_BYTES;

export function fileSections(text: string, mdx: boolean): FileSections {
  const { bom, frontMatter, body } = splitFile(text);
  const marked = createMarked({ mdx });
  const lexer = new marked.Lexer();
  const tokens = lexer.blockTokens(body, []);
  if (tokens.map(({ raw }) => raw).join("") !== body) return { sections: [], labels: [] };

  const sections: FileSection[] = [];
  let open: FileSection[] = [];
  let at = bom.length + frontMatter.length;
  const end = at + body.length;
  for (const token of tokens) {
    if (token.type === "heading") {
      // A heading may take empty lines before it along.
      const from = at + /^\n*/.exec(token.raw)![0].length;
      if (!sections.length && (frontMatter || body.slice(0, from - end + body.length).trim())) sections.push({ level: 0, title: "Above the first heading", from: 0, to: from });
      const level = Number(token.depth);
      for (const above of open) if (above.level >= level) above.to = from;
      const section = { level, title: String(token.text).replace(/!?\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])?|[`*]/g, "$1").trim() || "Untitled", from, to: end };
      open = [...open.filter((above) => above.level < level), section];
      sections.push(section);
    }
    at += token.raw.length;
  }

  // The places so far are in the text with each line end as one character.
  if (text.includes("\r")) {
    const places = new Map<number, number>([[end, text.length]]);
    const asked = new Set(sections.flatMap(({ from, to }) => [from, to]));
    for (let i = 0, short = 0; i < text.length; i += 1, short += 1) {
      if (asked.has(short)) places.set(short, i);
      if (text[i] === "\r" && text[i + 1] === "\n") i += 1;
    }
    for (const section of sections) [section.from, section.to] = [places.get(section.from)!, places.get(section.to)!];
  }
  return { sections, labels: Object.keys(lexer.tokens.links) };
}

const LAST_LINES = /(?:\r?\n[ \t]*)*$/;

/** One section of a file, while the rest of it can go on changing. */
export class Excerpt {
  private before: string;
  private after: string;
  /** The section as it is in the file. */
  text: string;

  constructor(file: string, private readonly section: FileSection, private readonly mdx: boolean) {
    this.before = file.slice(0, section.from);
    this.text = file.slice(section.from, section.to);
    this.after = file.slice(section.to);
  }

  /** The whole file with `text` as the section. The heading below stays on lines of its own. */
  whole(text: string): string {
    return this.before + (this.after ? text.replace(LAST_LINES, "") + LAST_LINES.exec(this.text)![0] : text) + this.after;
  }

  /** The section in another version of the whole file. Null: nobody can tell which it is. */
  private find(file: string): [from: number, to: number] | null {
    let [from, to] = [this.before.length, file.length - this.after.length];
    if (from > to || !file.startsWith(this.before) || !file.endsWith(this.after)) {
      // Its heading as it is in the file now: the user may have changed it since.
      const own = this.section.level ? fileSections(this.text, this.mdx).sections[0] : this.section;
      const same = fileSections(file, this.mdx).sections.filter(({ level, title }) => level === own?.level && title === own.title);
      if (same.length !== 1) return null;
      ({ from, to } = same[0]!);
    }
    return to - from > MAX_RICH_BYTES ? null : [from, to];
  }

  textIn(file: string): string | null {
    const place = this.find(file);
    return place && file.slice(...place);
  }

  /** Go on in `file`. */
  moveTo(file: string): string | null {
    const place = this.find(file);
    if (!place) return null;
    this.before = file.slice(0, place[0]);
    this.text = file.slice(...place);
    this.after = file.slice(place[1]);
    return this.text;
  }
}
