// Reads a formula and works it out. What the sheet has comes through a Context (calc.ts), functions are in functions.ts.
import { CellError, type Scalar, type Table } from "./model";
import { meets, parseRange, tokenize, type Range, type Token } from "./refs";

export type Node =
  | { k: "value"; v: Scalar }
  | { k: "ref"; sheet: string | undefined; range: Range }
  | { k: "name"; name: string }
  | { k: "table"; table: string; spec: string }
  | { k: "call"; name: string; args: Node[] }
  | { k: "apply"; to: Node; args: Node[] }
  | { k: "two"; op: string; a: Node; b: Node }
  | { k: "one"; op: "-" | "+" | "%" | "@" | "#"; a: Node }
  | { k: "array"; rows: Scalar[][] }
  | { k: "none" };

const CLOSE = { "(": ")", "{": "}" } as const;
const RANK: Record<string, number> = { "=": 1, "<>": 1, "<": 1, ">": 1, "<=": 1, ">=": 1, "&": 2, "+": 3, "-": 3, "*": 4, "/": 4, "^": 5 };

/** Throws with what is wrong, for the user. */
export function parseFormula(text: string): Node {
  const tokens = tokenize(text);
  let at = 0;
  const skip = () => {
    while (tokens[at]?.kind === "space") at += 1;
  };
  const peek = (): Token | undefined => (skip(), tokens[at]);
  const want = (kind: string) => {
    if (peek()?.kind !== kind) throw new Error(tokens[at] ? `“${tokens[at]!.text}” isn't expected there.` : `A “${kind}” is missing at the end.`);
    at += 1;
  };
  const args = (): Node[] => {
    want("(");
    const list: Node[] = [];
    if (peek()?.kind === ")") {
      at += 1;
      return list;
    }
    for (;;) {
      const next = peek();
      list.push(next?.kind === "," || next?.kind === ")" ? { k: "none" } : binary(0));
      if (peek()?.kind !== ",") break;
      at += 1;
    }
    want(")");
    return list;
  };
  const first = (): Node => {
    const token = peek();
    if (!token) throw new Error("Something is missing at the end.");
    at += 1;
    switch (token.kind) {
      case "number":
        return { k: "value", v: Number(token.text) };
      case "text":
        return { k: "value", v: token.text.slice(1, -1).replaceAll('""', '"') };
      case "error":
        return { k: "value", v: CellError.of(token.text.toUpperCase()) };
      case "ref": {
        const name = token.text.slice(token.text.lastIndexOf("!", token.text.length - 2) + 1);
        const range = parseRange(name);
        return range ? { k: "ref", sheet: token.sheet, range } : { k: "value", v: CellError.of("#REF!") };
      }
      case "function":
        return { k: "call", name: plainName(token.text), args: args() };
      case "name": {
        const upper = token.text.toUpperCase();
        if (upper === "TRUE" || upper === "FALSE") return { k: "value", v: upper === "TRUE" };
        const bracket = token.text.indexOf("[");
        return bracket >= 0 ? { k: "table", table: token.text.slice(0, bracket), spec: token.text.slice(bracket + 1, -1) } : { k: "name", name: plainName(token.text) };
      }
      case "(": {
        const inside = binary(0);
        want(CLOSE["("]);
        return inside;
      }
      case "{": {
        const rows: Scalar[][] = [[]];
        for (;;) {
          const item = first();
          const value = item.k === "one" && item.op !== "%" && item.a.k === "value" ? (item.op === "-" ? -(item.a.v as number) : item.a.v) : item.k === "value" ? item.v : undefined;
          if (value === undefined) throw new Error("Only values can be between { and }.");
          rows[rows.length - 1]!.push(value);
          const next = peek();
          at += 1;
          if (next?.kind === ";") rows.push([]);
          else if (next?.kind !== ",") {
            at -= 1;
            break;
          }
        }
        want(CLOSE["{"]);
        if (rows.some((row) => row.length !== rows[0]!.length)) throw new Error("The rows between { and } have different lengths.");
        return { k: "array", rows };
      }
      case "op":
        if (token.text === "-" || token.text === "+" || token.text === "@") return { k: "one", op: token.text, a: after(first()) };
    }
    throw new Error(`“${token.text}” isn't expected there.`);
  };
  const after = (start: Node): Node => {
    let node = start;
    for (;;) {
      const token = tokens[at];
      if (token?.kind === "op" && (token.text === "%" || token.text === "#")) {
        at += 1;
        node = { k: "one", op: token.text, a: node };
      } else if (token?.kind === "op" && token.text === ":") {
        at += 1;
        node = { k: "two", op: ":", a: node, b: first() };
      } else if (token?.kind === "(") node = { k: "apply", to: node, args: args() };
      else if (token?.kind === "space" && /^(ref|name)$/.test(tokens[at + 1]?.kind ?? "") && (node.k === "ref" || node.k === "name")) {
        at += 1;
        node = { k: "two", op: " ", a: node, b: first() };
      } else return node;
    }
  };
  const binary = (rank: number): Node => {
    let left = after(first());
    for (;;) {
      const token = peek();
      const own = token?.kind === "op" ? RANK[token.text] : undefined;
      if (own === undefined || own <= rank) return left;
      at += 1;
      left = { k: "two", op: token!.text, a: left, b: binary(own) };
    }
  };
  const node = binary(0);
  if (peek()) throw new Error(`“${tokens[at]!.text}” isn't expected there.`);
  return node;
}

/** Newer functions have a mark before their name in the file. */
export const plainName = (name: string) => name.replace(/^(?:_xlfn\.|_xlws\.|_xludf\.|_xlpm\.)+/i, "").toUpperCase();
const NEWER = new Set("ACOT ACOTH AGGREGATE ARABIC BASE BINOM.DIST BINOM.DIST.RANGE BINOM.INV BITAND BITLSHIFT BITOR BITRSHIFT BITXOR BYCOL BYROW CEILING.MATH CEILING.PRECISE CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST CHOOSECOLS CHOOSEROWS COMBINA CONCAT CONFIDENCE.NORM CONFIDENCE.T COT COTH COVARIANCE.P COVARIANCE.S CSC CSCH DAYS DECIMAL DROP ERF.PRECISE ERFC.PRECISE EXPAND EXPON.DIST F.DIST F.DIST.RT F.INV F.INV.RT F.TEST FLOOR.MATH FLOOR.PRECISE FORECAST.LINEAR FORMULATEXT GAMMA GAMMA.DIST GAMMA.INV GAMMALN.PRECISE GAUSS HSTACK HYPGEOM.DIST IFNA IFS ISFORMULA ISOWEEKNUM LAMBDA LET LOGNORM.DIST LOGNORM.INV MAKEARRAY MAP MAXIFS MINIFS MODE.MULT MODE.SNGL MUNIT NEGBINOM.DIST NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV NUMBERVALUE PDURATION PERCENTILE.EXC PERCENTILE.INC PERCENTRANK.EXC PERCENTRANK.INC PERMUTATIONA PHI POISSON.DIST QUARTILE.EXC QUARTILE.INC RANDARRAY RANK.AVG RANK.EQ REDUCE RRI SCAN SEC SECH SEQUENCE SHEET SHEETS SKEW.P SORTBY STDEV.P STDEV.S SWITCH T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST TAKE TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TOCOL TOROW UNICHAR UNICODE UNIQUE VAR.P VAR.S VSTACK WEIBULL.DIST WRAPCOLS WRAPROWS XLOOKUP XMATCH XOR Z.TEST".split(" "));
/** As people write it, from the file. */
export const fromFile = (formula: string) => (formula.includes("_xl") ? formula.replace(/_xl(?:fn|ws|pm|udf)\./gi, "") : formula);
/** As it goes to the file. */
export function toFile(formula: string): string {
  if (!/[A-Za-z]/.test(formula)) return formula;
  const tokens = tokenize(formula);
  // The names in LET and LAMBDA have a mark there, too.
  const params = new Set<string>();
  const open: { name: string; arg: number }[] = [];
  const solid = tokens.filter(({ kind }) => kind !== "space");
  solid.forEach(({ kind, text }, i) => {
    const top = open[open.length - 1];
    if (kind === "(") open.push({ name: solid[i - 1]?.kind === "function" ? solid[i - 1]!.text.toUpperCase() : "", arg: 0 });
    else if (kind === ")") open.pop();
    else if (kind === "," && top) top.arg += 1;
    else if (kind === "name" && top && solid[i + 1]?.kind === "," && /^[(,]$/.test(solid[i - 1]?.kind ?? "") && (top.name === "LAMBDA" || (top.name === "LET" && top.arg % 2 === 0))) params.add(text.toUpperCase());
  });
  return tokens
    .map(({ kind, text }) => {
      const name = text.toUpperCase();
      if (kind === "function") return NEWER.has(name) ? `_xlfn.${name}` : name === "FILTER" || name === "SORT" ? `_xlfn._xlws.${name}` : params.has(name) ? `_xlpm.${text}` : name;
      return kind === "name" && params.has(name) ? `_xlpm.${text}` : text;
    })
    .join("");
}

// ---- Values. ----

export interface Ref extends Range {
  readonly sheet: number;
}
export interface Lambda {
  readonly params: readonly string[];
  readonly body: Node;
  readonly vars: Vars;
}
export type Grid = readonly (readonly Scalar[])[];
export type Val = Scalar | Ref | Grid | Lambda | undefined;
type Vars = ReadonlyMap<string, Val> | null;

export interface Context {
  readonly sheet: number;
  readonly row: number;
  readonly col: number;
  readonly date1904: boolean;
  cell(sheet: number, row: number, col: number): Scalar;
  /** Only cells that have something. */
  each(ref: Ref, visit: (value: Scalar, row: number, col: number) => void): void;
  used(sheet: number): { rows: number; cols: number };
  sheetId(name: string): number | null;
  sheetNames(): readonly string[];
  name(name: string): Node | null;
  table(name: string): { sheet: number; table: Table } | null;
  formula(sheet: number, row: number, col: number): string | undefined;
  /** Hidden by a filter, or, with `byHand`, at all. */
  hidden(sheet: number, row: number, byHand: boolean): boolean;
  /** How far a formula that fills cells goes. */
  size(sheet: number, row: number, col: number): readonly [number, number] | undefined;
  /** The functions few sheets need. It may stop the work until they are there. */
  library(name: string): ((...args: unknown[]) => unknown) | null;
  readonly vars: Vars;
}

export const isGrid = (value: Val): value is Grid => Array.isArray(value);
export const isRef = (value: Val): value is Ref => typeof value === "object" && value !== null && "r1" in value;
export const isLambda = (value: Val): value is Lambda => typeof value === "object" && value !== null && "params" in value;
export const E = { value: CellError.of("#VALUE!"), ref: CellError.of("#REF!"), name: CellError.of("#NAME?"), num: CellError.of("#NUM!"), na: CellError.of("#N/A"), zero: CellError.of("#DIV/0!"), empty: CellError.of("#NULL!"), spill: CellError.of("#SPILL!"), calc: CellError.of("#CALC!") };

/** All values of an area, as far as the sheet has any. */
export function gridOf(value: Val, ctx: Context): Grid {
  if (isGrid(value)) return value;
  if (!isRef(value)) return [[isLambda(value) ? E.calc : (value ?? null)]];
  if (value.r1 === value.r2 && value.c1 === value.c2) return [[ctx.cell(value.sheet, value.r1, value.c1)]];
  const used = ctx.used(value.sheet);
  const rows = Math.max(1, Math.min(value.r2, Math.max(used.rows - 1, value.r1)) - value.r1 + 1);
  const cols = Math.max(1, Math.min(value.c2, Math.max(used.cols - 1, value.c1)) - value.c1 + 1);
  const grid: Scalar[][] = Array.from({ length: rows }, () => new Array<Scalar>(cols).fill(null));
  ctx.each(value, (cell, row, col) => {
    const line = grid[row - value.r1];
    if (line && col - value.c1 < cols) line[col - value.c1] = cell;
  });
  return grid;
}
/** One value: of an area, the one beside the formula, or the first. */
export function oneOf(value: Val, ctx: Context): Scalar {
  if (isGrid(value)) return value[0]?.[0] ?? null;
  if (isLambda(value)) return E.calc;
  if (!isRef(value)) return value ?? null;
  const { r1, r2, c1, c2, sheet } = value;
  if (r1 === r2 && c1 === c2) return ctx.cell(sheet, r1, c1);
  if (c1 === c2 && ctx.row >= r1 && ctx.row <= r2) return ctx.cell(sheet, ctx.row, c1);
  if (r1 === r2 && ctx.col >= c1 && ctx.col <= c2) return ctx.cell(sheet, r1, ctx.col);
  return E.value;
}

export function num(value: Scalar | undefined): number {
  if (typeof value === "number") return value;
  if (value === null || value === undefined) return 0;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof CellError) throw value;
  const text = value.trim();
  const plain = Number(text.replace(/^([-+]?)[$€£¥₹]/, "$1").replace(/,(?=\d{3})/g, ""));
  if (text !== "" && Number.isFinite(plain)) return plain;
  if (/^[-+]?[\d.,]+%$/.test(text)) return Number(text.slice(0, -1).replaceAll(",", "")) / 100;
  const date = dateText(text);
  if (date !== null) return date;
  throw E.value;
}
/** Set by functions.ts: a date as text is a number, too. */
let dateText: (text: string) => number | null = () => null;
export const readDatesWith = (read: typeof dateText) => void (dateText = read);

export function str(value: Scalar | undefined): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  if (value instanceof CellError) throw value;
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return numberText(value);
}
/** 15 digits, as Excel has them: 0.1+0.2 is 0.3. */
export function numberText(value: number): string {
  const size = Math.abs(value);
  if (size >= 1e21 || (size < 1e-9 && size > 0)) return value.toExponential().replace(/e([+-])(\d)$/, "E$10$2").replace("e", "E");
  return String(Number(value.toPrecision(15)));
}
export function bool(value: Scalar | undefined): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (value === null || value === undefined) return false;
  if (value instanceof CellError) throw value;
  if (/^(true|false)$/i.test(value)) return value.toLowerCase() === "true";
  throw E.value;
}

const order = (value: Scalar) => (typeof value === "number" ? 0 : typeof value === "string" ? 1 : typeof value === "boolean" ? 2 : 3);
let collator: Intl.Collator | null = null;
/** Numbers, then text, then TRUE and FALSE. Capitals don't matter. */
export function compare(a: Scalar, b: Scalar): number {
  if (a instanceof CellError) throw a;
  if (b instanceof CellError) throw b;
  if (a === null) a = typeof b === "string" ? "" : typeof b === "boolean" ? false : 0;
  if (b === null) b = typeof a === "string" ? "" : typeof a === "boolean" ? false : 0;
  const by = order(a) - order(b);
  if (by) return by;
  if (typeof a !== "string") return a === b || Number(Number(a).toPrecision(15)) === Number(Number(b).toPrecision(15)) ? 0 : Number(a) - Number(b);
  if (a === b) return 0;
  return (collator ??= new Intl.Collator(undefined, { sensitivity: "accent" })).compare(a, b as string);
}

function two(op: string, a: Scalar, b: Scalar): Scalar {
  switch (op) {
    case "&":
      return str(a) + str(b);
    case "=":
      return compare(a, b) === 0;
    case "<>":
      return compare(a, b) !== 0;
    case "<":
      return compare(a, b) < 0;
    case ">":
      return compare(a, b) > 0;
    case "<=":
      return compare(a, b) <= 0;
    case ">=":
      return compare(a, b) >= 0;
  }
  const [x, y] = [num(a), num(b)];
  let result: number;
  if (op === "+" || op === "-") {
    result = op === "+" ? x + y : x - y;
    // 0.3-0.1-0.2 is nothing, not 0.00000000000000003.
    if (result !== 0 && Math.abs(result) < 1e-15 * Math.max(Math.abs(x), Math.abs(y))) result = 0;
  } else if (op === "*") result = x * y;
  else if (op === "/") {
    if (y === 0) return E.zero;
    result = x / y;
  } else {
    if (x === 0 && y === 0) return E.num;
    if (x === 0 && y < 0) return E.zero;
    result = x ** y;
  }
  return Number.isFinite(result) ? result : E.num;
}

const isOneCell = (value: Val) => (isRef(value) ? value.r1 === value.r2 && value.c1 === value.c2 : !isGrid(value) || (value.length === 1 && value[0]!.length === 1));
/** Works on single values, or on each value of areas beside each other. */
export function each(args: readonly Val[], ctx: Context, work: (...values: (Scalar | undefined)[]) => Scalar): Val {
  const guarded = (values: (Scalar | undefined)[]) => {
    try {
      return work(...values);
    } catch (cause) {
      if (cause instanceof CellError) return cause;
      throw cause;
    }
  };
  if (args.every(isOneCell)) return guarded(args.map((arg) => (arg === undefined ? undefined : isGrid(arg) ? arg[0]![0]! : oneOf(arg, ctx))));
  const grids = args.map((arg) => (arg === undefined ? undefined : gridOf(arg, ctx)));
  const rows = Math.max(...grids.map((grid) => grid?.length ?? 1));
  const cols = Math.max(...grids.map((grid) => grid?.[0]!.length ?? 1));
  return Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) =>
      guarded(
        grids.map((grid) => {
          if (!grid) return undefined;
          const row = grid.length === 1 ? grid[0] : grid[r];
          return row ? (row.length === 1 ? row[0] : (row[c] ?? (c < row.length ? null : E.na))) : E.na;
        }),
      ),
    ),
  );
}

/** `args`: not worked out yet, since IF needs only one of its two. */
export type Fn = (args: readonly Node[], ctx: Context) => Val;
export const FUNCTIONS: Record<string, Fn> = Object.create(null) as Record<string, Fn>;

export function callLambda(fn: Val, args: readonly Val[], ctx: Context): Val {
  if (!isLambda(fn)) return E.value;
  if (args.length > fn.params.length) return E.value;
  const vars = new Map(fn.vars ?? []);
  fn.params.forEach((name, i) => vars.set(name, args[i]));
  return evaluate(fn.body, { ...ctx, vars });
}

const tableRef = (node: Extract<Node, { k: "table" }>, ctx: Context): Val => {
  const found = ctx.table(node.table);
  if (!found) return E.ref;
  const { range, columns, header, totals } = found.table;
  let [r1, r2] = [range.r1 + (header ? 1 : 0), range.r2 - (totals ? 1 : 0)];
  let [c1, c2] = [range.c1, range.c2];
  const parts = node.spec.startsWith("[") ? [...node.spec.matchAll(/\[([^[\]]*)\]/g)].map((match) => match[1]!) : [node.spec];
  const columnsNamed: number[] = [];
  for (const raw of parts) {
    const part = raw.trim().replace(/'(.)/g, "$1");
    const special = part.toLowerCase();
    if (special === "") continue;
    if (special === "#all") [r1, r2] = [range.r1, range.r2];
    else if (special === "#headers") [r1, r2] = [range.r1, range.r1];
    else if (special === "#totals") [r1, r2] = [range.r2, range.r2];
    else if (special === "#data") continue;
    else if (special === "#this row") [r1, r2] = [ctx.row, ctx.row];
    else {
      let name = part;
      if (name.startsWith("@")) {
        [r1, r2] = [ctx.row, ctx.row];
        name = name.slice(1).replace(/^\[|\]$/g, "");
        if (name === "") continue;
      }
      const index = columns.findIndex((column) => column.toLowerCase() === name.toLowerCase());
      if (index < 0) return E.ref;
      columnsNamed.push(range.c1 + index);
    }
  }
  if (node.spec.trim().startsWith("@")) [r1, r2] = [ctx.row, ctx.row];
  if (columnsNamed.length) [c1, c2] = [Math.min(...columnsNamed), Math.max(...columnsNamed)];
  return { sheet: found.sheet, r1, c1, r2, c2 };
};

export function evaluate(node: Node, ctx: Context): Val {
  switch (node.k) {
    case "value":
      return node.v;
    case "none":
      return null;
    case "array":
      return node.rows;
    case "ref": {
      if (node.sheet === undefined) return { sheet: ctx.sheet, ...node.range };
      const id = ctx.sheetId(node.sheet);
      return id === null ? E.ref : { sheet: id, ...node.range };
    }
    case "name": {
      if (ctx.vars?.has(node.name)) return ctx.vars.get(node.name);
      const named = ctx.name(node.name);
      return named ? evaluate(named, { ...ctx, vars: null }) : E.name;
    }
    case "table":
      return tableRef(node, ctx);
    case "apply": {
      const to = evaluate(node.to, ctx);
      return callLambda(to, node.args.map((arg) => evaluate(arg, ctx)), ctx);
    }
    case "one": {
      const value = evaluate(node.a, ctx);
      if (node.op === "@") return oneOf(value, ctx);
      if (node.op === "#") {
        if (!isRef(value)) return E.ref;
        ctx.cell(value.sheet, value.r1, value.c1);
        const size = ctx.size(value.sheet, value.r1, value.c1);
        return size ? { ...value, r2: value.r1 + size[0] - 1, c2: value.c1 + size[1] - 1 } : E.ref;
      }
      if (node.op === "+") return value;
      return each([value], ctx, node.op === "%" ? (one) => num(one) / 100 : (one) => -num(one));
    }
    case "two": {
      const [a, b] = [evaluate(node.a, ctx), evaluate(node.b, ctx)];
      if (node.op === ":" || node.op === " ") {
        if (a instanceof CellError) return a;
        if (b instanceof CellError) return b;
        if (!isRef(a) || !isRef(b) || a.sheet !== b.sheet) return E.value;
        if (node.op === ":") return { sheet: a.sheet, r1: Math.min(a.r1, b.r1), c1: Math.min(a.c1, b.c1), r2: Math.max(a.r2, b.r2), c2: Math.max(a.c2, b.c2) };
        return meets(a, b) ? { sheet: a.sheet, r1: Math.max(a.r1, b.r1), c1: Math.max(a.c1, b.c1), r2: Math.min(a.r2, b.r2), c2: Math.min(a.c2, b.c2) } : E.empty;
      }
      return each([a, b], ctx, (x, y) => two(node.op, x!, y!));
    }
    case "call": {
      const fn = FUNCTIONS[node.name];
      try {
        if (fn) return fn(node.args, ctx);
        const own = ctx.vars?.get(node.name) ?? (ctx.name(node.name) ? evaluate(ctx.name(node.name)!, { ...ctx, vars: null }) : undefined);
        if (isLambda(own)) return callLambda(own, node.args.map((arg) => evaluate(arg, ctx)), ctx);
        const other = ctx.library(node.name);
        if (!other) return E.name;
        return fromLibrary(other(...node.args.map((arg) => forLibrary(evaluate(arg, ctx), ctx))), ctx.date1904);
      } catch (cause) {
        if (cause instanceof CellError) return cause;
        throw cause;
      }
    }
  }
}

function forLibrary(value: Val, ctx: Context): unknown {
  const plain = (one: Scalar) => {
    if (one instanceof CellError) throw one;
    return one;
  };
  if (isLambda(value)) throw E.value;
  if (isOneCell(value)) return plain(isGrid(value) ? value[0]![0]! : oneOf(value, ctx));
  return gridOf(value, ctx).map((row) => row.map(plain));
}
function fromLibrary(value: unknown, date1904: boolean): Val {
  if (Array.isArray(value)) return value.map((row: unknown) => (Array.isArray(row) ? row.map((one) => oneScalar(one, date1904)) : [oneScalar(row, date1904)]));
  return oneScalar(value, date1904);
}
function oneScalar(value: unknown, date1904: boolean): Scalar {
  if (typeof value === "number") return Number.isFinite(value) ? value : E.num;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (value instanceof Date) return Math.round((Date.UTC(value.getFullYear(), value.getMonth(), value.getDate(), value.getHours(), value.getMinutes(), value.getSeconds()) / 86_400_000 + 25_569 - (date1904 ? 1462 : 0)) * 86_400) / 86_400;
  if (value instanceof Error) return CellError.of(/^#[A-Z/0!?]+$/.test(value.message) ? value.message : "#VALUE!");
  return value === null || value === undefined ? null : E.value;
}

/** What a formula looks at, as far as that can be known before it is worked out. */
export function refsIn(node: Node, on: { ref(sheet: string | undefined, range: Range): void; name(name: string): void; table(name: string): void; call(name: string): void }): void {
  switch (node.k) {
    case "ref":
      return on.ref(node.sheet, node.range);
    case "name":
      return on.name(node.name);
    case "table":
      return on.table(node.table);
    case "call":
      on.call(node.name);
      return node.args.forEach((arg) => refsIn(arg, on));
    case "apply":
      refsIn(node.to, on);
      return node.args.forEach((arg) => refsIn(arg, on));
    case "two":
      // A1:INDEX(…) reaches all between.
      if (node.op === ":") on.call("OFFSET");
      refsIn(node.a, on);
      return refsIn(node.b, on);
    case "one":
      if (node.op === "#") on.call("OFFSET");
      return refsIn(node.a, on);
  }
}
