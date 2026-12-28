// What people do with a sheet. Each takes a book and gives a new one; the formulas are worked out after it (calc.ts).
// An Error is thrown, with the reason for the user, when it can't be done.
import { csvCell, csvText, scalarText } from "./csv";
import { editText, formatNumber, formatText, isDateFormat, readTyped } from "./format";
import { compare, parseFormula } from "./formula";
import { cellAt, cellsOf, CellError, Draft, eachCell, filteredIn, emptySheet, isEmpty, keyOf, newId, placeOf, rowAt, sheetOf, styleAt, toBlocks, allRows, type Book, type Cell, type ColInfo, type Filter, type FilterRule, type Row, type RowInfo, type Scalar, type Sheet, type Table } from "./model";
import { cellName, colName, covers, followMove, has, isOne, meets, moveFormula, renameSheet, shiftFormula, shiftRange, type Range, type Shift } from "./refs";
import type { LookChange, Side, Styles } from "./styles";

const MOST_CELLS = 500_000;
export const sizeOf = ({ r1, c1, r2, c2 }: Range) => (r2 - r1 + 1) * (c2 - c1 + 1);
/** Rows a filter hides can't be seen to change, so they don't. */
const inSight = (sheet: Sheet, from: number, to: number): number[] => {
  const filtered = filteredIn(sheet);
  const rows: number[] = [];
  for (let row = from; row <= to; row += 1) if (!filtered?.(row)) rows.push(row);
  return rows;
};
const noneFiltered = (sheet: Sheet, { r1, r2 }: Range) => {
  if (inSight(sheet, r1, r2).length <= r2 - r1) throw new Error("There are rows in between that the filter hides. Take the filter away first.");
};
const guard = (range: Range) => {
  if (sizeOf(range) > MOST_CELLS) throw new Error("That is too many cells at once. Choose fewer, or whole rows or columns.");
};
export const isWholeCols = (range: Range, sheet: Sheet) => range.r1 === 0 && range.r2 >= Math.max(sheet.rowCount - 1, 0) && range.r2 >= 1_048_575;
export const isWholeRows = (range: Range, _: Sheet) => range.c1 === 0 && range.c2 >= 16_383;

/** What a cell shows. */
export function shown(cell: Cell | undefined, styles: Styles | null, date1904 = false): string {
  if (!cell) return "";
  if (cell.t !== undefined && cell.f === undefined) return cell.t;
  const { v } = cell;
  if (v === null) return "";
  const format = styles?.look(cell.s).format ?? "General";
  if (typeof v === "number") return formatNumber(v, format, date1904).text;
  return typeof v === "string" ? formatText(v, format) : scalarText(v);
}
/** What the field shows to change it. */
export function editable(cell: Cell | undefined, styles: Styles | null, date1904 = false): string {
  if (!cell) return "";
  if (!styles) return cell.up ? scalarText(cell.v) : csvText(cell);
  if (cell.f !== undefined) return `=${cell.f}`;
  const text = editText(cell.v instanceof CellError ? cell.v.code : cell.v, styles.look(cell.s).format, date1904);
  // Text that would become a number, or a formula, if it were typed again.
  return typeof cell.v === "string" && styles.look(cell.s).format !== "@" && cell.v !== "" && (cell.v.startsWith("=") || cell.v.startsWith("'") || typeof readTyped(cell.v, "General").value !== "string") ? `'${text}` : text;
}

/** A formula as typed, put right where it is clear what was meant. */
export function readFormula(text: string): string {
  let formula = text.trim();
  try {
    parseFormula(formula);
  } catch (cause) {
    // The brackets at its end are the ones people leave out.
    const open = (formula.replace(/"(?:[^"]|"")*"/g, "").match(/\(/g) ?? []).length - (formula.replace(/"(?:[^"]|"")*"/g, "").match(/\)/g) ?? []).length;
    if (open <= 0) throw new Error(`This formula has a mistake: ${(cause as Error).message}`);
    formula += ")".repeat(open);
    try {
      parseFormula(formula);
    } catch (again) {
      throw new Error(`This formula has a mistake: ${(again as Error).message}`);
    }
  }
  return formula;
}
export function typedCell(book: Book, sheet: Sheet, row: number, col: number, text: string, styles: Styles | null): Cell | undefined {
  const old = cellAt(sheet, row, col);
  const s = styleAt(sheet, row, col);
  if (!styles) {
    if (text.startsWith("=") && text.length > 1) {
      try {
        return { v: null, f: readFormula(text.slice(1)), s: 0 };
      } catch {
        return { v: text, t: text, s: 0 };
      }
    }
    return csvCell(text);
  }
  if (text === "") return s ? { v: null, s } : undefined;
  const { format } = styles.look(s);
  if (text.startsWith("=") && text.length > 1 && format !== "@") {
    const f = readFormula(text.slice(1));
    return { v: old?.f === f ? old.v : null, f, s };
  }
  const typed = readTyped(text, format, book.date1904);
  return { v: typed.value, s: typed.format === null ? s : styles.with(s, { format: typed.format }) };
}

export type Put = readonly [row: number, col: number, cell: Cell | undefined];
/** Puts cells in a sheet, and looks after the lists and tables they are in. */
export function put(book: Book, id: number, cells: readonly Put[]): Book {
  const draft = new Draft(book);
  const before = sheetOf(book, id);
  for (const [row, col, cell] of cells) {
    const old = cellAt(sheetOf(draft.book, id), row, col);
    if (old === cell) continue;
    if (old?.up && !isEmpty(cell)) {
      // The formula looks for room again, and says that it has none.
      const [r, c] = [row - old.up[0], col - old.up[1]];
      const anchor = cellAt(sheetOf(draft.book, id), r, c);
      if (anchor?.f !== undefined) draft.set(id, r, c, { ...anchor, raw: undefined });
    } else if (old?.up && isEmpty(cell)) {
      draft.set(id, row, col, { ...old, s: cell?.s ?? 0, raw: undefined });
      continue;
    }
    if (old?.size && cell?.f !== old.f) clearList(draft, id, row, col, old.size);
    draft.set(id, row, col, cell);
  }
  if (before.tables.length) syncTables(draft, id, cells);
  return draft.book;
}
function clearList(draft: Draft, id: number, row: number, col: number, size: readonly [number, number]) {
  for (let r = 0; r < size[0]; r += 1) for (let c = 0; c < size[1]; c += 1) {
    const there = cellAt(sheetOf(draft.book, id), row + r, col + c);
    if (there?.up?.[0] === r && there.up[1] === c) draft.set(id, row + r, col + c, there.s ? { v: null, s: there.s } : undefined);
  }
}
/** A table grows with what is typed right below it, and its columns are called what their first row says. */
function syncTables(draft: Draft, id: number, cells: readonly Put[]) {
  const sheet = sheetOf(draft.book, id);
  const tables = sheet.tables.map((table): Table => {
    let { range, columns } = table;
    for (const [row, col, cell] of cells) if (!table.totals && row === range.r2 + 1 && col >= range.c1 && col <= range.c2 && !isEmpty(cell)) range = { ...range, r2: row };
    if (table.header && cells.some(([row, col]) => row === range.r1 && col >= range.c1 && col <= range.c2)) {
      const names = headerNames(sheet, range, columns);
      if (names.some((name, i) => name !== columns[i])) {
        for (const other of draft.book.sheets) mapFormulas(draft, other.id, (formula) => (formula.includes("[") ? names.reduce((now, name, i) => (name === columns[i] ? now : now.replaceAll(`[${columns[i]}]`, `[${name}]`).replaceAll(`[@${columns[i]}]`, `[@${name}]`)), formula) : formula));
        columns = names;
        // The cells say the same, also where one was empty or there twice.
        names.forEach((name, i) => {
          const cell = cellAt(sheetOf(draft.book, id), range.r1, range.c1 + i);
          if (cell?.v !== name) draft.set(id, range.r1, range.c1 + i, { v: name, s: cell?.s ?? 0 });
        });
      }
    }
    return range === table.range && columns === table.columns ? table : { ...table, range, columns };
  });
  if (tables.some((table, i) => table !== sheet.tables[i])) draft.sheet(id).tables = tables;
}
export function headerNames(sheet: Sheet, range: Range, old: readonly string[] = []): string[] {
  const names: string[] = [];
  for (let col = range.c1; col <= range.c2; col += 1) {
    const base = scalarText(cellAt(sheet, range.r1, col)?.v ?? null) || old[col - range.c1] || `Column${col - range.c1 + 1}`;
    let name = base;
    for (let i = 2; names.some((one) => one.toLowerCase() === name.toLowerCase()); i += 1) name = `${base}${i}`;
    names.push(name);
  }
  return names;
}

function mapFormulas(draft: Draft, id: number, change: (formula: string) => string) {
  const sheet = sheetOf(draft.book, id);
  for (let i = 0; i < sheet.rowCount; i += 1) {
    const row = rowAt(sheet, i);
    if (!row || (row.cells === null && !row.raw!.includes("<f") && !row.raw!.includes("="))) continue;
    cellsOf(row).forEach((cell, col) => {
      if (cell?.f === undefined) return;
      const f = change(cell.f);
      if (f !== cell.f) draft.set(id, i, col, { ...cell, f, raw: undefined });
    });
  }
}
/** All formulas of the book: in cells, rules, choices and names. */
function mapAll(draft: Draft, change: (formula: string, sheet: string) => string) {
  for (const { id, name } of draft.book.sheets) {
    mapFormulas(draft, id, (formula) => change(formula, name));
    const sheet = sheetOf(draft.book, id);
    const conditions = sheet.conditions.map((rule) => {
      const formulas = rule.formulas.map((formula) => change(formula, name));
      return formulas.some((formula, i) => formula !== rule.formulas[i]) ? { ...rule, formulas } : rule;
    });
    if (conditions.some((rule, i) => rule !== sheet.conditions[i])) draft.sheet(id).conditions = conditions;
    const validations = sheet.validations.map((one) => {
      const [formula1, formula2] = [change(one.formula1, name), change(one.formula2, name)];
      return formula1 !== one.formula1 || formula2 !== one.formula2 ? { ...one, formula1, formula2 } : one;
    });
    if (validations.some((one, i) => one !== sheet.validations[i])) draft.sheet(id).validations = validations;
  }
  const names = draft.book.names.map((one) => {
    const formula = change(one.formula, "");
    return formula === one.formula ? one : { ...one, formula };
  });
  if (names.some((one, i) => one !== draft.book.names[i])) draft.book.names = names;
}

// ---- Rows and columns. ----

/** Lists that formulas fill are taken away. They come back when the formulas are worked out. */
function foldLists(draft: Draft, id: number) {
  const sheet = sheetOf(draft.book, id);
  for (let i = 0; i < sheet.rowCount; i += 1) {
    const row = rowAt(sheet, i);
    if (!row || (row.cells === null && !row.raw!.includes('t="array"'))) continue;
    cellsOf(row).forEach((cell, col) => {
      if (cell?.size) {
        clearList(draft, id, i, col, cell.size);
        draft.set(id, i, col, { ...cell, size: undefined, raw: undefined });
      }
    });
  }
}

export function shift(book: Book, id: number, axis: "row" | "col", at: number, by: number): Book {
  const sheet = sheetOf(book, id);
  if (sheet.fixed) throw new Error(sheet.fixed);
  if (by > 0 && (axis === "row" ? sheet.rowCount + by > 1_048_576 : sheet.colCount + by > 16_384)) throw new Error("There is no more room in this sheet.");
  const change: Shift = { sheet: sheet.name, axis, at, by };
  const isRow = axis === "row";
  for (const table of sheet.tables) {
    if (by < 0 && isRow && table.header && at <= table.range.r1 && at - by > table.range.r1 && at - by <= table.range.r2) throw new Error(`The first row of the table “${table.name}” can't be deleted alone.`);
  }
  const draft = new Draft(book);
  foldLists(draft, id);
  const now = draft.sheet(id);
  const moveKey = (key: number): number | null => {
    const [row, col] = placeOf(key);
    const moved = shiftRange({ r1: row, r2: row, c1: col, c2: col }, change);
    return moved && keyOf(moved.r1, moved.c1);
  };
  const moveMap = <T>(map: ReadonlyMap<number, T>, move: (key: number) => number | null): ReadonlyMap<number, T> => {
    if (!map.size) return map;
    const next = new Map<number, T>();
    let same = true;
    for (const [key, value] of map) {
      const to = move(key);
      if (to !== key) same = false;
      if (to !== null) next.set(to, value);
    }
    return same ? map : next;
  };
  const moveLine = (line: number) => (by > 0 ? (line >= at ? line + by : line) : line < at ? line : line < at - by ? null : line + by);
  if (isRow) {
    const rows = allRows(now);
    if (by > 0) {
      const above = at > 0 ? rows[at - 1] : undefined;
      // New rows look like the one above them.
      const styled = cellsOf(above).map((cell) => (cell?.s ? { v: null, s: cell.s } : undefined));
      const blank = (): Row | undefined => (styled.some(Boolean) ? { raw: null, at: -1, cells: styled, read: null } : { raw: null, at: -1, cells: [], read: null });
      if (at < rows.length) rows.splice(at, 0, ...Array.from({ length: by }, blank));
    } else rows.splice(at, -by);
    draft.setRows(id, rows);
    now.rows = moveMap(now.rows, moveLine);
  } else {
    const rows = allRows(now).map((row) => {
      const cells = cellsOf(row);
      if (!row || cells.length <= at) return row;
      const next = [...cells];
      if (by > 0) next.splice(at, 0, ...Array.from({ length: by }, () => (at > 0 && cells[at - 1]?.s ? { v: null, s: cells[at - 1]!.s } : undefined)));
      else next.splice(at, -by);
      return { ...row, raw: null, cells: next, read: null };
    });
    draft.setRows(id, rows);
    if (by > 0 ? at < now.colCount : true) now.colCount = Math.max(0, by > 0 ? now.colCount + by : now.colCount - Math.max(0, Math.min(now.colCount, at - by) - at));
    now.cols = moveMap(now.cols, moveLine);
    if (by > 0 && at > 0 && now.cols.has(at - 1)) {
      const cols = new Map(now.cols);
      for (let i = 0; i < by; i += 1) cols.set(at + i, { ...now.cols.get(at - 1)!, hidden: undefined });
      now.cols = cols;
    }
  }
  const ranges = (list: readonly Range[]) => list.flatMap((range) => shiftRange(range, change) ?? []);
  now.merges = now.merges.length ? ranges(now.merges).filter((range) => !isOne(range)) : now.merges;
  const { frozen } = now;
  const held = isRow ? frozen.rows : frozen.cols;
  if (at < held) {
    const next = by > 0 ? held + by : held - (Math.min(held, at - by) - at);
    now.frozen = isRow ? { ...frozen, rows: next } : { ...frozen, cols: next };
  }
  if (now.filter) {
    const range = shiftRange(now.filter.range, change);
    const from = now.filter.range.c1;
    now.filter = range && { range, columns: isRow ? now.filter.columns : moveMap(now.filter.columns, (col) => { const to = moveLine(from + col); return to === null ? null : to - range.c1; }) };
  }
  if (now.conditions.length) now.conditions = now.conditions.map((rule) => ({ ...rule, ranges: ranges(rule.ranges) })).filter((rule) => rule.ranges.length);
  if (now.validations.length) now.validations = now.validations.map((one) => ({ ...one, ranges: ranges(one.ranges) })).filter((one) => one.ranges.length);
  now.comments = moveMap(now.comments, moveKey);
  now.links = moveMap(now.links, moveKey);
  if (now.drawings.length) now.drawings = now.drawings.flatMap((drawing) => {
    const line = isRow ? drawing.anchor.row : drawing.anchor.col;
    const to = moveLine(line) ?? at;
    return to === line ? [drawing] : [{ ...drawing, anchor: { ...drawing.anchor, [isRow ? "row" : "col"]: to } }];
  });
  if (now.tables.length) {
    now.tables = now.tables.flatMap((table) => {
      const range = shiftRange(table.range, change);
      if (!range) return [];
      if (range.r1 === table.range.r1 && range.r2 === table.range.r2 && range.c1 === table.range.c1 && range.c2 === table.range.c2) return [table];
      let { columns } = table;
      if (!isRow && range.c2 - range.c1 !== table.range.c2 - table.range.c1) {
        const next = [...columns];
        const from = at - table.range.c1;
        if (by > 0) next.splice(from, 0, ...Array.from({ length: by }, () => ""));
        else next.splice(Math.max(0, from), Math.min(columns.length, from - by) - Math.max(0, from));
        columns = headerNames(sheetOf(draft.book, id), range, next);
        if (table.header) columns.forEach((name, i) => {
          const cell = cellAt(sheetOf(draft.book, id), range.r1, range.c1 + i);
          if (cell?.v !== name) draft.set(id, range.r1, range.c1 + i, { v: name, s: cell?.s ?? 0 });
        });
      }
      return [{ ...table, range, columns }];
    });
  }
  mapAll(draft, (formula, own) => shiftFormula(formula, own, change));
  draft.book.log = [...draft.book.log, change];
  return draft.book;
}

/** All at once, where nothing but values has to follow. Null: it isn't such a sheet. */
function dropPlain(book: Book, id: number, rows: readonly number[], groups: readonly [number, number][]): Book | null {
  const sheet = sheetOf(book, id);
  if (sheet.fixed || sheet.merges.length || sheet.tables.length || sheet.conditions.length || sheet.validations.length || sheet.drawings.length || sheet.comments.size || sheet.links.size || book.names.length) return null;
  let plain = true;
  for (const one of book.sheets) if (plain) eachCell(one, { r1: 0, c1: 0, r2: one.rowCount, c2: one.colCount }, ({ f }) => (f === undefined ? undefined : (plain = false)));
  if (!plain) return null;
  const gone = new Set(rows);
  const draft = new Draft(book);
  draft.setRows(id, allRows(sheet).filter((_, row) => !gone.has(row)));
  const now = draft.sheet(id);
  const infos = new Map<number, RowInfo>();
  const before = (row: number): number => {
    let [low, high] = [0, rows.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (rows[middle]! < row) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  for (const [row, info] of sheet.rows) if (!gone.has(row)) infos.set(row - before(row), info);
  now.rows = infos;
  now.frozen = { ...sheet.frozen, rows: sheet.frozen.rows - before(sheet.frozen.rows) };
  const { filter } = sheet;
  if (filter) {
    const range = { ...filter.range, r1: filter.range.r1 - before(filter.range.r1), r2: filter.range.r2 - before(filter.range.r2 + 1) };
    now.filter = range.r2 < range.r1 || gone.has(filter.range.r1) ? null : { ...filter, range };
  }
  draft.book.log = [...draft.book.log, ...[...groups].reverse().map(([first, last]): Shift => ({ sheet: sheet.name, axis: "row", at: first, by: first - last - 1 }))];
  return draft.book;
}
/** Deletes the rows of this area that are in sight, and says how many the filter kept. */
export function dropRows(book: Book, id: number, from: number, to: number): { book: Book; kept: number } {
  const rows = inSight(sheetOf(book, id), from, to);
  const groups: [number, number][] = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last && last[1] === row - 1) last[1] = row;
    else groups.push([row, row]);
  }
  const kept = to - from + 1 - rows.length;
  if (groups.length > 50) {
    const quick = dropPlain(book, id, rows, groups);
    if (quick) return { book: quick, kept };
    if (groups.length > 1000) throw new Error("Those are too many separate rows for a sheet with formulas or merged cells. Sort by this column first, so that they are together.");
  }
  return { book: groups.reduceRight((now, [first, last]) => shift(now, id, "row", first, first - last - 1), book), kept };
}

export function setLines(book: Book, id: number, axis: "row" | "col", from: number, to: number, info: Partial<RowInfo & ColInfo>): Book {
  const draft = new Draft(book);
  const sheet = draft.sheet(id);
  const map = new Map<number, RowInfo & ColInfo>(axis === "row" ? sheet.rows : sheet.cols);
  const last = Math.min(to, axis === "row" ? Math.max(sheet.rowCount, from + 10_000) : 16_383);
  for (let at = from; at <= last; at += 1) {
    const next = Object.fromEntries(Object.entries({ ...map.get(at), ...info }).filter(([, value]) => value !== undefined && value !== false));
    if (Object.keys(next).length) map.set(at, next);
    else map.delete(at);
  }
  if (axis === "row") sheet.rows = map;
  else sheet.cols = map;
  return draft.book;
}

// ---- Looks. ----

/** Each cell of the area, also those that aren't there yet. Whole rows and columns keep it for cells to come. */
export function restyle(book: Book, id: number, ranges: readonly Range[], change: (style: number, row: number, col: number) => number): Book {
  const draft = new Draft(book);
  for (const range of ranges) {
    const sheet = sheetOf(draft.book, id);
    const [cols, rows] = [isWholeCols(range, sheet), isWholeRows(range, sheet)];
    if (cols || rows) {
      const all = draft.sheet(id);
      if (cols && !rows) {
        const next = new Map(all.cols);
        for (let col = range.c1; col <= range.c2; col += 1) next.set(col, { ...next.get(col), style: change(next.get(col)?.style ?? 0, 0, col) || undefined });
        all.cols = next;
      } else if (rows && !cols) {
        const next = new Map(all.rows);
        for (const row of inSight(sheet, range.r1, range.r2)) next.set(row, { ...next.get(row), style: change(next.get(row)?.style ?? 0, row, 0) });
        all.rows = next;
      }
      const filtered = filteredIn(sheet);
      // Where a row and a column with looks of their own cross, the cell has to say which one counts.
      for (let row = range.r1; row <= Math.min(range.r2, sheet.rowCount - 1); row += 1) {
        if (filtered?.(row)) continue;
        const cells = cellsOf(rowAt(sheet, row));
        for (let col = range.c1; col <= Math.min(range.c2, Math.max(cells.length, sheet.colCount) - 1); col += 1) {
          const cell = cells[col];
          if (cell) draft.set(id, row, col, { ...cell, s: change(cell.s, row, col), raw: undefined });
          else if (cols && sheet.rows.get(row)?.style) draft.set(id, row, col, { v: null, s: change(sheet.rows.get(row)!.style!, row, col) });
          else if (rows && sheet.cols.get(col)?.style) draft.set(id, row, col, { v: null, s: change(sheet.cols.get(col)!.style!, row, col) });
        }
      }
      continue;
    }
    guard(range);
    for (const row of inSight(sheet, range.r1, range.r2)) for (let col = range.c1; col <= range.c2; col += 1) {
      const cell = cellAt(sheet, row, col);
      const [old, now] = [styleAt(sheet, row, col), change(styleAt(sheet, row, col), row, col)];
      if (old !== now || (!cell && now)) draft.set(id, row, col, cell ? { ...cell, s: now, raw: undefined } : { v: null, s: now });
    }
  }
  return draft.book;
}
export const setLook = (book: Book, id: number, ranges: readonly Range[], styles: Styles, change: LookChange) => restyle(book, id, ranges, (style) => styles.with(style, change));

export type BorderPlace = "all" | "outer" | "inner" | "top" | "bottom" | "left" | "right" | "none";
export function setBorders(book: Book, id: number, ranges: readonly Range[], styles: Styles, place: BorderPlace, side: Side): Book {
  return ranges.reduce((now, range) => {
    const { r1, c1 } = range;
    const sheet = sheetOf(now, id);
    const [r2, c2] = [Math.min(range.r2, Math.max(r1, sheet.rowCount - 1, range.r2 > 1_000_000 ? 0 : range.r2)), Math.min(range.c2, Math.max(c1, sheet.colCount - 1, range.c2 > 16_000 ? 0 : range.c2))];
    return restyle(now, id, [{ r1, c1, r2, c2 }], (style, row, col) => {
      if (place === "none") return styles.with(style, { borders: { top: null, right: null, bottom: null, left: null } });
      const borders: Partial<Record<"top" | "right" | "bottom" | "left", Side>> = {};
      const [top, bottom, left, right] = [row === r1, row === r2, col === c1, col === c2];
      if (place === "all" || (place === "outer" && top) || (place === "top" && top) || (place === "inner" && !top)) borders.top = side;
      if (place === "all" || (place === "outer" && bottom) || (place === "bottom" && bottom) || (place === "inner" && !bottom)) borders.bottom = side;
      if (place === "all" || (place === "outer" && left) || (place === "left" && left) || (place === "inner" && !left)) borders.left = side;
      if (place === "all" || (place === "outer" && right) || (place === "right" && right) || (place === "inner" && !right)) borders.right = side;
      return Object.keys(borders).length ? styles.with(style, { borders }) : style;
    });
  }, book);
}

export function clear(book: Book, id: number, ranges: readonly Range[], what: "text" | "looks" | "all"): Book {
  const sheet = sheetOf(book, id);
  const cells: Put[] = [];
  for (const range of ranges) for (const row of inSight(sheet, range.r1, Math.min(range.r2, sheet.rowCount - 1))) cellsOf(rowAt(sheet, row)).forEach((cell, col) => {
    if (!cell || col < range.c1 || col > range.c2) return;
    if (what === "text") !isEmpty(cell) && cells.push([row, col, cell.s ? { v: null, s: cell.s } : undefined]);
    else if (what === "all") cells.push([row, col, undefined]);
    else if (cell.s) cells.push([row, col, isEmpty(cell) ? undefined : { ...cell, s: 0, rich: undefined, raw: undefined }]);
  });
  return put(book, id, cells);
}

export function merge(book: Book, id: number, range: Range, on: boolean): Book {
  const draft = new Draft(put(book, id, []));
  let sheet = sheetOf(draft.book, id);
  if (on) {
    guard(range);
    noneFiltered(sheet, range);
    if (sheet.tables.some((table) => meets(table.range, range))) throw new Error("Cells of a table can't be merged.");
    const extra: Put[] = [];
    let first: Cell | undefined;
    for (let row = range.r1; row <= range.r2; row += 1) for (let col = range.c1; col <= range.c2; col += 1) {
      const cell = cellAt(sheet, row, col);
      if (isEmpty(cell)) continue;
      first ??= cell;
      if (row !== range.r1 || col !== range.c1) extra.push([row, col, cell!.s ? { v: null, s: cell!.s } : undefined]);
    }
    if (first && isEmpty(cellAt(sheet, range.r1, range.c1))) extra.push([range.r1, range.c1, { ...first, raw: undefined }]);
    draft.book = { ...put(draft.book, id, extra) };
  }
  sheet = sheetOf(draft.book, id);
  const merges = [...sheet.merges.filter((one) => !meets(one, range)), ...(on && !isOne(range) ? [range] : [])];
  return { ...draft.book, sheets: draft.book.sheets.map((one) => (one.id === id ? { ...one, merges } : one)) };
}
/** The area with every merged cell whole. */
export function withMerges(sheet: Sheet, range: Range): Range {
  if (!sheet.merges.length) return range;
  for (let now = range; ; ) {
    let next = now;
    for (const one of sheet.merges) if (meets(one, next) && !covers(next, one)) next = { r1: Math.min(next.r1, one.r1), c1: Math.min(next.c1, one.c1), r2: Math.max(next.r2, one.r2), c2: Math.max(next.c2, one.c2) };
    if (next === now) return now;
    now = next;
  }
}

// ---- Filling. ----

const WORDS = [["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"], ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]].flatMap((words) => [words, words.map((word) => word.slice(0, 3))]);
/** What comes after these cells. `at`: how many further, from 1; below 0 it goes the other way. */
function series(cells: readonly (Cell | undefined)[], styles: Styles | null): ((at: number) => Partial<Cell> | undefined) | null {
  const values = cells.map((cell) => cell?.v ?? null);
  if (cells.some((cell) => cell?.f !== undefined || isEmpty(cell))) return null;
  const last = cells.length - 1;
  if (values.every((value): value is number => typeof value === "number")) {
    const isDate = styles !== null && isDateFormat(styles.look(cells[0]!.s).format);
    if (values.length === 1 && !isDate) return null;
    const step = values.length === 1 ? 1 : (values[last]! - values[0]!) / last;
    if (!values.every((value, i) => Math.abs(value - values[0]! - step * i) < 1e-9 * Math.max(1, Math.abs(value)))) return null;
    return (at) => ({ v: Number((at > 0 ? values[last]! + step * at : values[0]! + step * at).toPrecision(15)) });
  }
  if (!values.every((value): value is string => typeof value === "string")) return null;
  for (const words of WORDS) {
    const places = values.map((value) => words.findIndex((word) => word.toLowerCase() === value.toLowerCase()));
    if (places.some((place) => place < 0)) continue;
    const step = values.length > 1 ? places[1]! - places[0]! : 1;
    const from = (at: number) => ((((at > 0 ? places[last]! : places[0]!) + step * at) % words.length) + words.length) % words.length;
    const upper = values[0] === values[0]!.toUpperCase();
    return (at) => ({ v: upper ? words[from(at)]!.toUpperCase() : words[from(at)]! });
  }
  const parts = values.map((value) => /^(.*?)(\d{1,9})(\D*)$/.exec(value));
  const [first] = parts;
  if (!first || !parts.every((part) => part && part[1] === first[1] && part[3] === first[3])) return null;
  const numbers = parts.map((part) => Number(part![2]));
  const step = numbers.length > 1 ? numbers[1]! - numbers[0]! : 1;
  if (!numbers.every((value, i) => value === numbers[0]! + step * i)) return null;
  const quarter = /^q(?:uarter ?)?$/i.test(first[1]!) && first[3] === "" ? 4 : 0;
  return (at) => {
    let value = (at > 0 ? numbers[last]! : numbers[0]!) + step * at;
    if (quarter) value = ((((value - 1) % quarter) + quarter) % quarter) + 1;
    return { v: `${first[1]}${String(Math.abs(value)).padStart(first[2]!.startsWith("0") ? first[2]!.length : 1, "0")}${first[3]}` };
  };
}
/** Goes on with `from` as far as `to`, which has it in it. */
export function fill(book: Book, id: number, from: Range, to: Range, styles: Styles | null, copy = false): Book {
  guard(to);
  const sheet = sheetOf(book, id);
  const down = to.r1 < from.r1 || to.r2 > from.r2;
  const cells: Put[] = [];
  const all = (first: number, last: number) => Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);
  const places = (first: number, last: number) => (down ? inSight(sheet, first, last) : all(first, last));
  const [start, end] = down ? [from.r1, from.r2] : [from.c1, from.c2];
  const origins = places(start, end);
  const { length } = origins;
  // How many further than `from`, from 1; below 0 it is before it.
  const targets = [
    ...places(end + 1, down ? to.r2 : to.c2).map((place, i) => [place, i + 1, i % length] as const),
    ...places(down ? to.r1 : to.c1, start - 1).reverse().map((place, i) => [place, -i - 1, length - 1 - (i % length)] as const),
  ];
  for (const line of down ? all(from.c1, from.c2) : inSight(sheet, from.r1, from.r2)) {
    const source = origins.map((place) => (down ? cellAt(sheet, place, line) : cellAt(sheet, line, place)));
    const next = copy ? null : series(source, styles);
    for (const [place, at, i] of targets) {
      const base = source[i];
      const [row, col] = down ? [place, line] : [line, place];
      let cell: Cell | undefined = base && { ...base, raw: undefined, size: undefined, up: undefined };
      if (cell && base!.f !== undefined) cell = { ...cell, v: null, f: moveFormula(base!.f, down ? place - origins[i]! : 0, down ? 0 : place - origins[i]!) };
      else if (cell && next) {
        const { v } = next(at)!;
        cell = { ...cell, v: v!, rich: undefined, t: cell.t === undefined ? undefined : scalarText(v!) };
      }
      cells.push([row, col, cell]);
    }
  }
  return put(book, id, cells);
}

// ---- Copying. ----

export interface Clip {
  book: Book;
  sheet: number;
  range: Range;
  cut: boolean;
  /** What went to the clipboard, to know it again. */
  text: string;
}
/** Rows as columns. */
export const turned = (rows: readonly (readonly string[])[]): string[][] => Array.from({ length: Math.max(0, ...rows.map((row) => row.length)) }, (_, col) => rows.map((row) => row[col] ?? ""));

export type PasteHow = "all" | "values" | "formulas" | "looks" | "turned";

export function rangeText(book: Book, id: number, range: Range, styles: Styles | null): string {
  const sheet = sheetOf(book, id);
  const [r2, c2] = [Math.min(range.r2, Math.max(range.r1, sheet.rowCount - 1)), Math.min(range.c2, Math.max(range.c1, sheet.colCount - 1))];
  const lines: string[] = [];
  for (let row = range.r1; row <= r2; row += 1) {
    if (sheet.rows.get(row)?.hidden && r2 > range.r1) continue;
    const cells = cellsOf(rowAt(sheet, row));
    const texts: string[] = [];
    for (let col = range.c1; col <= c2; col += 1) {
      const text = shown(cells[col], styles, book.date1904);
      texts.push(/["\t\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
    }
    lines.push(texts.join("\t"));
  }
  return lines.join("\n");
}
/** As other programs put it on the clipboard. */
export function readTabs(text: string): string[][] {
  const rows: string[][] = [[]];
  const body = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  let at = 0;
  while (at <= body.length) {
    let field: string;
    const quoted = body[at] === '"' ? /"((?:[^"]|"")*)"(?=[\t\n]|$)/y : null;
    if (quoted) quoted.lastIndex = at;
    const match = quoted?.exec(body);
    if (match) {
      field = match[1]!.replaceAll('""', '"');
      at += match[0].length;
    } else {
      const end = body.slice(at).search(/[\t\n]/);
      field = end < 0 ? body.slice(at) : body.slice(at, at + end);
      at += field.length;
    }
    rows[rows.length - 1]!.push(field);
    if (body[at] === "\n") rows.push([]);
    else if (body[at] === undefined) break;
    at += 1;
  }
  return rows;
}
/** As many rows in sight as there are to paste. */
function rowsFor(sheet: Sheet, from: number, count: number): number[] {
  const filtered = filteredIn(sheet);
  const rows: number[] = [];
  for (let row = from; rows.length < count && row <= 1_048_575; row += 1) if (!filtered?.(row)) rows.push(row);
  return rows;
}
export function pasteText(book: Book, id: number, to: Range, rows: readonly (readonly string[])[], styles: Styles | null): { book: Book; range: Range } {
  const sheet = sheetOf(book, id);
  const width = Math.max(1, ...rows.map((row) => row.length));
  // One value goes to all chosen cells.
  const single = rows.length === 1 && width === 1;
  const targets = single ? inSight(sheet, to.r1, to.r2) : rowsFor(sheet, to.r1, rows.length);
  const range = single ? to : { r1: to.r1, c1: to.c1, r2: targets[targets.length - 1]!, c2: Math.min(16_383, to.c1 + width - 1) };
  guard(range);
  const cells: Put[] = [];
  for (const [i, row] of targets.entries()) for (let col = range.c1; col <= range.c2; col += 1) {
    const text = single ? rows[0]![0]! : rows[i]![col - range.c1];
    if (text === undefined) continue;
    let cell: Cell | undefined;
    try {
      cell = typedCell(book, sheet, row, col, text, styles);
    } catch {
      cell = { v: text, s: styleAt(sheet, row, col) }; // it only looks like a formula
    }
    cells.push([row, col, cell]);
  }
  return { book: put(book, id, cells), range };
}

export function paste(book: Book, id: number, to: Range, clip: Clip, how: PasteHow, styles: Styles | null): { book: Book; range: Range } {
  const from = sheetOf(clip.book, clip.sheet);
  const { r1, c1 } = clip.range;
  const [r2, c2] = [Math.min(clip.range.r2, Math.max(r1, from.rowCount - 1)), Math.min(clip.range.c2, Math.max(c1, from.colCount - 1))];
  const turned = how === "turned";
  // Rows a filter hides aren't copied.
  const rows: number[] = [];
  for (let row = r1; row <= r2; row += 1) if (clip.cut || !from.rows.get(row)?.hidden || r1 === r2) rows.push(row);
  const [tall, wide] = turned ? [c2 - c1 + 1, rows.length] : [rows.length, c2 - c1 + 1];
  const target = sheetOf(book, id);
  if (clip.cut) {
    noneFiltered(from, { r1, c1, r2, c2 });
    noneFiltered(target, { ...to, r2: Math.min(1_048_575, to.r1 + tall - 1) });
  }
  const chosen = sizeOf(to) <= MOST_CELLS ? inSight(target, to.r1, to.r2) : [];
  const [all, across] = [chosen.length, to.c2 - to.c1 + 1];
  const repeat = !clip.cut && all > 0 && all % tall === 0 && across % wide === 0 && sizeOf(to) <= MOST_CELLS;
  const targets = repeat ? chosen : rowsFor(target, to.r1, tall);
  const range: Range = repeat ? to : { r1: to.r1, c1: to.c1, r2: targets[tall - 1] ?? Infinity, c2: to.c1 + wide - 1 };
  if (range.r2 > 1_048_575 || range.c2 > 16_383) throw new Error("There isn't room for that here.");
  guard(range);
  if (clip.cut) return { book: move(book, clip.sheet, { r1, c1, r2, c2 }, id, to.r1, to.c1), range };
  const cells: Put[] = [];
  for (const [at, row] of targets.entries()) for (let col = range.c1; col <= range.c2; col += 1) {
    const [i, j] = [at % tall, (col - range.c1) % wide];
    const [sr, sc] = turned ? [rows[j]!, c1 + i] : [rows[i]!, c1 + j];
    const source = cellAt(from, sr, sc);
    const s = how === "values" || how === "formulas" ? styleAt(target, row, col) : styles ? styleAt(from, sr, sc) : 0;
    if (how === "looks") {
      const old = cellAt(target, row, col);
      cells.push([row, col, old ? { ...old, s, raw: undefined } : { v: null, s }]);
      continue;
    }
    if (!source) {
      cells.push([row, col, s ? { v: null, s } : undefined]);
      continue;
    }
    let cell: Cell = { v: source.v, s, ...(source.t === undefined ? {} : { t: source.t }), ...(source.rich && how === "all" ? { rich: source.rich } : {}) };
    if (source.f !== undefined && how !== "values") cell = { v: null, s, f: moveFormula(source.f, row - sr, col - sc) };
    else if (source.f !== undefined && !styles) cell = { ...cell, t: shown(source, styles) };
    cells.push([row, col, isEmpty(cell) && !cell.s ? undefined : cell]);
  }
  let next = put(book, id, cells);
  if (how === "all" || how === "looks" || turned) {
    const inside = from.merges.filter((one) => covers({ r1, c1, r2, c2 }, one));
    if (inside.length && targets.length > range.r2 - range.r1) next = inside.reduce((now, one) => merge(now, id, turned ? { r1: range.r1 + one.c1 - c1, r2: range.r1 + one.c2 - c1, c1: range.c1 + one.r1 - r1, c2: range.c1 + one.r2 - r1 } : { r1: range.r1 + one.r1 - r1, r2: range.r1 + one.r2 - r1, c1: range.c1 + one.c1 - c1, c2: range.c1 + one.c2 - c1 }, true), next);
  }
  return { book: next, range };
}

/** Cuts cells and puts them elsewhere. Formulas that point at them still do. */
export function move(book: Book, fromId: number, range: Range, toId: number, row: number, col: number): Book {
  const [from, to] = [sheetOf(book, fromId), sheetOf(book, toId)];
  const [down, right] = [row - range.r1, col - range.c1];
  if (fromId === toId && !down && !right) return book;
  const cells: { row: number; col: number; cell: Cell | undefined }[] = [];
  for (let r = range.r1; r <= range.r2; r += 1) for (let c = range.c1; c <= range.c2; c += 1) cells.push({ row: r, col: c, cell: cellAt(from, r, c) });
  if (cells.some(({ row: r, col: c, cell }) => cell?.up && !has(range, r - cell.up[0], c - cell.up[1]))) throw new Error("That is a part of a list that one formula fills. Move the formula instead.");
  let next = put(book, fromId, cells.filter(({ cell }) => cell && !cell.up).map(({ row: r, col: c }): Put => [r, c, undefined]));
  const draft = new Draft(next);
  mapAll(draft, (formula, own) => followMove(formula, own, from.name, range, down, right, to.name));
  next = put(draft.book, toId, cells.filter(({ cell }) => !cell?.up).map(({ row: r, col: c, cell }): Put => [r + down, c + right, cell && { ...cell, size: undefined, raw: undefined, ...(cell.f === undefined ? {} : { f: followMove(cell.f, from.name, from.name, range, down, right, to.name), v: null }) }]));
  const target = { r1: row, c1: col, r2: range.r2 + down, c2: range.c2 + right };
  const sheets = next.sheets.map((sheet) => {
    if (sheet.id !== fromId && sheet.id !== toId) return sheet;
    const takes = <T>(map: ReadonlyMap<number, T>, source: ReadonlyMap<number, T>) => {
      const moving = [...source].filter(([key]) => has(range, ...placeOf(key)));
      if (!moving.length) return map;
      const result = new Map(map);
      if (sheet.id === fromId) moving.forEach(([key]) => result.delete(key));
      if (sheet.id === toId) moving.forEach(([key, value]) => { const [r, c] = placeOf(key); result.set(keyOf(r + down, c + right), value); });
      return result;
    };
    const moving = from.merges.filter((one) => covers(range, one));
    let merges = sheet.merges;
    if (sheet.id === fromId && moving.length) merges = merges.filter((one) => !moving.includes(one));
    if (sheet.id === toId && (moving.length || merges.some((one) => meets(one, target)))) merges = [...merges.filter((one) => !meets(one, target)), ...moving.map((one) => ({ r1: one.r1 + down, r2: one.r2 + down, c1: one.c1 + right, c2: one.c2 + right }))];
    return { ...sheet, merges, comments: takes(sheet.comments, from.comments), links: takes(sheet.links, from.links) };
  });
  return { ...next, sheets };
}

// ---- Sorting and filtering. ----

export interface SortKey {
  col: number;
  down: boolean;
}
const kindOrder = (value: Scalar) => (value === null || value === "" ? 4 : typeof value === "number" ? 0 : typeof value === "string" ? 1 : typeof value === "boolean" ? 2 : 3);
let words: Intl.Collator | null = null;
export function compareCells(a: Scalar, b: Scalar, down: boolean): number {
  const [x, y] = [kindOrder(a), kindOrder(b)];
  // Empty ones are last both ways.
  if (x === 4 || y === 4) return x - y;
  let by = x - y;
  if (!by) by = typeof a === "string" ? (words ??= new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })).compare(a, b as string) : a instanceof CellError ? 0 : compare(a, b);
  return down ? -by : by;
}
export function sort(book: Book, id: number, range: Range, keys: readonly SortKey[]): Book {
  const sheet = sheetOf(book, id);
  const area = { ...range, r2: Math.min(range.r2, sheet.rowCount - 1), c2: Math.min(range.c2, Math.max(range.c1, sheet.colCount - 1)) };
  if (area.r2 <= area.r1) return book;
  if (sheet.merges.some((one) => meets(one, area))) throw new Error("Rows with merged cells can't be sorted. Unmerge them first.");
  const rows = Array.from({ length: area.r2 - area.r1 + 1 }, (_, i) => area.r1 + i);
  const values = keys.map(({ col }) => rows.map((row) => cellAt(sheet, row, col)?.v ?? null));
  const order = rows.map((_, i) => i).sort((a, b) => {
    for (let k = 0; k < keys.length; k += 1) {
      const by = compareCells(values[k]![a]!, values[k]![b]!, keys[k]!.down);
      if (by) return by;
    }
    return a - b;
  });
  if (order.every((from, i) => from === i)) return book;
  const cells: Put[] = [];
  const keysNow = new Map<number, number>();
  for (const [i, from] of order.entries()) {
    const [now, old] = [area.r1 + i, area.r1 + from];
    if (now !== old) keysNow.set(old, now);
    if (now !== old) for (let col = area.c1; col <= area.c2; col += 1) {
      const cell = cellAt(sheet, old, col);
      if (cell?.up || cell?.size) throw new Error("There is a list in these rows that one formula fills, so they can't be sorted.");
      if (cell || cellAt(sheet, now, col)) cells.push([now, col, cell && (cell.f === undefined ? cell : { ...cell, f: moveFormula(cell.f, now - old, 0), raw: undefined })]);
    }
  }
  const next = put(book, id, cells);
  const follow = <T>(map: ReadonlyMap<number, T>) => {
    if (!map.size) return map;
    return new Map([...map].map(([key, value]) => {
      const [row, col] = placeOf(key);
      return [has(area, row, col) ? keyOf(keysNow.get(row) ?? row, col) : key, value] as const;
    }));
  };
  return { ...next, sheets: next.sheets.map((one) => (one.id === id ? { ...one, comments: follow(one.comments), links: follow(one.links) } : one)) };
}

export function passes(rule: FilterRule, cell: Cell | undefined, text: string): boolean {
  if (rule.kind === "values") return rule.show.has(text);
  if (rule.kind === "kept") return true;
  const test = ({ op, value }: (typeof rule.tests)[number]): boolean => {
    const [one, other] = [text.toLowerCase(), value.toLowerCase()];
    if (op === "contains" || op === "excludes") return one.includes(other) === (op === "contains");
    if (op === "begins") return one.startsWith(other);
    if (op === "ends") return one.endsWith(other);
    const typed = readTyped(value, "General").value;
    const own = cell?.v ?? null;
    if (op === "=" || op === "<>") return (one === other || (typeof typed === "number" && own === typed)) === (op === "=");
    if (typeof own !== typeof typed || own === null || own instanceof CellError) return false;
    const by = compareCells(own, typed, false);
    return op === ">" ? by > 0 : op === ">=" ? by >= 0 : op === "<" ? by < 0 : by <= 0;
  };
  return rule.and ? rule.tests.every(test) : rule.tests.some(test);
}
/** Hides the rows the filter leaves out. Null takes the filter away, and shows them again. */
export function setFilter(book: Book, id: number, filter: Filter | null, styles: Styles | null): Book {
  const sheet = sheetOf(book, id);
  const rows = new Map(sheet.rows);
  const show = (row: number, on: boolean) => {
    const info = rows.get(row);
    if (on && info?.hidden) {
      const { hidden: _, ...rest } = info;
      if (Object.keys(rest).length) rows.set(row, rest);
      else rows.delete(row);
    } else if (!on && !info?.hidden) rows.set(row, { ...info, hidden: true });
  };
  const old = sheet.filter;
  if (old?.columns.size) for (let row = old.range.r1 + 1; row <= Math.min(old.range.r2, sheet.rowCount - 1); row += 1) show(row, true);
  if (filter?.columns.size && ![...filter.columns.values()].every(({ kind }) => kind === "kept")) for (let row = filter.range.r1 + 1; row <= Math.min(filter.range.r2, sheet.rowCount - 1); row += 1) {
    let fits = true;
    for (const [at, rule] of filter.columns) {
      const cell = cellAt(sheet, row, filter.range.c1 + at);
      if (!passes(rule, cell, shown(cell, styles, book.date1904))) fits = false;
    }
    show(row, fits);
  }
  return { ...book, sheets: book.sheets.map((one) => (one.id === id ? { ...one, filter, rows } : one)) };
}
/** The cells with something around a place, as far as they are together. */
export function around(sheet: Sheet, row: number, col: number): Range {
  const range = { r1: row, c1: col, r2: row, c2: col };
  const some = (r1: number, r2: number, c1: number, c2: number) => {
    for (let r = Math.max(0, r1); r <= r2; r += 1) for (let c = Math.max(0, c1); c <= c2; c += 1) if (!isEmpty(cellAt(sheet, r, c))) return true;
    return false;
  };
  for (let grown = true; grown; ) {
    grown = false;
    if (range.r2 + 1 < sheet.rowCount && some(range.r2 + 1, range.r2 + 1, range.c1 - 1, range.c2 + 1)) [range.r2, grown] = [range.r2 + 1, true];
    if (range.r1 > 0 && some(range.r1 - 1, range.r1 - 1, range.c1 - 1, range.c2 + 1)) [range.r1, grown] = [range.r1 - 1, true];
    if (range.c2 + 1 < sheet.colCount && some(range.r1 - 1, range.r2 + 1, range.c2 + 1, range.c2 + 1)) [range.c2, grown] = [range.c2 + 1, true];
    if (range.c1 > 0 && some(range.r1 - 1, range.r2 + 1, range.c1 - 1, range.c1 - 1)) [range.c1, grown] = [range.c1 - 1, true];
  }
  return range;
}

// ---- Sheets. ----

export function sheetProblem(book: Book, name: string, id?: number): string | null {
  if (!name.trim()) return "A sheet needs a name.";
  if (name.length > 31) return "The name of a sheet has at most 31 characters.";
  if (/[\\/?*[\]:]/.test(name) || /^'|'$/.test(name)) return "The name of a sheet can't have \\ / ? * [ ] : in it, or a ' at its ends.";
  return book.sheets.some((sheet) => sheet.id !== id && sheet.name.toLowerCase() === name.toLowerCase()) ? "Another sheet has this name." : null;
}
const freeName = (book: Book, base: string) => {
  for (let i = 1; ; i += 1) {
    const end = /^Sheet$/.test(base) ? String(i) : ` (${i + 1})`;
    const name = base.slice(0, 31 - end.length) + end;
    if (!sheetProblem(book, name)) return name;
  }
};
export function addSheet(book: Book, after: number): { book: Book; id: number } {
  const sheet = emptySheet(freeName(book, "Sheet"));
  const at = book.sheets.findIndex(({ id }) => id === after) + 1;
  return { book: { ...book, sheets: [...book.sheets.slice(0, at), sheet, ...book.sheets.slice(at)] }, id: sheet.id };
}
export function copySheet(book: Book, id: number): { book: Book; id: number } {
  const at = book.sheets.findIndex((sheet) => sheet.id === id);
  const from = book.sheets[at]!;
  const copy: Sheet = { ...from, id: newId(), name: freeName(book, from.name), hidden: false, path: null, copyOf: from.path ?? from.copyOf, tables: [], fixed: undefined, validations: from.validations.map((one) => (one.newer ? { ...one, newer: undefined } : one)), drawings: from.drawings.filter(({ chart }) => chart).map((one) => ({ ...one, index: undefined })) };
  return { book: { ...book, sheets: [...book.sheets.slice(0, at + 1), copy, ...book.sheets.slice(at + 1)] }, id: copy.id };
}
export function nameSheet(book: Book, id: number, name: string): Book {
  const sheet = sheetOf(book, id);
  if (sheet.name === name) return book;
  const problem = sheetProblem(book, name, id);
  if (problem) throw new Error(problem);
  const draft = new Draft(book);
  mapAll(draft, (formula) => renameSheet(formula, sheet.name, name));
  draft.sheet(id).name = name;
  draft.book.log = [...draft.book.log, { rename: sheet.name, to: name }];
  return draft.book;
}
export function dropSheet(book: Book, id: number): Book {
  if (book.sheets.filter((sheet) => !sheet.hidden && sheet.id !== id).length === 0) throw new Error("A workbook needs at least one sheet that can be seen.");
  const sheet = sheetOf(book, id);
  const draft = new Draft({ ...book, sheets: book.sheets.filter((one) => one.id !== id), names: book.names.filter((name) => name.sheet !== id) });
  mapAll(draft, (formula) => renameSheet(formula, sheet.name, null));
  draft.book.log = [...draft.book.log, { rename: sheet.name, to: null }];
  return draft.book;
}
export const change = (book: Book, id: number, now: Partial<Sheet>): Book => ({ ...book, sheets: book.sheets.map((sheet) => (sheet.id === id ? { ...sheet, ...now } : sheet)) });
export { cellName, colName, toBlocks };
