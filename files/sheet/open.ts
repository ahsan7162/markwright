// A file as the sheet editor works with it. An Excel file and a CSV file look the same from here.
import { Calc, nodeOf } from "./calc";
import { readCsv, writeCsv, type CsvShape } from "./csv";
import { shown } from "./edit";
import { fitColumn } from "./paint";
import { cellAt, type Book, type Cell, type ColInfo, type Sheet } from "./model";
import type { Styles } from "./styles";
import { bookText, XlsxFile } from "./xlsx";

export interface Doc {
  readonly text: string;
  readonly file: XlsxFile | null;
  readonly shape: CsvShape | null;
  readonly styles: Styles | null;
  readonly calc: Calc;
  /** The book of the file, with its formulas worked out. */
  opened: Book;
  /** The last book the calculator saw. */
  at: Book;
  first: number;
}

/** Formulas that give something else each time. */
const VOLATILE_CELL = /\b(?:TODAY|NOW|RAND|RANDBETWEEN|RANDARRAY)\s*\(/i;
const waits = (cell: Cell) => cell.v === null || (nodeOf(cell.f!) !== null && VOLATILE_CELL.test(cell.f!));

export function openDoc(text: string, extension: string, delimiter?: string): Doc {
  const calc = new Calc();
  const isCsv = extension === "csv" || extension === "tsv";
  const csv = isCsv ? readCsv(text, extension, delimiter) : null;
  const file = csv ? null : new XlsxFile(text);
  const book = csv ? comfortable(csv.book) : file!.book;
  const opened = csv && !text.includes("=") ? book : calc.all(book, waits);
  return { text, file, shape: csv?.shape ?? null, styles: file?.styles ?? null, calc, opened, at: opened, first: file?.active ?? book.sheets[0]!.id };
}

/** A CSV file says nothing about its looks: columns as wide as what is in them, and titles that stay in sight. */
function comfortable(book: Book): Book {
  const sheet = book.sheets[0]!;
  const start: Sheet = { ...sheet, rowCount: Math.min(sheet.rowCount, 200) };
  const cols = new Map<number, ColInfo>();
  for (let col = 0; col < Math.min(sheet.colCount, 100); col += 1) cols.set(col, { width: Math.min(320, Math.max(64, fitColumn(start, col, null, (cell) => shown(cell, null)))) });
  const titles = Array.from({ length: Math.min(sheet.colCount, 100) }, (_, col) => cellAt(sheet, 0, col)?.v);
  const hasTitles = sheet.rowCount > 1 && titles.length > 0 && titles.every((title) => typeof title === "string" && title !== "");
  return { ...book, sheets: [{ ...sheet, cols, frozen: { rows: hasTitles ? 1 : 0, cols: 0 } }] };
}

export function docText(doc: Doc, book: Book): string {
  if (book === doc.opened) return doc.text;
  return doc.file ? doc.file.write(book, doc.opened) : writeCsv(book.sheets[0]!, doc.shape!);
}

/** The file as lines, to say what changed. */
export function toText(content: string): string {
  if (!/^UEs/.test(content)) return content;
  const file = new XlsxFile(content);
  return bookText(file.book, (cell) => shown(cell, file.styles, file.book.date1904));
}
