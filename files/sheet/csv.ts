// CSV and TSV files. A row that nobody changed goes back as it was, and so does each field of one that was: the same
// quotes, the same spaces. Nothing is turned into something else: 007 stays 007.
import { emptySheet, isEmpty, rowAt, toBlocks, cellsOf, type Book, type Cell, type Cells, type Row, type Scalar, type Sheet } from "./model";

export interface CsvShape {
  delimiter: string;
  bom: boolean;
  eol: string;
  /** Every field has quotes. */
  quotes: boolean;
  /** The last line has an end, too. */
  ends: boolean;
}

export function delimiterOf(text: string, extension: string): string {
  if (extension === "tsv") return "\t";
  // The one with the most in the first lines, when it is in nearly all of them: a report can begin with its name.
  const lines = text.slice(0, 50_000).replace(/"(?:[^"]|"")*"/g, "").split(/\r\n|\n|\r/).filter(Boolean).slice(0, 30);
  let [best, most] = [",", 0];
  for (const one of [",", ";", "\t", "|"]) {
    const counts = lines.map((line) => line.split(one).length - 1).sort((a, b) => a - b);
    const least = counts[Math.floor(counts.length / 4)] ?? 0;
    const score = lines.length && least > 0 ? least * 1000 + counts.reduce((sum, count) => sum + count, 0) / lines.length : 0;
    if (score > most) [best, most] = [one, score];
  }
  return best;
}

const NUMBER = /^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,15})?$/;
/** Money, percent, and thousands set apart: `$1,200.50`, `12%`, `1,500`, `(80.00)`. `plain`: without commas, where they can stand for the point. */
const WRITTEN = /^(\()?([-+])?\s?([$€£¥₹]|(?:USD|EUR|GBP|AED|SAR|PKR|INR)\s)?\s?([-])?(\d{1,3}(?:,\d{3})+|\d{1,15})(\.\d{1,10})?\s?(%|[€£₹]|\s(?:USD|EUR|GBP|AED|SAR|PKR|INR))?(\))?$/;
function writtenNumber(text: string, plain: boolean): number | null {
  if (text.length > 30 || !/[\d]/.test(text) || !/[$€£¥₹%,()A-Z]/.test(text)) return null;
  const match = WRITTEN.exec(text);
  if (!match) return null;
  const [, open, sign, , inner, whole, part = "", after, close] = match;
  if (!!open !== !!close || (plain && whole!.includes(",")) || /^0\d/.test(whole!)) return null;
  // `(5)` alone is more often a note than minus five.
  if (open && !part && !match[3] && !whole!.includes(",")) return null;
  const value = Number(whole!.replaceAll(",", "") + part);
  return (open || sign === "-" || inner ? -1 : 1) * (after === "%" ? Number((value / 100).toPrecision(15)) : value);
}
/** A value to calculate with. The text stays what it is. */
export const csvCell = (text: string, raw?: string, plain = false): Cell | undefined => {
  if (text === "") return raw === undefined || raw === "" ? undefined : { v: null, s: 0, t: "", raw };
  if (text[0] === "=" && text.length > 1) return { v: null, f: text.slice(1), s: 0, raw };
  return { v: NUMBER.test(text) ? Number(text) : (writtenNumber(text, plain) ?? text), s: 0, t: text, raw };
};

const unquote = (field: string) => {
  const from = field.indexOf('"');
  if (from < 0 || field.slice(0, from).trim() !== "") return field;
  const to = field.lastIndexOf('"');
  return to > from ? field.slice(from + 1, to).replaceAll('""', '"') + field.slice(to + 1) : field.slice(from + 1).replaceAll('""', '"');
};

function fieldsOf(line: string, delimiter: string): string[] {
  if (!line.includes('"')) return line.split(delimiter);
  const fields: string[] = [];
  let from = 0;
  let quoted = false;
  let fresh = true; // a quote counts only at the start of a field
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]!;
    if (char === '"') {
      if (quoted) quoted = false;
      else if (fresh || line[i - 1] === '"') quoted = true;
      fresh = false;
    } else if (char === delimiter && !quoted) {
      fields.push(line.slice(from, i));
      from = i + 1;
      fresh = true;
    } else if (char !== " ") fresh = false;
  }
  fields.push(line.slice(from));
  return fields;
}

/** `chosen`: how the user says its fields are separated. */
export function readCsv(content: string, extension: string, chosen?: string): { book: Book; shape: CsvShape } {
  const bom = content.startsWith("\ufeff");
  const text = bom ? content.slice(1) : content;
  const delimiter = chosen ?? delimiterOf(text, extension);
  const read = (row: Row): Cells => {
    const line = row.end ? row.raw!.slice(0, row.raw!.length - row.end.length) : row.raw!;
    return line === "" ? [] : fieldsOf(line, delimiter).map((field) => csvCell(unquote(field), field, delimiter === ";"));
  };
  const rows: Row[] = [];
  let cols = 0;
  let from = 0;
  let eol = "";
  const add = (to: number, end: string) => {
    rows.push({ raw: text.slice(from, to + end.length), at: rows.length, cells: null, read, end });
    from = to + end.length;
    if (!eol) eol = end;
  };
  const mark = delimiter.charCodeAt(0);
  let [quoted, fresh, count] = [false, true, 1];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 34) {
      if (quoted) quoted = false;
      else if (fresh || text.charCodeAt(i - 1) === 34) quoted = true;
      fresh = false;
    } else if (quoted) continue;
    else if (code === mark) {
      count += 1;
      fresh = true;
    } else if (code === 10 || code === 13) {
      if (count > cols) cols = count;
      add(i, code === 13 && text.charCodeAt(i + 1) === 10 ? "\r\n" : text[i]!);
      i = from - 1;
      [fresh, count] = [true, 1];
    } else if (code !== 32) fresh = false;
  }
  const ends = from === text.length;
  if (!ends) {
    if (count > cols) cols = count;
    add(text.length, "");
  }
  const first = rows[0] ? fieldsOf(rows[0].raw!.trim(), delimiter) : [];
  const sheet: Sheet = { ...emptySheet("Sheet1"), blocks: toBlocks(rows), rowCount: rows.length, colCount: rows.length ? cols : 0 };
  return { book: { sheets: [sheet], names: [], date1904: false, log: [] }, shape: { delimiter, bom, eol: eol || "\n", quotes: first.length > 0 && first.every((field) => /^".*"$/s.test(field)), ends: ends && text !== "" } };
}

export const scalarText = (value: Scalar): string => (value === null ? "" : typeof value === "boolean" ? (value ? "TRUE" : "FALSE") : String(value));
export const csvText = (cell: Cell | undefined): string => (cell === undefined ? "" : cell.f !== undefined ? `=${cell.f}` : (cell.t ?? scalarText(cell.v)));

const fieldText = (cell: Cell | undefined, shape: CsvShape): string => {
  if (cell?.raw !== undefined) return cell.raw;
  if (cell?.up) return ""; // it comes from a formula
  const text = csvText(cell);
  return shape.quotes || text.includes(shape.delimiter) || /["\r\n]/.test(text) || /^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export function writeCsv(sheet: Sheet, shape: CsvShape): string {
  const out: string[] = [];
  // Rows after the last text are only there because something was typed and taken away again.
  let count = sheet.rowCount;
  while (count > 0) {
    const row = rowAt(sheet, count - 1);
    if (row && (row.raw !== null || row.at >= 0 || cellsOf(row).some((cell) => !isEmpty(cell)))) break;
    count -= 1;
  }
  for (let i = 0; i < count; i += 1) {
    const row = rowAt(sheet, i);
    let line: string;
    if (row?.raw != null) line = row.end ? row.raw.slice(0, row.raw.length - row.end.length) : row.raw;
    else {
      const cells = cellsOf(row);
      let width = row ? (row.at < 0 ? sheet.colCount : cells.length) : 0;
      // A row keeps its number of fields, or programs that count them get lost.
      while (width > 0 && width > sheet.colCount) width -= 1;
      const fields: string[] = [];
      for (let col = 0; col < width; col += 1) fields.push(fieldText(cells[col], shape));
      line = fields.join(shape.delimiter);
      if (width === 1 && line === "" && cells.length) line = '""';
    }
    out.push(line, i < count - 1 || shape.ends ? row?.end || shape.eol : "");
  }
  return (shape.bom ? "\ufeff" : "") + out.join("");
}
