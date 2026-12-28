// Works out the formulas of a book. After an edit, only those that depend on what changed.
import "./functions";
import { E, evaluate, isGrid, isRef, oneOf, parseFormula, refsIn, type Context, type Grid, type Node, type Ref, type Val } from "./formula";
import { VOLATILE } from "./functions";
import { cellAt, cellsOf, changedCells, Draft, filteredIn, isEmpty, keyOf, placeOf, rowAt, sheetOf, type Book, type Cell, type CellError, type Scalar, type Sheet } from "./model";
import type { Range } from "./refs";

interface Formula {
  sheet: number;
  row: number;
  col: number;
  node: Node | null;
  volatile: boolean;
  /** It leaves out hidden rows, so it changes with them. */
  sees: boolean;
  /** What it looks at, to take it out again. */
  cells: { graph: Graph; key: number }[];
  areas: { graph: Graph; area: Area }[];
}
interface Area extends Range {
  users: Set<Formula>;
  key: string;
}
interface Graph {
  formulas: Map<number, Formula>;
  /** By the cell they look at. */
  users: Map<number, Set<Formula>>;
  areas: Map<string, Area>;
  /** Areas by the squares of 256 rows and 8 columns they touch. */
  tiles: Map<number, Set<Area>>;
  /** Those that touch many. */
  large: Set<Area>;
}
const emptyGraph = (): Graph => ({ formulas: new Map(), users: new Map(), areas: new Map(), tiles: new Map(), large: new Set() });
const tileOf = (row: number, col: number) => (row >> 8) * 4096 + (col >> 3);
const MOST_TILES = 64;

/** Thrown when a formula needs another one first. */
class Wait {
  keys: [sheet: number, key: number][] = [];
}
class NeedsLibrary {
  constructor(readonly name: string) {}
}

/** Names of the library that are written with dots. */
type Library = Record<string, unknown>;
const inLibrary = (library: Library, name: string): ((...args: unknown[]) => unknown) | null => {
  let found: unknown = library;
  for (const part of name.split(".")) found = (found as Library | undefined)?.[part];
  if (typeof found !== "function") found = library[name.replaceAll(".", "")];
  return typeof found === "function" ? (found as (...args: unknown[]) => unknown) : null;
};

const parsed = new Map<string, Node | null>();
/** Null: it isn't a formula. */
export function nodeOf(formula: string): Node | null {
  let node = parsed.get(formula);
  if (node === undefined) {
    try {
      node = parseFormula(formula);
    } catch {
      node = null;
    }
    if (parsed.size > 200_000) parsed.clear();
    parsed.set(formula, node);
  }
  return node;
}

export class Calc {
  private graphs: Map<number, Graph> | null = null;
  private library: Library | null = null;
  /** A sheet has a function that isn't there yet. Load it, and work out all again. */
  wantsLibrary = false;
  /** Formulas that had no room for all they give: they look again each time. */
  private blocked = new Set<number>();
  /** Formulas that go round in a circle, after the last work. */
  circular = 0;

  setLibrary(library: Library) {
    this.library = library;
    this.wantsLibrary = false;
  }

  /** `after`, an edit of `before`, with all that depends on it. */
  update(before: Book, after: Book): Book {
    const changed = changedCells(before, after);
    if (!changed) return this.all(after);
    const hid = after.sheets.some((sheet) => before.sheets.find(({ id }) => id === sheet.id)?.rows !== sheet.rows);
    if (!changed.size && !hid) return after;
    if (!this.graphs) {
      // Without formulas there is nothing to do, and no need to look at each cell for that again.
      this.build(after);
    } else this.adopt(changed, after);
    const start: [number, number][] = [];
    for (const [sheet, keys] of changed) for (const key of keys) start.push([sheet, key]);
    if (hid) for (const [sheet, { formulas }] of this.graphs!) for (const [key, { sees }] of formulas) if (sees) start.push([sheet, key]);
    if (!start.length) return after;
    return this.work(after, start, false);
  }
  /** The books are both worked out, such as after an undo. */
  follow(before: Book, after: Book) {
    if (!this.graphs) return;
    const changed = changedCells(before, after);
    if (changed) this.adopt(changed, after);
    else this.graphs = null;
  }
  /** Works out every formula. `only`: those that have no value yet, or give another one each day. */
  all(book: Book, only?: (cell: Cell) => boolean): Book {
    this.build(book);
    const start: [number, number][] = [];
    for (const [sheet, { formulas }] of this.graphs!) {
      const from = only && sheetOf(book, sheet);
      for (const [key, formula] of formulas) if (!from || formula.volatile || only(cellAt(from, ...placeOf(key))!)) start.push([sheet, key]);
    }
    return this.work(book, start, true);
  }

  private graph(sheet: number): Graph {
    let graph = this.graphs!.get(sheet);
    if (!graph) this.graphs!.set(sheet, (graph = emptyGraph()));
    return graph;
  }
  private build(book: Book) {
    this.graphs = new Map();
    for (const sheet of book.sheets) {
      this.graph(sheet.id);
      for (let i = 0; i < sheet.rowCount; i += 1) {
        const row = rowAt(sheet, i);
        // Rows of the file that have no formula aren't even read.
        if (!row || (row.cells === null && !row.raw!.includes("<f") && !row.raw!.includes("="))) continue;
        const cells = cellsOf(row);
        for (let col = 0; col < cells.length; col += 1) if (cells[col]?.f !== undefined) this.add(book, sheet, i, col, cells[col]!.f!);
      }
    }
  }
  private adopt(changed: Map<number, number[]>, book: Book) {
    for (const [id, keys] of changed) {
      const sheet = sheetOf(book, id);
      const graph = this.graph(id);
      for (const key of keys) {
        const old = graph.formulas.get(key);
        if (old) this.remove(graph, key, old);
        const [row, col] = placeOf(key);
        const formula = cellAt(sheet, row, col)?.f;
        if (formula !== undefined) this.add(book, sheet, row, col, formula);
      }
    }
  }
  private remove(graph: Graph, key: number, formula: Formula) {
    graph.formulas.delete(key);
    for (const { graph: on, key: at } of formula.cells) on.users.get(at)?.delete(formula);
    for (const { graph: on, area } of formula.areas) {
      area.users.delete(formula);
      if (area.users.size) continue;
      on.areas.delete(area.key);
      on.large.delete(area);
      eachTile(area, (tile) => on.tiles.get(tile)?.delete(area));
    }
  }
  private add(book: Book, sheet: Sheet, row: number, col: number, text: string) {
    const node = nodeOf(text);
    const formula: Formula = { sheet: sheet.id, row, col, node, volatile: false, sees: false, cells: [], areas: [] };
    this.graph(sheet.id).formulas.set(keyOf(row, col), formula);
    if (!node) return;
    const seen = new Set<string>();
    const look = (from: Node, home: number) =>
      refsIn(from, {
        ref: (name, range) => {
          const on = name === undefined ? home : book.sheets.find((one) => one.name.toLowerCase() === name.toLowerCase())?.id;
          if (on !== undefined) this.watch(formula, this.graph(on), range);
        },
        name: (name) => {
          if (seen.has(name)) return;
          seen.add(name);
          const named = namedNode(book, name, home);
          if (named) look(named, home);
        },
        table: (name) => {
          for (const one of book.sheets) for (const table of one.tables) if (table.name.toLowerCase() === name.toLowerCase()) this.watch(formula, this.graph(one.id), table.range);
          if (name === "") for (const table of sheet.tables) this.watch(formula, this.graph(sheet.id), table.range);
        },
        call: (name) => {
          if (name === "SUBTOTAL") formula.sees = true;
          if (VOLATILE.has(name)) formula.volatile = true;
          else if (!seen.has(name)) {
            seen.add(name);
            const named = book.names.length ? namedNode(book, name, home) : null;
            if (named) look(named, home);
          }
        },
      });
    look(node, sheet.id);
  }
  private watch(formula: Formula, graph: Graph, range: Range) {
    if (range.r1 === range.r2 && range.c1 === range.c2) {
      const key = keyOf(range.r1, range.c1);
      let users = graph.users.get(key);
      if (!users) graph.users.set(key, (users = new Set()));
      users.add(formula);
      formula.cells.push({ graph, key });
      return;
    }
    const key = `${range.r1},${range.c1},${range.r2},${range.c2}`;
    let area = graph.areas.get(key);
    if (!area) {
      area = { r1: range.r1, c1: range.c1, r2: range.r2, c2: range.c2, users: new Set(), key };
      graph.areas.set(key, area);
      const own = area;
      if (!eachTile(area, (tile) => {
        let areas = graph.tiles.get(tile);
        if (!areas) graph.tiles.set(tile, (areas = new Set()));
        areas.add(own);
      })) graph.large.add(area);
    }
    area.users.add(formula);
    formula.areas.push({ graph, area });
  }

  private work(book: Book, start: readonly [number, number][], alone: boolean): Book {
    // What is to be done, by sheet, and how many in each column: most areas have none in theirs.
    const waiting = new Map<number, Set<number>>();
    const columns = new Map<number, Map<number, number>>();
    const order: Formula[] = [];
    const reached = new Set<Area>();
    const queue: [number, number][] = [];
    const mark = (formula: Formula) => {
      const key = keyOf(formula.row, formula.col);
      let keys = waiting.get(formula.sheet);
      if (!keys) waiting.set(formula.sheet, (keys = new Set()));
      if (keys.has(key)) return;
      keys.add(key);
      let counts = columns.get(formula.sheet);
      if (!counts) columns.set(formula.sheet, (counts = new Map()));
      counts.set(formula.col, (counts.get(formula.col) ?? 0) + 1);
      order.push(formula);
      queue.push([formula.sheet, key]);
      const size = cellAt(sheetOf(draft.book, formula.sheet), formula.row, formula.col)?.size;
      if (size) for (let r = 0; r < size[0]; r += 1) for (let c = 0; c < size[1]; c += 1) if (r || c) queue.push([formula.sheet, keyOf(formula.row + r, formula.col + c)]);
    };
    const spread = () => {
      while (queue.length) {
        const [sheet, key] = queue.pop()!;
        const graph = this.graphs!.get(sheet);
        if (!graph) continue;
        const users = graph.users.get(key);
        if (users) for (const user of users) mark(user);
        if (!graph.areas.size) continue;
        const [row, col] = placeOf(key);
        for (const areas of [graph.tiles.get(tileOf(row, col)), graph.large]) {
          if (areas) for (const area of areas) {
            if (reached.has(area) || row < area.r1 || row > area.r2 || col < area.c1 || col > area.c2) continue;
            reached.add(area);
            for (const user of area.users) mark(user);
          }
        }
      }
    };
    const draft = new Draft(book);
    for (const [sheet, key] of start) {
      const formula = this.graphs!.get(sheet)?.formulas.get(key);
      if (formula) mark(formula);
      else queue.push([sheet, key]);
    }
    for (const { formulas } of this.graphs!.values()) for (const formula of formulas.values()) if (formula.volatile || (this.blocked.size && this.blocked.has(keyOf(formula.row, formula.col)))) mark(formula);
    this.blocked.clear();
    if (!alone || start.length) spread();
    this.circular = 0;
    if (!order.length) return book;
    // Most sheets are written from the top left, so few have to wait for another.
    order.sort((a, b) => a.sheet - b.sheet || a.row - b.row || a.col - b.col);

    const done = (formula: Formula) => {
      waiting.get(formula.sheet)!.delete(keyOf(formula.row, formula.col));
      const counts = columns.get(formula.sheet)!;
      counts.set(formula.col, counts.get(formula.col)! - 1);
    };
    const context = this.context(draft, waiting, columns);
    const open = new Set<Formula>();
    let steps = 0;
    for (let i = 0; i < order.length; i += 1) {
      if (!waiting.get(order[i]!.sheet)!.has(keyOf(order[i]!.row, order[i]!.col))) continue;
      const stack = [order[i]!];
      while (stack.length) {
        const formula = stack[stack.length - 1]!;
        if (!waiting.get(formula.sheet)!.has(keyOf(formula.row, formula.col))) {
          stack.pop();
          open.delete(formula);
          continue;
        }
        open.add(formula);
        let value: Val;
        let stale = false;
        try {
          const ctx = context(formula);
          value = formula.node ? evaluate(formula.node, ctx) : E.name;
          // From a file that has no list here, one value is meant, as Excel did before it had lists.
          const cell = cellAt(sheetOf(draft.book, formula.sheet), formula.row, formula.col);
          const lists = cell?.raw === undefined || cell.size !== undefined;
          if (!lists || (isRef(value) && value.r1 === value.r2 && value.c1 === value.c2)) value = oneOf(value, ctx);
          else if (isRef(value)) value = gridFor(value, ctx);
        } catch (cause) {
          if (cause instanceof Wait) {
            const next = cause.keys.map(([sheet, key]) => this.graphs!.get(sheet)!.formulas.get(key)!).filter((one) => one !== formula && !open.has(one));
            if (next.length) {
              stack.push(...next.reverse());
              continue;
            }
            // Every one it needs waits for it.
            value = E.ref;
            this.circular += 1;
          } else if (cause instanceof NeedsLibrary) {
            value = null;
            stale = true;
          } else if (cause instanceof RangeError) value = E.num; // too deep, or too large
          else throw cause;
        }
        stack.pop();
        open.delete(formula);
        done(formula);
        this.put(draft, formula, value, stale, context(formula), (keys) => {
          // Cells it fills now, or no longer, can be in formulas that were done before.
          if ((steps += 1) > 10_000) return;
          for (const key of keys) queue.push([formula.sheet, key]);
          reached.clear();
          spread();
        });
      }
    }
    return draft.book;
  }

  private put(draft: Draft, { sheet: id, row, col }: Formula, value: Val, stale: boolean, ctx: Context, changed: (keys: number[]) => void) {
    const sheet = sheetOf(draft.book, id);
    const cell = cellAt(sheet, row, col);
    if (!cell) return;
    if (stale) {
      if (!cell.stale) draft.set(id, row, col, { ...cell, stale: true, raw: undefined });
      return;
    }
    const grid = isGrid(value) && (value.length > 1 || value[0]!.length > 1) ? value : null;
    const old = cell.size;
    if (!grid && !old) {
      const one = oneOf(value, ctx);
      if (!same(one, cell.v) || cell.stale) draft.set(id, row, col, { ...cell, v: tidy(one), raw: undefined, stale: undefined });
      return;
    }
    let size: [number, number] = grid ? [grid.length, grid[0]!.length] : [1, 1];
    const keys: number[] = [];
    const now = (r: number, c: number) => cellAt(sheetOf(draft.book, id), row + r, col + c);
    const isOwn = (r: number, c: number, other: Cell | undefined) => other?.up !== undefined && other.up[0] === r && other.up[1] === c;
    let blocked = row + size[0] > 1_048_576 || col + size[1] > 16_384;
    for (let r = 0; r < size[0] && !blocked; r += 1) for (let c = 0; c < size[1]; c += 1) if ((r || c) && !isEmpty(now(r, c)) && !isOwn(r, c, now(r, c))) blocked = true;
    if (blocked) size = [1, 1];
    if (blocked) this.blocked.add(keyOf(row, col));
    if (old) for (let r = 0; r < old[0]; r += 1) for (let c = 0; c < old[1]; c += 1) {
      const there = now(r, c);
      if ((r < size[0] && c < size[1]) || !isOwn(r, c, there)) continue;
      draft.set(id, row + r, col + c, there!.s ? { v: null, s: there!.s } : undefined);
      keys.push(keyOf(row + r, col + c));
    }
    for (let r = 0; r < size[0]; r += 1) for (let c = 0; c < size[1]; c += 1) {
      const one = blocked ? E.spill : tidy(grid ? grid[r]![c]! : oneOf(value, ctx));
      const there = now(r, c);
      if (!r && !c) {
        if (!same(one, cell.v) || cell.stale || (old?.[0] ?? 1) !== size[0] || (old?.[1] ?? 1) !== size[1]) draft.set(id, row, col, { ...cell, v: one, size: size[0] * size[1] > 1 ? size : undefined, raw: undefined, stale: undefined });
      } else if (!there?.up || !same(there.v, one)) {
        draft.set(id, row + r, col + c, { v: one, s: there?.s ?? 0, up: [r, c] });
        keys.push(keyOf(row + r, col + c));
      }
    }
    if (keys.length) changed(keys);
  }

  private context(draft: Draft, waiting: Map<number, Set<number>>, columns: Map<number, Map<number, number>>): (formula: { sheet: number; row: number; col: number }) => Context {
    const { book } = draft;
    const ids = new Map(book.sheets.map((sheet) => [sheet.name.toLowerCase(), sheet.id]));
    const isWaiting = (sheet: number, row: number, col: number) => (columns.get(sheet)?.get(col) ?? 0) > 0 && waiting.get(sheet)!.has(keyOf(row, col));
    // A cell that a waiting formula fills waits with it.
    const waitsFor = (sheet: Sheet, row: number, col: number): number | null => {
      if (isWaiting(sheet.id, row, col)) return keyOf(row, col);
      const up = cellAt(sheet, row, col)?.up;
      return up && isWaiting(sheet.id, row - up[0], col - up[1]) ? keyOf(row - up[0], col - up[1]) : null;
    };
    const base = {
      date1904: book.date1904,
      vars: null,
      cell: (id: number, row: number, col: number): Scalar => {
        const sheet = sheetOf(draft.book, id);
        const key = waitsFor(sheet, row, col);
        if (key !== null) {
          const wait = new Wait();
          wait.keys.push([id, key]);
          throw wait;
        }
        return cellAt(sheet, row, col)?.v ?? null;
      },
      each: (ref: Ref, visit: (value: Scalar, row: number, col: number) => void) => {
        const sheet = sheetOf(draft.book, ref.sheet);
        const counts = columns.get(ref.sheet);
        const wait = new Wait();
        if (counts) for (const [col, count] of counts) {
          if (!count || col < ref.c1 || col > ref.c2) continue;
          const keys = waiting.get(ref.sheet)!;
          const last = Math.min(ref.r2, sheet.rowCount - 1);
          for (let row = ref.r1; row <= last; row += 1) if (keys.has(keyOf(row, col))) wait.keys.push([ref.sheet, keyOf(row, col)]);
        }
        if (wait.keys.length) throw wait;
        const last = Math.min(ref.r2, sheet.rowCount - 1);
        for (let row = ref.r1; row <= last; row += 1) {
          const here = rowAt(sheet, row);
          if (!here) continue;
          const cells = cellsOf(here);
          const end = Math.min(ref.c2, cells.length - 1);
          for (let col = ref.c1; col <= end; col += 1) {
            const cell = cells[col];
            if (cell && cell.v !== null) visit(cell.v, row, col);
          }
        }
      },
      used: (id: number) => {
        const sheet = sheetOf(draft.book, id);
        return { rows: sheet.rowCount, cols: sheet.colCount };
      },
      sheetId: (name: string) => ids.get(name.toLowerCase()) ?? null,
      sheetNames: () => book.sheets.map(({ name }) => name),
      formula: (id: number, row: number, col: number) => cellAt(sheetOf(draft.book, id), row, col)?.f,
      hidden: (id: number, row: number, byHand: boolean) => {
        const sheet = sheetOf(draft.book, id);
        return sheet.rows.get(row)?.hidden === true && (byHand || filteredIn(sheet)?.(row) === true);
      },
      size: (id: number, row: number, col: number) => cellAt(sheetOf(draft.book, id), row, col)?.size,
      library: (name: string) => {
        if (this.library) return inLibrary(this.library, name);
        if (!/^[A-Z][A-Z0-9.]*$/.test(name)) return null;
        this.wantsLibrary = true;
        throw new NeedsLibrary(name);
      },
    };
    return ({ sheet, row, col }) => ({
      ...base,
      sheet,
      row,
      col,
      name: (name) => namedNode(book, name, sheet),
      table: (name) => {
        for (const one of book.sheets) for (const table of one.tables) {
          if (name === "" ? one.id === sheet && row >= table.range.r1 && row <= table.range.r2 && col >= table.range.c1 && col <= table.range.c2 : table.name.toLowerCase() === name.toLowerCase()) return { sheet: one.id, table };
        }
        return null;
      },
    });
  }

  /** What a formula gives on a sheet, without putting it there: for rules that colour cells, and hints. */
  value(book: Book, sheet: number, row: number, col: number, formula: string): Scalar {
    const node = nodeOf(formula);
    if (!node) return E.name;
    try {
      const ctx = this.context(new Draft(book), new Map(), new Map())({ sheet, row, col });
      return oneOf(evaluate(node, ctx), ctx);
    } catch (cause) {
      if (cause instanceof NeedsLibrary || cause instanceof Wait || cause instanceof RangeError) return E.name;
      throw cause;
    }
  }
  /** The same with a list, such as the choices for a cell. */
  list(book: Book, sheet: number, row: number, col: number, formula: string): Scalar[] {
    const node = nodeOf(formula);
    if (!node) return [];
    try {
      const ctx = this.context(new Draft(book), new Map(), new Map())({ sheet, row, col });
      const value = evaluate(node, ctx);
      return (isRef(value) ? gridFor(value, ctx) : isGrid(value) ? value : [[oneOf(value, ctx)]]).flat().filter((one) => one !== null);
    } catch {
      return [];
    }
  }
}

function eachTile(area: Range, visit: (tile: number) => void): boolean {
  const [top, bottom, left, right] = [area.r1 >> 8, area.r2 >> 8, area.c1 >> 3, area.c2 >> 3];
  if ((bottom - top + 1) * (right - left + 1) > MOST_TILES) return false;
  for (let row = top; row <= bottom; row += 1) for (let col = left; col <= right; col += 1) visit(row * 4096 + col);
  return true;
}
const namedNode = (book: Book, name: string, sheet: number): Node | null => {
  if (!book.names.length) return null;
  const lower = name.toLowerCase();
  const found = book.names.find((one) => one.sheet === sheet && one.name.toLowerCase() === lower) ?? book.names.find((one) => one.sheet === null && one.name.toLowerCase() === lower);
  return found ? nodeOf(found.formula) : null;
};
const gridFor = (ref: Ref, ctx: Context): Grid => {
  const rows = Math.min(ref.r2, Math.max(ctx.used(ref.sheet).rows - 1, ref.r1)) - ref.r1 + 1;
  const cols = Math.min(ref.c2, Math.max(ctx.used(ref.sheet).cols - 1, ref.c1)) - ref.c1 + 1;
  const grid = Array.from({ length: rows }, () => new Array<Scalar>(cols).fill(null));
  ctx.each(ref, (value, row, col) => void (grid[row - ref.r1]![col - ref.c1] = value));
  return grid;
};
const same = (a: Scalar, b: Scalar) => a === b || (typeof a === "number" && typeof b === "number" && Number.isNaN(a) && Number.isNaN(b));
/** An empty cell that a formula points at counts as 0. */
const tidy = (value: Scalar): Scalar => (value === null ? 0 : value === undefined ? null : value);
export type { CellError };
