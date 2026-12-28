// A book of sheets as a value: an edit makes a new one, and all that is the same is shared, so an undo step costs
// little. Rows are read from the text of the file when someone asks for them: a file of a million rows opens at once.
import { MAX_COLS, MAX_ROWS, type Range, type Shift } from "./refs";

/** #N/A, #VALUE! and so on, as the value of a cell. There is one of each. */
export class CellError {
  private constructor(readonly code: string) {}
  private static readonly all = new Map<string, CellError>();
  static of(code: string): CellError {
    let error = CellError.all.get(code);
    if (!error) CellError.all.set(code, (error = new CellError(code)));
    return error;
  }
  toString() {
    return this.code;
  }
}
export type Scalar = number | string | boolean | null | CellError;

export interface Cell {
  /** Of a formula: what came out. */
  readonly v: Scalar;
  /** Without the "=". */
  readonly f?: string;
  /** How it looks: a place in the list of styles. */
  readonly s: number;
  /** The text of a CSV file as it is there, such as `1.50`. */
  readonly t?: string;
  /** As it is in the file, while nothing about it changed. */
  readonly raw?: string;
  /** A formula that fills more cells: how many down and to the right. */
  readonly size?: readonly [number, number];
  /** Filled by such a formula, that many cells up and to the left. */
  readonly up?: readonly [number, number];
  /** Markwright doesn't know a function in it, so the value is the one Excel left. */
  readonly stale?: true;
  /** Text with more than one look: its runs, as in the file. */
  readonly rich?: string;
  /** Other attributes from the file. */
  readonly keep?: string;
}
export type Cells = readonly (Cell | undefined)[];
export interface Row {
  /** As in the file, while nothing in it changed. */
  readonly raw: string | null;
  /** Its number there, from 0. */
  readonly at: number;
  /** Null: not read yet. */
  cells: Cells | null;
  readonly read: ((row: Row) => Cells) | null;
  /** The end of its line, in a CSV file. */
  readonly end?: string;
}

export interface RowInfo {
  /** In px. */
  readonly height?: number;
  readonly hidden?: boolean;
  /** It has this height because someone chose it. */
  readonly custom?: boolean;
  readonly style?: number;
}
export interface ColInfo {
  readonly width?: number;
  readonly hidden?: boolean;
  readonly style?: number;
}
export interface Filter {
  readonly range: Range;
  /** By column from the range's first: the texts to hide, or a condition. */
  readonly columns: ReadonlyMap<number, FilterRule>;
}
export type FilterRule = { readonly kind: "values"; readonly show: ReadonlySet<string> } | { readonly kind: "test"; readonly tests: readonly { readonly op: TestOp; readonly value: string }[]; readonly and: boolean } | { readonly kind: "kept"; readonly xml: string };
export type TestOp = "=" | "<>" | ">" | ">=" | "<" | "<=" | "contains" | "excludes" | "begins" | "ends";

export interface CondRule {
  readonly ranges: readonly Range[];
  readonly type: string;
  readonly priority: number;
  readonly stop?: boolean;
  /** Which changes of the look: a place in the list of `dxfs`. */
  readonly dxf?: number;
  readonly operator?: string;
  readonly formulas: readonly string[];
  readonly text?: string;
  readonly rank?: number;
  readonly percent?: boolean;
  readonly bottom?: boolean;
  readonly below?: boolean;
  readonly equal?: boolean;
  readonly points?: readonly { readonly type: string; readonly value: string | null }[];
  readonly colors?: readonly string[];
  readonly icons?: string;
  readonly reverse?: boolean;
  readonly hideValue?: boolean;
  /** As in the file. */
  readonly xml?: string;
}
export interface Validation {
  readonly ranges: readonly Range[];
  readonly type: string;
  readonly operator: string;
  readonly formula1: string;
  readonly formula2: string;
  readonly blank: boolean;
  /** Without an arrow in the cell. */
  readonly hideList?: boolean;
  /** "stop" keeps other values out. */
  readonly style: string;
  readonly errorTitle?: string;
  readonly error?: string;
  readonly promptTitle?: string;
  readonly prompt?: string;
  /** In a part of the file that only newer programs read. */
  readonly newer?: boolean;
}
export interface Comment {
  readonly author: string;
  readonly text: string;
  /** The answers of a newer discussion, which only Excel can change. */
  readonly thread?: boolean;
}
export interface Link {
  readonly url: string;
  readonly tip?: string;
}
export interface Table {
  readonly name: string;
  readonly path: string;
  readonly range: Range;
  readonly columns: readonly string[];
  readonly header: boolean;
  readonly totals: boolean;
  readonly style: string | null;
  readonly banded: boolean;
}
/** Where a picture or chart is: from a cell, and px from its corner. */
export interface Anchor {
  readonly row: number;
  readonly col: number;
  readonly dx: number;
  readonly dy: number;
  readonly width: number;
  readonly height: number;
}
export interface Drawing {
  readonly id: number;
  readonly kind: "chart" | "image" | "other";
  readonly name: string;
  readonly anchor: Anchor;
  /** The part of the chart or picture. */
  readonly path: string | null;
  /** A chart made or changed here. */
  readonly chart?: ChartSpec;
  /** Its number among the anchors in the file. */
  readonly index?: number;
}
export interface ChartSpec {
  readonly kind: "column" | "bar" | "line" | "area" | "pie" | "doughnut" | "scatter";
  readonly stacked: boolean;
  readonly title: string;
  readonly range: Range;
  readonly sheet: number;
  readonly headerRow: boolean;
  readonly headerCol: boolean;
  readonly legend: boolean;
}

export interface Sheet {
  readonly id: number;
  readonly name: string;
  readonly color: string | null;
  readonly hidden: boolean;
  /** 256 rows each. */
  readonly blocks: readonly (readonly (Row | undefined)[] | undefined)[];
  readonly rowCount: number;
  readonly colCount: number;
  readonly rows: ReadonlyMap<number, RowInfo>;
  readonly cols: ReadonlyMap<number, ColInfo>;
  readonly defaultHeight: number;
  readonly defaultWidth: number;
  readonly merges: readonly Range[];
  readonly frozen: { readonly rows: number; readonly cols: number };
  readonly gridlines: boolean;
  readonly zoom: number;
  readonly filter: Filter | null;
  readonly conditions: readonly CondRule[];
  readonly validations: readonly Validation[];
  /** By `keyOf`. */
  readonly comments: ReadonlyMap<number, Comment>;
  readonly links: ReadonlyMap<number, Link>;
  readonly tables: readonly Table[];
  readonly drawings: readonly Drawing[];
  /** Its part in the file. Null: it is new here. */
  readonly path: string | null;
  /** The part of the sheet it is a copy of. */
  readonly copyOf?: string;
  /** Nobody can change it. */
  readonly protected?: boolean;
  /** Why rows and columns can't come in or go out. */
  readonly fixed?: string;
}
export interface Name {
  readonly name: string;
  readonly formula: string;
  /** Known on one sheet only. */
  readonly sheet: number | null;
  readonly hidden: boolean;
}
/** For what isn't in the book, such as the cells a chart shows: it is put right with this when the file is saved. */
export type Change = Shift | { readonly rename: string; readonly to: string | null };
export interface Book {
  readonly log: readonly Change[];
  readonly sheets: readonly Sheet[];
  readonly names: readonly Name[];
  readonly date1904: boolean;
}

const BITS = 8;
const SIZE = 1 << BITS;
export const keyOf = (row: number, col: number) => row * MAX_COLS + col;
export const placeOf = (key: number): [number, number] => [Math.floor(key / MAX_COLS), key % MAX_COLS];

export const NO_CELLS: Cells = [];
export const cellsOf = (row: Row | undefined): Cells => (row === undefined ? NO_CELLS : (row.cells ??= row.read!(row)));
export const rowAt = (sheet: Sheet, row: number): Row | undefined => sheet.blocks[row >> BITS]?.[row & (SIZE - 1)];
export const cellAt = (sheet: Sheet, row: number, col: number): Cell | undefined => cellsOf(rowAt(sheet, row))[col];
export const sheetOf = (book: Book, id: number): Sheet => book.sheets.find((sheet) => sheet.id === id) ?? book.sheets[0]!;
export const isEmpty = (cell: Cell | undefined) => cell === undefined || (cell.v === null && cell.f === undefined && cell.t === undefined);

export function toBlocks(rows: readonly (Row | undefined)[]): Sheet["blocks"] {
  const blocks: (Row | undefined)[][] = [];
  for (let at = 0; at < rows.length; at += SIZE) blocks.push(rows.slice(at, at + SIZE));
  return blocks;
}
export function allRows(sheet: Sheet): (Row | undefined)[] {
  const rows: (Row | undefined)[] = new Array(sheet.rowCount);
  for (let i = 0; i < sheet.rowCount; i += 1) rows[i] = rowAt(sheet, i);
  return rows;
}

/** Goes over the cells that are there, row by row. `false` stops. */
/**
 * Says of a row whether a filter hides it: edits and totals leave those alone. Rows hidden by hand aren't, except in a
 * table, whose own filter isn't read. Null: there are none.
 */
export function filteredIn(sheet: Sheet): ((row: number) => boolean) | null {
  const ranges = [...(sheet.filter?.columns.size ? [sheet.filter.range] : []), ...sheet.tables.map(({ range }) => range)];
  if (!ranges.length || !sheet.rows.size) return null;
  return (row) => sheet.rows.get(row)?.hidden === true && ranges.some(({ r1, r2 }) => row > r1 && row <= r2);
}

export function eachCell(sheet: Sheet, range: Range, visit: (cell: Cell, row: number, col: number) => void | false): void {
  const last = Math.min(range.r2, sheet.rowCount - 1);
  for (let row = range.r1; row <= last; row += 1) {
    const block = sheet.blocks[row >> BITS];
    if (!block) {
      row |= SIZE - 1;
      continue;
    }
    const here = block[row & (SIZE - 1)];
    if (!here) continue;
    const cells = cellsOf(here);
    const end = Math.min(range.c2, cells.length - 1);
    for (let col = range.c1; col <= end; col += 1) {
      const cell = cells[col];
      if (cell && visit(cell, row, col) === false) return;
    }
  }
}

export const mergeAt = (sheet: Sheet, row: number, col: number): Range | undefined => (sheet.merges.length ? sheet.merges.find(({ r1, c1, r2, c2 }) => row >= r1 && row <= r2 && col >= c1 && col <= c2) : undefined);
/** The look of a cell that isn't there: its row's, or its column's. */
export const styleAt = (sheet: Sheet, row: number, col: number): number => cellAt(sheet, row, col)?.s ?? sheet.rows.get(row)?.style ?? sheet.cols.get(col)?.style ?? 0;
export const widthOf = (sheet: Sheet, col: number): number => {
  const info = sheet.cols.get(col);
  return info?.hidden ? 0 : (info?.width ?? sheet.defaultWidth);
};
export const heightOf = (sheet: Sheet, row: number): number => {
  const info = sheet.rows.get(row);
  return info?.hidden ? 0 : (info?.height ?? sheet.defaultHeight);
};

type Open<T> = { -readonly [K in keyof T]: T[K] };

/** Edits a book. What it takes hold of is copied once, and the book it began with stays as it is. */
export class Draft {
  private readonly own = new Set<object>();
  book: Open<Book>;
  constructor(book: Book) {
    this.book = { ...book };
  }
  sheet(id: number): Open<Sheet> {
    const index = this.book.sheets.findIndex((sheet) => sheet.id === id);
    const sheet = this.book.sheets[index]!;
    if (this.own.has(sheet)) return sheet as Open<Sheet>;
    if (!this.own.has(this.book.sheets)) this.own.add((this.book.sheets = [...this.book.sheets]));
    const copy = { ...sheet };
    this.own.add(copy);
    (this.book.sheets as Sheet[])[index] = copy;
    return copy;
  }
  /** `undefined` takes the cell out. */
  set(id: number, row: number, col: number, cell: Cell | undefined) {
    if (row >= MAX_ROWS || col >= MAX_COLS || row < 0 || col < 0) return;
    const sheet = this.sheet(id);
    const old = rowAt(sheet, row);
    if (!old && !cell) return;
    if (!this.own.has(sheet.blocks)) this.own.add((sheet.blocks = [...sheet.blocks]));
    const blocks = sheet.blocks as (Row | undefined)[][];
    const at = row >> BITS;
    let block = blocks[at];
    if (!block || !this.own.has(block)) this.own.add((block = blocks[at] = block ? [...block] : []));
    let cells: (Cell | undefined)[];
    if (old && this.own.has(old)) cells = old.cells as (Cell | undefined)[];
    else {
      cells = [...cellsOf(old)];
      const own: Row = { raw: null, at: old?.at ?? -1, cells, read: null, end: old?.end };
      this.own.add(own);
      block[row & (SIZE - 1)] = own;
    }
    while (cells.length < col) cells.push(undefined);
    cells[col] = cell;
    if (!cell) return;
    if (row >= sheet.rowCount) sheet.rowCount = row + 1;
    if (col >= sheet.colCount) sheet.colCount = col + 1;
  }
  setRows(id: number, rows: (Row | undefined)[]) {
    const sheet = this.sheet(id);
    let count = rows.length;
    while (count > 0 && !rows[count - 1]) count -= 1;
    rows.length = count;
    sheet.blocks = toBlocks(rows);
    sheet.rowCount = count;
  }
}

/** What is different between two books: cells by sheet. Null: more than cells is. */
export function changedCells(before: Book, after: Book): Map<number, number[]> | null {
  const changed = new Map<number, number[]>();
  if (before === after) return changed;
  if (before.names !== after.names || before.sheets.length !== after.sheets.length) return null;
  for (let i = 0; i < after.sheets.length; i += 1) {
    const [a, b] = [before.sheets[i]!, after.sheets[i]!];
    if (a === b) continue;
    if (a.id !== b.id || a.name !== b.name || a.tables !== b.tables) return null;
    if (a.blocks === b.blocks) continue;
    const keys: number[] = [];
    const most = Math.max(a.blocks.length, b.blocks.length);
    for (let block = 0; block < most; block += 1) {
      const [one, other] = [a.blocks[block], b.blocks[block]];
      if (one === other) continue;
      for (let at = 0; at < SIZE; at += 1) {
        const [from, to] = [one?.[at], other?.[at]];
        if (from === to) continue;
        const [old, now] = [cellsOf(from), cellsOf(to)];
        const row = (block << BITS) + at;
        for (let col = Math.max(old.length, now.length) - 1; col >= 0; col -= 1) if (old[col] !== now[col]) keys.push(keyOf(row, col));
      }
    }
    if (keys.length) changed.set(b.id, keys);
  }
  return changed;
}

let ids = 0;
export const newId = () => (ids += 1);
export const emptySheet = (name: string): Sheet => ({
  id: newId(), name, color: null, hidden: false, blocks: [], rowCount: 0, colCount: 0, rows: new Map(), cols: new Map(), defaultHeight: 20, defaultWidth: 72,
  merges: [], frozen: { rows: 0, cols: 0 }, gridlines: true, zoom: 1, filter: null, conditions: [], validations: [], comments: new Map(), links: new Map(), tables: [], drawings: [], path: null,
});
