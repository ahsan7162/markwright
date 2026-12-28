// A Word file as lines to read and to compare. It doesn't build the document: that would be slow for a history.
import { OfficePackage } from "../office/package";

const TOKEN = /<mc:Fallback>[\s\S]*?<\/mc:Fallback>|<w:pPr>[\s\S]*?<\/w:pPr>|<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<(\/?)w:(p|tc|tr)(?:\s[^>]*?)?(\/?)>|<w:(tab|br|cr|noBreakHyphen)(?:\s[^>]*)?\/>/g;
const SIGNS: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (text: string) => (text.includes("&") ? text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex?: string, number?: string, name?: string) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : number ? String.fromCodePoint(Number(number)) : (SIGNS[name!] ?? all))) : text);

/** Each paragraph is a line, and so is each row of a table: `a | b`. */
function linesOf(xml: string): string[] {
  const lines: string[] = [];
  /** The rows that are open, from the outermost in, and the lines of the cell that is. */
  const rows: { cells: string[]; cell: string[] }[] = [];
  let line = "";
  const finish = () => {
    const text = line.trimEnd();
    line = "";
    const row = rows.at(-1);
    if (row) row.cell.push(text);
    else lines.push(text);
  };
  for (const [, text, end, name, single, sign] of xml.matchAll(TOKEN)) {
    if (text !== undefined) line += plain(text);
    else if (sign) line += sign === "tab" ? "\t" : sign === "noBreakHyphen" ? "-" : " ";
    else if (name === "p") {
      if (end || single) finish();
    } else if (name === "tr") {
      if (!end) rows.push({ cells: [], cell: [] });
      else {
        const row = rows.pop();
        const joined = row?.cells.join(" | ") ?? "";
        const outer = rows.at(-1);
        if (outer) outer.cell.push(joined);
        else lines.push(joined);
      }
    } else if (name === "tc" && end) {
      const row = rows.at(-1);
      row?.cells.push(row.cell.filter(Boolean).join(" "));
      if (row) row.cell = [];
    }
  }
  return lines;
}

const kept = new Map<string, string>();
export function toText(content: string): string {
  let text = kept.get(content);
  if (text === undefined) {
    const pack = new OfficePackage(content);
    const main = pack.main();
    const lines = linesOf(pack.text(main));
    for (const { type, target, external } of pack.rels(main)) if (!external && /\/(?:header|footer|footnotes|endnotes|comments)$/.test(type) && pack.has(target)) lines.push(...linesOf(pack.text(target)).filter(Boolean));
    text = lines.join("\n");
    kept.delete(kept.size > 3 ? kept.keys().next().value! : "");
    kept.set(content, text);
  }
  return text;
}
