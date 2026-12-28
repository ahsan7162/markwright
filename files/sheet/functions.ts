// The functions people use. The rare ones come from @formulajs/formulajs, which is only loaded when a sheet has one.
import { dateOf, formatNumber, formatText, readTyped, serialOf, fixed } from "./format";
import { bool, callLambda, compare, E, each, evaluate, FUNCTIONS, gridOf, isGrid, isLambda, isRef, num, oneOf, readDatesWith, str, type Context, type Fn, type Grid, type Node, type Ref, type Val } from "./formula";
import { CellError, type Scalar } from "./model";
import { colName, parseRange, quoteSheet, tokenize } from "./refs";

const DATE_LIKE = /\d[-/ :]|[A-Za-z]{3,}[ -]\d/;
readDatesWith((text) => {
  if (!DATE_LIKE.test(text)) return null;
  const typed = readTyped(text, "General");
  return typeof typed.value === "number" && typed.format ? typed.value : null;
});

type S = Scalar | undefined;
const values = (args: readonly Node[], ctx: Context) => args.map((arg) => (arg.k === "none" ? null : evaluate(arg, ctx)));
const checked = (value: S): Scalar => {
  if (value instanceof CellError) throw value;
  return value ?? null;
};
const finite = (value: number): Scalar => (Number.isFinite(value) ? value : E.num);

/** For each value: LEFT, ROUND and so on. A list in, a list out. */
const plain = (work: (...args: S[]) => Scalar, least = 1, most = 9) =>
  ((args, ctx) => (args.length < least || args.length > most ? E.value : each(values(args, ctx), ctx, work))) satisfies Fn as Fn;
/** With numbers only. */
const math = (work: (...args: number[]) => number, least = 1, most = least) => plain((...args) => finite(work(...args.map(num))), least, most);
/** With each argument worked out. */
const whole = (work: (args: Val[], ctx: Context) => Val, least = 1, most = 255) => ((args, ctx) => (args.length < least || args.length > most ? E.value : work(values(args, ctx), ctx))) satisfies Fn as Fn;

/** The numbers of all arguments. In an area, text isn't one. */
function numbers(args: readonly Val[], ctx: Context): number[] {
  const all: number[] = [];
  for (const arg of args) {
    if (isRef(arg)) ctx.each(arg, (value) => {
      if (typeof value === "number") all.push(value);
      else if (value instanceof CellError) throw value;
    });
    else if (isGrid(arg)) for (const row of arg) for (const value of row) {
      if (typeof value === "number") all.push(value);
      else if (value instanceof CellError) throw value;
    }
    else if (isLambda(arg)) throw E.value;
    else if (arg !== undefined) all.push(num(arg));
  }
  return all;
}
const stat = (work: (all: number[]) => number | CellError, least = 1): Fn => whole((args, ctx) => {
  const result = work(numbers(args, ctx));
  return typeof result === "number" ? finite(result) : result;
}, least);
/** Less of the little errors that add up over many numbers. */
const sum = (all: readonly number[]) => {
  let [total, lost] = [0, 0];
  for (const value of all) {
    const next = total + value;
    lost += Math.abs(total) >= Math.abs(value) ? total - next + value : value - next + total;
    total = next;
  }
  return Number.isFinite(total) ? total + lost : total;
};
const mean = (all: readonly number[]) => sum(all) / all.length;
const spread = (all: readonly number[], less: number) => {
  if (all.length - less <= 0) return E.zero;
  const middle = mean(all);
  return sum(all.map((value) => (value - middle) ** 2)) / (all.length - less);
};
const root = (value: number | CellError) => (typeof value === "number" ? Math.sqrt(value) : value);
const sorted = (all: number[]) => all.sort((a, b) => a - b);
const quantile = (all: number[], share: number): number | CellError => {
  if (!all.length || share < 0 || share > 1) return E.num;
  sorted(all);
  const at = (all.length - 1) * share;
  const low = Math.floor(at);
  return all[low]! + (at - low) * ((all[low + 1] ?? all[low]!) - all[low]!);
};
const median = (all: number[]) => quantile(all, 0.5);

function wild(pattern: string, full = true): RegExp {
  const text = pattern.replace(/~([*?~])|([*?])|([\\^$.|+()[\]{}])/g, (_, literal: string, any: string, sign: string) => (literal ? `\\${literal}` : any ? (any === "*" ? "[^]*" : "[^]") : `\\${sign}`));
  return new RegExp(full ? `^${text}$` : text, "i");
}
/** `">5"`, `"a*"`, `"<>"`, or a value. */
export function criterion(wanted: Scalar): (value: Scalar) => boolean {
  if (wanted instanceof CellError) return (value) => value === wanted;
  if (typeof wanted !== "string") return wanted === null ? (value) => value === 0 : (value) => value === wanted || (typeof value === "string" && typeof wanted === "number" && value.trim() !== "" && Number(value) === wanted);
  const [, op = "", rest = ""] = /^(<=|>=|<>|<|>|=)?([^]*)$/.exec(wanted)!;
  let target: Scalar = rest;
  if (rest !== "") {
    try {
      target = /^(true|false)$/i.test(rest) ? rest.toLowerCase() === "true" : num(rest);
    } catch {
      // It is a text.
    }
  }
  if (op === "" || op === "=" || op === "<>") {
    const same = rest === "" ? (value: Scalar) => (op === "" ? value === null || value === "" : value === null) : typeof target === "string" ? ((rule) => (value: Scalar) => typeof value === "string" && rule.test(value))(wild(rest)) : (value: Scalar) => value === target || (typeof value === "string" && typeof target === "number" && value.trim() !== "" && Number(value) === target);
    return op === "<>" ? (value) => !same(value) : same;
  }
  return (value) => {
    if (value === null || value instanceof CellError || typeof value !== typeof target) return false;
    const by = compare(value, target);
    return op === "<" ? by < 0 : op === ">" ? by > 0 : op === "<=" ? by <= 0 : by >= 0;
  };
}
const area = (value: Val): Ref | Grid => {
  if (value instanceof CellError) throw value;
  if (isRef(value) || isGrid(value)) return value;
  throw E.value;
};
/** The places where all criteria hold, by row and column from the start of the areas. */
function* matching(pairs: readonly Val[], ctx: Context): Generator<[number, number]> {
  const tests: { grid: Grid; test: (value: Scalar) => boolean }[] = [];
  for (let i = 0; i < pairs.length; i += 2) tests.push({ grid: gridOf(area(pairs[i]), ctx), test: criterion(oneOf(pairs[i + 1], ctx)) });
  const rows = Math.max(...tests.map(({ grid }) => grid.length));
  const cols = Math.max(...tests.map(({ grid }) => grid[0]!.length));
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) if (tests.every(({ grid, test }) => test(grid[r]?.[c] ?? null))) yield [r, c];
}
/** The numbers of `from` at the places that fit. */
function chosen(from: Val, pairs: readonly Val[], ctx: Context): number[] {
  const source = area(from);
  const at = isRef(source) ? (r: number, c: number) => ctx.cell(source.sheet, source.r1 + r, source.c1 + c) : (r: number, c: number) => source[r]?.[c] ?? null;
  const all: number[] = [];
  for (const [r, c] of matching(pairs, ctx)) {
    const value = at(r, c);
    if (typeof value === "number") all.push(value);
    else if (value instanceof CellError) throw value;
  }
  return all;
}
const paired = (work: (all: number[]) => Scalar) => whole((args, ctx) => (args.length % 2 ? work(chosen(args[0], args.slice(1), ctx)) : E.value), 3);
const single = (work: (all: number[]) => Scalar) => whole((args, ctx) => work(chosen(args[2] ?? args[0], args.slice(0, 2), ctx)), 2, 3);

const list = (value: Val, ctx: Context): Scalar[] => gridOf(value, ctx).flat();
const column = (all: readonly Scalar[]): Grid => all.map((value) => [value]);
const turned = (grid: Grid): Grid => (grid[0] ?? []).map((_, c) => grid.map((row) => row[c]!));
const filled = (grid: Grid): Val => (grid.length && grid[0]!.length ? grid : E.calc);
const isTrue = (value: Val, ctx: Context, or = false) => (value === undefined ? or : bool(oneOf(value, ctx)));
const count = (value: Val, ctx: Context, or: number) => (value === undefined || value === null ? or : Math.trunc(num(oneOf(value, ctx))));

/** A place in a list. `how`: 0 the same, -1 or the next smaller, 1 or the next larger, 2 with * and ?. */
function find(wanted: Scalar, all: readonly Scalar[], how: number, last = false): number {
  checked(wanted);
  const rule = how === 2 && typeof wanted === "string" && /[*?~]/.test(wanted) ? wild(wanted) : null;
  let near = -1;
  for (let k = 0; k < all.length; k += 1) {
    const i = last ? all.length - 1 - k : k;
    const value = all[i]!;
    if (value === null || value instanceof CellError || typeof value !== typeof wanted) continue;
    if (rule ? rule.test(value as string) : value === wanted || compare(value, wanted) === 0) return i;
    if (how === -1 && compare(value, wanted) < 0 && (near < 0 || compare(value, all[near]!) > 0)) near = i;
    if (how === 1 && compare(value, wanted) > 0 && (near < 0 || compare(value, all[near]!) < 0)) near = i;
  }
  return near;
}
/** In a list that goes up: the last one that isn't more. */
function findSorted(wanted: Scalar, all: readonly Scalar[], down = false): number {
  checked(wanted);
  let [low, high, found] = [0, all.length - 1, -1];
  while (low <= high) {
    let middle = (low + high) >> 1;
    const start = middle;
    while (middle <= high && (all[middle] === null || typeof all[middle] !== typeof wanted)) middle += 1;
    if (middle > high) {
      high = start - 1;
      continue;
    }
    const by = compare(all[middle]!, wanted);
    if (down ? by >= 0 : by <= 0) [found, low] = [middle, middle + 1];
    else high = start - 1;
  }
  return found;
}
const lookup = (byColumn: boolean): Fn => whole(([wanted, table, index, near], ctx) => {
  const source = area(table);
  const at = count(index, ctx, 0) - 1;
  if (at < 0) return E.value;
  const ref = isRef(source) ? source : null;
  const grid = ref ? null : byColumn ? (source as Grid) : turned(source as Grid);
  const wide = ref ? (byColumn ? ref.c2 - ref.c1 : ref.r2 - ref.r1) : grid![0]!.length - 1;
  if (at > wide) return E.ref;
  // Only the first column is read, however wide the table is.
  const keys = ref ? list(byColumn ? { ...ref, c2: ref.c1 } : { ...ref, r2: ref.r1 }, ctx) : grid!.map((row) => row[0]!);
  const isNear = near === undefined || isTrue(near, ctx);
  return each([wanted], ctx, (one) => {
    const row = isNear ? findSorted(one ?? null, keys) : find(one ?? null, keys, 2);
    if (row < 0) return E.na;
    return ref ? (byColumn ? ctx.cell(ref.sheet, ref.r1 + row, ref.c1 + at) : ctx.cell(ref.sheet, ref.r1 + at, ref.c1 + row)) : grid![row]![at]!;
  });
}, 3, 4);

const parts = (value: S, ctx1904 = false) => {
  const at = dateOf(num(value), ctx1904);
  if (!at) throw E.num;
  return at;
};
const dated = (work: (args: S[], date1904: boolean) => Scalar, least = 1, most = 9): Fn => (args, ctx) => (args.length < least || args.length > most ? E.value : each(values(args, ctx), ctx, (...given) => work(given, ctx.date1904)));
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const addMonths = (value: S, months: S, end: boolean, date1904: boolean): Scalar => {
  const at = parts(value, date1904);
  const total = at.year * 12 + at.month - 1 + Math.trunc(num(months));
  const [year, month] = [Math.floor(total / 12), (total % 12) + 1];
  const serial = serialOf(year, month, end ? lastDay(year, month) : Math.min(at.day, lastDay(year, month)), 0, 0, 0, date1904);
  return serial < 0 ? E.num : serial;
};
const weekdayOf = (serial: number, date1904: boolean) => parts(serial, date1904).weekday;
const isoWeek = (serial: number, date1904: boolean) => {
  const thursday = serial - ((weekdayOf(serial, date1904) + 6) % 7) + 3;
  const { year } = parts(thursday, date1904);
  return Math.floor((thursday - serialOf(year, 1, 1, 0, 0, 0, date1904)) / 7) + 1;
};
const now = (ctx: Context, time: boolean) => {
  const at = new Date();
  return serialOf(at.getFullYear(), at.getMonth() + 1, at.getDate(), time ? at.getHours() : 0, time ? at.getMinutes() : 0, time ? at.getSeconds() : 0, ctx.date1904);
};
const dayFree = (weekend: Val, ctx: Context): ((weekday: number) => boolean) => {
  const given = weekend === undefined ? 1 : oneOf(weekend, ctx);
  if (typeof given === "string") return (weekday) => given[(weekday + 6) % 7] === "1";
  const kind = num(given);
  if (kind >= 11) return (weekday) => weekday === kind - 11;
  return (weekday) => weekday === (kind + 5) % 7 || weekday === (kind + 6) % 7;
};
const workdays = (from: number, to: number, free: (weekday: number) => boolean, holidays: Set<number>, date1904: boolean) => {
  const [a, b] = [Math.min(from, to), Math.max(from, to)];
  if (b - a > 200_000) throw E.num;
  let days = 0;
  for (let day = a, weekday = weekdayOf(a, date1904); day <= b; day += 1, weekday = (weekday + 1) % 7) if (!free(weekday) && !holidays.has(day)) days += 1;
  return from <= to ? days : -days;
};
const workday = (weekendAt: number | null, holidaysAt: number): Fn => whole((args, ctx) => {
  let day = Math.trunc(num(oneOf(args[0], ctx)));
  let left = Math.trunc(num(oneOf(args[1], ctx)));
  const free = dayFree(weekendAt === null ? undefined : args[weekendAt], ctx);
  const holidays = new Set(args[holidaysAt] === undefined ? [] : numbers([args[holidaysAt]], ctx));
  const step = Math.sign(left);
  if (Math.abs(left) > 200_000) return E.num;
  while (left !== 0) {
    day += step;
    if (day < 0) return E.num;
    if (!free(weekdayOf(day, ctx.date1904)) && !holidays.has(day)) left -= step;
  }
  return day;
}, 2, 4);

/** Away from zero, for the numbers people see: 2.675 to two places is 2.68. */
const rounded = (value: number, places: number, how: "near" | "up" | "down") => {
  const by = 10 ** Math.abs(places);
  const scaled = places >= 0 ? value * by : value / by;
  if (!Number.isFinite(scaled)) return value;
  const size = Number(Math.abs(scaled).toPrecision(15));
  const now = Math.sign(value) * (how === "near" ? Math.round(size) : how === "up" ? Math.ceil(size) : Math.floor(size));
  return places >= 0 ? now / by : now * by;
};
const multiple = (value: number, step: number, how: (value: number) => number) => (step === 0 ? 0 : Number((how(Number((value / step).toPrecision(15))) * step).toPrecision(15)));

const between = (text: string, mark: string, nth: number, ignoreCase: boolean): number => {
  const [body, find] = ignoreCase ? [text.toLowerCase(), mark.toLowerCase()] : [text, mark];
  const all: number[] = [];
  for (let at = body.indexOf(find); at >= 0 && find; at = body.indexOf(find, at + find.length)) all.push(at);
  return all[nth > 0 ? nth - 1 : all.length + nth] ?? -1;
};
const take = (grid: Grid, by: number) => (by >= 0 ? grid.slice(0, by) : grid.slice(by));
const drop = (grid: Grid, by: number) => (by >= 0 ? grid.slice(by) : grid.slice(0, by));
const beside = (grids: Grid[]): Grid => {
  const rows = Math.max(...grids.map((grid) => grid.length));
  return Array.from({ length: rows }, (_, r) => grids.flatMap((grid) => grid[r] ?? grid[0]!.map(() => E.na)));
};
const flat = (value: Val, ignore: Val, byColumn: Val, ctx: Context): Scalar[] => {
  const grid = gridOf(value, ctx);
  const skip = count(ignore, ctx, 0);
  return (isTrue(byColumn, ctx) ? turned(grid) : grid).flat().filter((one) => !((skip & 1 && one === null) || (skip & 2 && one instanceof CellError)));
};
const wrap = (all: readonly Scalar[], by: number, fill: Scalar): Grid => Array.from({ length: Math.ceil(all.length / by) }, (_, r) => Array.from({ length: by }, (_, c) => (r * by + c < all.length ? all[r * by + c]! : fill)));
const safe = (a: Scalar, b: Scalar) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : a instanceof CellError ? (b instanceof CellError ? 0 : 1) : b instanceof CellError ? -1 : compare(a, b));

const NOT_HIDDEN: Record<number, (all: number[], filled: number) => Scalar> = {
  1: (all) => (all.length ? mean(all) : E.zero), 2: (all) => all.length, 3: (_, filled) => filled, 4: (all) => (all.length ? all.reduce((a, b) => Math.max(a, b)) : 0), 5: (all) => (all.length ? all.reduce((a, b) => Math.min(a, b)) : 0),
  6: (all) => all.reduce((a, b) => a * b, 1), 7: (all) => root(spread(all, 1)), 8: (all) => root(spread(all, 0)), 9: (all) => sum(all), 10: (all) => spread(all, 1), 11: (all) => spread(all, 0),
};

Object.assign(FUNCTIONS, {
  // Adding up
  SUM: stat((all) => sum(all)),
  AVERAGE: stat((all) => (all.length ? mean(all) : E.zero)),
  MIN: stat((all) => (all.length ? all.reduce((a, b) => (a < b ? a : b)) : 0)),
  MAX: stat((all) => (all.length ? all.reduce((a, b) => (a > b ? a : b)) : 0)),
  PRODUCT: stat((all) => (all.length ? all.reduce((a, b) => a * b, 1) : 0)),
  SUMSQ: stat((all) => sum(all.map((value) => value * value))),
  MEDIAN: stat(median),
  "STDEV.S": stat((all) => root(spread(all, 1))),
  "STDEV.P": stat((all) => root(spread(all, 0))),
  "VAR.S": stat((all) => spread(all, 1)),
  "VAR.P": stat((all) => spread(all, 0)),
  "MODE.SNGL": stat((all) => {
    const seen = new Map<number, number>();
    for (const value of all) seen.set(value, (seen.get(value) ?? 0) + 1);
    const most = Math.max(0, ...seen.values());
    return most < 2 ? E.na : [...seen].find(([, times]) => times === most)![0];
  }),
  COUNT: whole((args, ctx) => {
    let total = 0;
    const look = (value: Scalar) => void (typeof value === "number" && (total += 1));
    for (const arg of args) {
      if (isRef(arg)) ctx.each(arg, look);
      else if (isGrid(arg)) arg.forEach((row) => row.forEach(look));
      else if (typeof arg === "number" || typeof arg === "boolean" || (typeof arg === "string" && arg.trim() !== "" && Number.isFinite(Number(arg)))) total += 1;
    }
    return total;
  }),
  COUNTA: whole((args, ctx) => {
    let total = 0;
    const look = (value: Scalar) => void (value !== null && (total += 1));
    for (const arg of args) {
      if (isRef(arg)) ctx.each(arg, look);
      else if (isGrid(arg)) arg.forEach((row) => row.forEach(look));
      else total += 1;
    }
    return total;
  }),
  COUNTBLANK: whole(([where], ctx) => {
    const ref = area(where);
    if (isGrid(ref)) return ref.flat().filter((value) => value === null || value === "").length;
    let some = 0;
    ctx.each(ref, (value) => void (value !== null && value !== "" && (some += 1)));
    return (ref.r2 - ref.r1 + 1) * (ref.c2 - ref.c1 + 1) - some;
  }, 1, 1),
  SUMIF: single((all) => sum(all)),
  AVERAGEIF: single((all) => (all.length ? mean(all) : E.zero)),
  COUNTIF: whole((args, ctx) => {
    let total = 0;
    const [where, what] = [area(args[0]), oneOf(args[1], ctx)];
    const test = criterion(what);
    if (isGrid(where) || test(null)) for (const _ of matching([where, what], ctx)) total += 1;
    else ctx.each(where, (value) => void (test(value) && (total += 1)));
    return total;
  }, 2, 2),
  SUMIFS: paired((all) => sum(all)),
  AVERAGEIFS: paired((all) => (all.length ? mean(all) : E.zero)),
  MAXIFS: paired((all) => (all.length ? Math.max(...all) : 0)),
  MINIFS: paired((all) => (all.length ? Math.min(...all) : 0)),
  COUNTIFS: whole((args, ctx) => {
    if (args.length % 2) return E.value;
    let total = 0;
    for (const _ of matching(args, ctx)) total += 1;
    return total;
  }, 2),
  SUMPRODUCT: whole((args, ctx) => {
    const grids = args.map((arg) => gridOf(arg, ctx));
    if (grids.some((grid) => grid.length !== grids[0]!.length || grid[0]!.length !== grids[0]![0]!.length)) return E.value;
    return sum(grids[0]!.flatMap((row, r) => row.map((_, c) => grids.reduce((product, grid) => {
      const value = checked(grid[r]![c]);
      return product * (typeof value === "number" ? value : 0);
    }, 1))));
  }),
  SUBTOTAL: whole(([kind, ...rest], ctx) => {
    const code = num(oneOf(kind, ctx));
    const work = NOT_HIDDEN[code % 100];
    if (!work) return E.value;
    let filled = 0;
    const all: number[] = [];
    for (const arg of rest) {
      const ref = area(arg);
      if (isGrid(ref)) return E.value;
      ctx.each(ref, (value, row, col) => {
        if (ctx.hidden(ref.sheet, row, code > 100)) return;
        if (/^\s*SUBTOTAL\(/i.test(ctx.formula(ref.sheet, row, col) ?? "")) return; // one in another isn't counted twice
        if (value instanceof CellError) throw value;
        if (value !== null) filled += 1;
        if (typeof value === "number") all.push(value);
      });
    }
    return work(all, filled);
  }, 2),
  LARGE: whole(([from, nth], ctx) => {
    const all = sorted(numbers([from], ctx));
    return each([nth], ctx, (at) => all[all.length - Math.ceil(num(at))] ?? E.num);
  }, 2, 2),
  SMALL: whole(([from, nth], ctx) => {
    const all = sorted(numbers([from], ctx));
    return each([nth], ctx, (at) => all[Math.ceil(num(at)) - 1] ?? E.num);
  }, 2, 2),
  "RANK.EQ": whole(([value, from, up], ctx) => {
    const all = numbers([from], ctx);
    const rising = isTrue(up, ctx);
    return each([value], ctx, (one) => (all.includes(num(one)) ? all.filter((other) => (rising ? other < num(one) : other > num(one))).length + 1 : E.na));
  }, 2, 3),
  "PERCENTILE.INC": whole(([from, share], ctx) => quantile(numbers([from], ctx), num(oneOf(share, ctx))), 2, 2),
  "QUARTILE.INC": whole(([from, quarter], ctx) => quantile(numbers([from], ctx), Math.trunc(num(oneOf(quarter, ctx))) / 4), 2, 2),

  // Numbers
  ABS: math(Math.abs), INT: math((value) => Math.floor(Number(value.toPrecision(15)))), SIGN: math(Math.sign), EXP: math(Math.exp), PI: math(() => Math.PI, 0),
  SIN: math(Math.sin), COS: math(Math.cos), TAN: math(Math.tan), ASIN: math(Math.asin), ACOS: math(Math.acos), ATAN: math(Math.atan), ATAN2: math((x, y) => Math.atan2(y, x), 2), RADIANS: math((value) => (value * Math.PI) / 180), DEGREES: math((value) => (value * 180) / Math.PI),
  SQRT: math(Math.sqrt), LN: math(Math.log), LOG10: math(Math.log10), LOG: math((value, base = 10) => (base === 10 ? Math.log10(value) : base === 2 ? Math.log2(value) : Math.log(value) / Math.log(base)), 1, 2),
  POWER: plain((a, b) => (num(a) === 0 && num(b) <= 0 ? (num(b) === 0 ? E.num : E.zero) : finite(num(a) ** num(b))), 2, 2),
  ROUND: math((value, places = 0) => rounded(value, Math.trunc(places), "near"), 1, 2),
  ROUNDUP: math((value, places = 0) => rounded(value, Math.trunc(places), "up"), 1, 2),
  ROUNDDOWN: math((value, places = 0) => rounded(value, Math.trunc(places), "down"), 1, 2),
  TRUNC: math((value, places = 0) => rounded(value, Math.trunc(places), "down"), 1, 2),
  MROUND: plain((value, step) => (num(value) * num(step) < 0 ? E.num : multiple(num(value), num(step), Math.round)), 2, 2),
  CEILING: math((value, step = 1) => multiple(value, value > 0 ? Math.abs(step) : step, Math.ceil), 1, 2),
  FLOOR: plain((value, step = 1) => (num(step) === 0 ? (num(value) === 0 ? 0 : E.zero) : multiple(num(value), num(value) > 0 ? Math.abs(num(step)) : num(step), Math.floor)), 1, 2),
  "CEILING.MATH": math((value, step = 1, away = 0) => (value < 0 && away ? -multiple(-value, Math.abs(step), Math.ceil) : multiple(value, Math.abs(step), Math.ceil)), 1, 3),
  "FLOOR.MATH": math((value, step = 1, away = 0) => (value < 0 && away ? -multiple(-value, Math.abs(step), Math.floor) : multiple(value, Math.abs(step), Math.floor)), 1, 3),
  MOD: plain((a, b) => (num(b) === 0 ? E.zero : num(a) - num(b) * Math.floor(num(a) / num(b))), 2, 2),
  QUOTIENT: plain((a, b) => (num(b) === 0 ? E.zero : Math.trunc(num(a) / num(b))), 2, 2),
  EVEN: math((value) => Math.sign(value) * Math.ceil(Math.abs(value) / 2) * 2), ODD: math((value) => (value === 0 ? 1 : Math.sign(value) * (Math.ceil((Math.abs(value) + 1) / 2) * 2 - 1))),
  RAND: ((args) => (args.length ? E.value : Math.random())) as Fn,
  RANDBETWEEN: plain((from, to) => (num(from) > num(to) ? E.num : Math.ceil(num(from)) + Math.floor(Math.random() * (Math.floor(num(to)) - Math.ceil(num(from)) + 1))), 2, 2),

  // Yes and no
  IF: ((args, ctx) => {
    if (args.length < 2 || args.length > 3) return E.value;
    const test = evaluate(args[0]!, ctx);
    const single = isRef(test) ? test.r1 === test.r2 && test.c1 === test.c2 : !isGrid(test);
    if (single) return bool(oneOf(test, ctx)) ? evaluate(args[1]!, ctx) : args[2] ? evaluate(args[2], ctx) : false;
    return each([test, evaluate(args[1]!, ctx), args[2] ? evaluate(args[2], ctx) : false], ctx, (yes, a, b) => (bool(yes) ? a! : b!));
  }) as Fn,
  IFS: ((args, ctx) => {
    for (let i = 0; i + 1 < args.length; i += 2) if (bool(oneOf(evaluate(args[i]!, ctx), ctx))) return evaluate(args[i + 1]!, ctx);
    return E.na;
  }) as Fn,
  SWITCH: ((args, ctx) => {
    const value = checked(oneOf(evaluate(args[0]!, ctx), ctx));
    let i = 1;
    for (; i + 1 < args.length; i += 2) if (compare(value, oneOf(evaluate(args[i]!, ctx), ctx)) === 0) return evaluate(args[i + 1]!, ctx);
    return i < args.length ? evaluate(args[i]!, ctx) : E.na;
  }) as Fn,
  CHOOSE: ((args, ctx) => {
    const at = Math.trunc(num(oneOf(evaluate(args[0]!, ctx), ctx)));
    return at >= 1 && at < args.length ? evaluate(args[at]!, ctx) : E.value;
  }) as Fn,
  IFERROR: ((args, ctx) => {
    const value = evaluate(args[0]!, ctx);
    if (isGrid(value) || (isRef(value) && (value.r1 !== value.r2 || value.c1 !== value.c2))) return each([value, args[1] ? evaluate(args[1], ctx) : null], ctx, (one, other) => (one instanceof CellError ? other! : one!));
    return oneOf(value, ctx) instanceof CellError ? (args[1] ? evaluate(args[1], ctx) : null) : value;
  }) as Fn,
  IFNA: ((args, ctx) => {
    const value = evaluate(args[0]!, ctx);
    return oneOf(value, ctx) === E.na ? (args[1] ? evaluate(args[1], ctx) : null) : value;
  }) as Fn,
  NOT: plain((value) => !bool(value), 1, 1), TRUE: (() => true) as Fn, FALSE: (() => false) as Fn,
  ...Object.fromEntries((["AND", "OR", "XOR"] as const).map((name) => [name, whole((args, ctx) => {
    const all: boolean[] = [];
    for (const arg of args) {
      if (isRef(arg) || isGrid(arg)) list(arg, ctx).forEach((value) => value !== null && typeof value !== "string" && all.push(bool(value)));
      else all.push(bool(oneOf(arg, ctx)));
    }
    if (!all.length) return E.value;
    return name === "AND" ? all.every(Boolean) : name === "OR" ? all.some(Boolean) : all.filter(Boolean).length % 2 === 1;
  })])),
  ISBLANK: plain((value) => value === null, 1, 1), ISNUMBER: plain((value) => typeof value === "number", 1, 1), ISTEXT: plain((value) => typeof value === "string", 1, 1), ISNONTEXT: plain((value) => typeof value !== "string", 1, 1), ISLOGICAL: plain((value) => typeof value === "boolean", 1, 1),
  ISERROR: plain((value) => value instanceof CellError, 1, 1), ISERR: plain((value) => value instanceof CellError && value !== E.na, 1, 1), ISNA: plain((value) => value === E.na, 1, 1),
  ISEVEN: plain((value) => Math.trunc(Math.abs(num(value))) % 2 === 0, 1, 1), ISODD: plain((value) => Math.trunc(Math.abs(num(value))) % 2 === 1, 1, 1),
  ISREF: whole(([value]) => isRef(value), 1, 1),
  ISFORMULA: whole(([value], ctx) => isRef(value) && ctx.formula(value.sheet, value.r1, value.c1) !== undefined, 1, 1),
  FORMULATEXT: whole(([value], ctx) => {
    const formula = isRef(value) ? ctx.formula(value.sheet, value.r1, value.c1) : undefined;
    return formula === undefined ? E.na : `=${formula}`;
  }, 1, 1),
  NA: (() => E.na) as Fn, N: plain((value) => (typeof value === "number" ? value : value === true ? 1 : value instanceof CellError ? value : 0), 1, 1), T: plain((value) => (typeof value === "string" || value instanceof CellError ? value : ""), 1, 1),
  TYPE: whole(([value], ctx) => {
    if (isGrid(value)) return 64;
    const one = oneOf(value, ctx);
    return typeof one === "string" ? 2 : typeof one === "boolean" ? 4 : one instanceof CellError ? 16 : 1;
  }, 1, 1),
  "ERROR.TYPE": plain((value) => {
    const at = ["#NULL!", "#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#NUM!", "#N/A"].indexOf(String(value));
    return at < 0 ? E.na : at + 1;
  }, 1, 1),

  // Text
  LEFT: plain((text, size = 1) => (num(size) < 0 ? E.value : str(text).slice(0, num(size))), 1, 2),
  RIGHT: plain((text, size = 1) => (num(size) < 0 ? E.value : num(size) < 1 ? "" : str(text).slice(-num(size))), 1, 2),
  MID: plain((text, from, size) => (num(from) < 1 || num(size) < 0 ? E.value : str(text).substr(Math.trunc(num(from)) - 1, Math.trunc(num(size)))), 3, 3),
  LEN: plain((text) => str(text).length, 1, 1), LOWER: plain((text) => str(text).toLowerCase(), 1, 1), UPPER: plain((text) => str(text).toUpperCase(), 1, 1),
  PROPER: plain((text) => str(text).toLowerCase().replace(/\p{L}+/gu, (word) => word[0]!.toUpperCase() + word.slice(1)), 1, 1),
  TRIM: plain((text) => str(text).replace(/ +/g, " ").replace(/^ | $/g, ""), 1, 1), CLEAN: plain((text) => str(text).replace(/[\0-\x1f]/g, ""), 1, 1),
  CONCAT: whole((args, ctx) => args.flatMap((arg) => list(arg, ctx)).map(str).join("")), CONCATENATE: plain((...texts) => texts.map(str).join(""), 1, 255),
  TEXTJOIN: whole(([mark, skip, ...rest], ctx) => {
    const marks = list(mark, ctx).map(str);
    const texts = rest.flatMap((arg) => list(arg, ctx)).map(str).filter((text) => text !== "" || !isTrue(skip, ctx));
    return texts.reduce((all, text, i) => all + (i ? marks[(i - 1) % marks.length]! : "") + text, "");
  }, 3),
  TEXT: ((args, ctx) => (args.length !== 2 ? E.value : each(values(args, ctx), ctx, (value, format) => {
    checked(value);
    if (typeof value === "boolean") return str(value);
    let number: number;
    try {
      number = typeof value === "string" && value.trim() === "" ? NaN : num(value);
    } catch {
      number = NaN;
    }
    return Number.isNaN(number) ? formatText(str(value), str(format)) : formatNumber(number, str(format), ctx.date1904).text;
  }))) as Fn,
  VALUE: plain((text) => num(typeof text === "string" && text.trim() === "" ? E.value : typeof text === "boolean" ? E.value : text), 1, 1),
  NUMBERVALUE: plain((text, point = ".", group = ",") => {
    let plainText = str(text).replaceAll(str(group), "").replace(str(point), ".").replace(/\s/g, "");
    let by = 1;
    while (plainText.endsWith("%")) [plainText, by] = [plainText.slice(0, -1), by / 100];
    return Number.isFinite(Number(plainText)) ? Number(plainText) * by : E.value;
  }, 1, 3),
  FIND: plain((find, text, from = 1) => {
    const at = num(from) < 1 ? -1 : str(text).indexOf(str(find), num(from) - 1);
    return at < 0 ? E.value : at + 1;
  }, 2, 3),
  SEARCH: plain((find, text, from = 1) => {
    const start = Math.trunc(num(from)) - 1;
    const at = start < 0 ? -1 : str(text).slice(start).search(wild(str(find), false));
    return at < 0 ? E.value : at + start + 1;
  }, 2, 3),
  SUBSTITUTE: plain((text, old, now, nth) => {
    const [body, find] = [str(text), str(old)];
    if (find === "") return body;
    if (nth === undefined) return body.replaceAll(find, () => str(now));
    const at = num(nth) < 1 ? -2 : between(body, find, num(nth), false);
    return at === -2 ? E.value : at < 0 ? body : body.slice(0, at) + str(now) + body.slice(at + find.length);
  }, 3, 4),
  REPLACE: plain((text, from, size, now) => (num(from) < 1 || num(size) < 0 ? E.value : str(text).slice(0, num(from) - 1) + str(now) + str(text).slice(num(from) - 1 + num(size))), 4, 4),
  REPT: plain((text, times) => (num(times) < 0 || str(text).length * num(times) > 32_767 ? E.value : str(text).repeat(num(times))), 2, 2),
  EXACT: plain((a, b) => str(a) === str(b), 2, 2), CHAR: plain((code) => (num(code) < 1 || num(code) > 255 ? E.value : String.fromCharCode(num(code))), 1, 1), UNICHAR: plain((code) => (num(code) < 1 || num(code) > 0x10ffff ? E.value : String.fromCodePoint(num(code))), 1, 1),
  CODE: plain((text) => str(text).codePointAt(0) ?? E.value, 1, 1), UNICODE: plain((text) => str(text).codePointAt(0) ?? E.value, 1, 1),
  FIXED: plain((value, places = 2, bare = false) => {
    const text = fixed(rounded(num(value), num(places), "near"), Math.max(0, num(places)));
    return bool(bare) ? text : text.replace(/^(-?)(\d+)/, (_, sign: string, digits: string) => sign + digits.replace(/\B(?=(\d{3})+$)/g, ","));
  }, 1, 3),
  DOLLAR: plain((value, places = 2) => formatNumber(num(value), `"$"#,##0${num(places) > 0 ? `.${"0".repeat(num(places))}` : ""};("$"#,##0${num(places) > 0 ? `.${"0".repeat(num(places))}` : ""})`).text, 1, 2),
  TEXTBEFORE: plain((text, mark, nth = 1, fold = 0, _end = 0, or = E.na) => {
    const at = between(str(text), str(mark), num(nth), num(fold) === 1);
    return at < 0 ? or : str(text).slice(0, at);
  }, 2, 6),
  TEXTAFTER: plain((text, mark, nth = 1, fold = 0, _end = 0, or = E.na) => {
    const at = between(str(text), str(mark), num(nth), num(fold) === 1);
    return at < 0 ? or : str(text).slice(at + str(mark).length);
  }, 2, 6),
  TEXTSPLIT: whole(([text, byCol, byRow, skip, , pad], ctx) => {
    const cut = (body: string, marks: Val) => {
      const all = marks === undefined || marks === null ? [] : list(marks, ctx).map(str).filter(Boolean);
      const found = all.length ? body.split(new RegExp(all.map((mark) => mark.replace(/[\\^$.|?*+()[\]{}]/g, "\\$&")).join("|"))) : [body];
      return isTrue(skip, ctx) ? found.filter(Boolean) : found;
    };
    const rows = cut(str(oneOf(text, ctx)), byRow).map((row) => cut(row, byCol));
    const most = Math.max(...rows.map((row) => row.length));
    return rows.map((row) => Array.from({ length: most }, (_, i) => row[i] ?? (pad === undefined ? E.na : oneOf(pad, ctx))));
  }, 2, 6),
  SPLIT: whole(([text, marks, each1, skip], ctx) => {
    const mark = str(oneOf(marks, ctx));
    const escaped = (part: string) => part.replace(/[\\^$.|?*+()[\]{}-]/g, "\\$&");
    const found = str(oneOf(text, ctx)).split(new RegExp(isTrue(each1, ctx, true) ? `[${escaped(mark)}]` : escaped(mark)));
    return [found.filter((part) => part !== "" || !isTrue(skip, ctx, true)).map((part) => (part.trim() !== "" && Number.isFinite(Number(part)) ? Number(part) : part))];
  }, 2, 4),
  REGEXMATCH: plain((text, rule) => pattern(rule).test(str(text)), 2, 2), REGEXREPLACE: plain((text, rule, now) => str(text).replace(new RegExp(pattern(rule).source, "gu"), str(now)), 3, 3),
  REGEXEXTRACT: plain((text, rule) => {
    const match = pattern(rule).exec(str(text));
    return match ? (match[1] ?? match[0]) : E.na;
  }, 2, 2),
  HYPERLINK: plain((url, text) => (text === undefined ? str(url) : (text ?? "")), 1, 2),

  // Dates
  TODAY: ((_, ctx) => now(ctx, false)) as Fn, NOW: ((_, ctx) => now(ctx, true)) as Fn,
  DATE: dated(([year, month, day], date1904) => {
    const y = Math.trunc(num(year));
    const serial = serialOf(y < 1900 ? y + 1900 : y, Math.trunc(num(month)), Math.trunc(num(day)), 0, 0, 0, date1904);
    return serial < 0 ? E.num : serial;
  }, 3, 3),
  TIME: plain((hours, minutes, seconds) => {
    const all = num(hours) * 3600 + num(minutes) * 60 + num(seconds);
    return all < 0 ? E.num : (all % 86_400) / 86_400;
  }, 3, 3),
  ...Object.fromEntries((["year", "month", "day", "hours", "minutes", "seconds"] as const).map((part) => [part.replace(/s$/, "").toUpperCase(), dated(([value], date1904) => Math.floor(parts(part.endsWith("s") ? num(value) + 1e-9 : value, date1904)[part] + 1e-6), 1, 1)])),
  WEEKDAY: dated(([value, kind = 1], date1904) => {
    const [day, how] = [parts(value, date1904).weekday, num(kind)];
    if (how === 1) return day + 1;
    if (how === 3) return (day + 6) % 7;
    return how === 2 ? ((day + 6) % 7) + 1 : how >= 11 && how <= 17 ? ((day - (how - 10) + 7) % 7) + 1 : E.num;
  }, 1, 2),
  WEEKNUM: dated(([value, kind = 1], date1904) => {
    const how = num(kind);
    const serial = Math.trunc(num(value));
    if (how === 21) return isoWeek(serial, date1904);
    const start = how === 1 ? 0 : how === 2 ? 1 : (how - 10) % 7;
    const first = serialOf(parts(serial, date1904).year, 1, 1, 0, 0, 0, date1904);
    return Math.floor((serial - first + ((weekdayOf(first, date1904) - start + 7) % 7)) / 7) + 1;
  }, 1, 2),
  ISOWEEKNUM: dated(([value], date1904) => isoWeek(Math.trunc(num(value)), date1904), 1, 1),
  EDATE: dated(([value, months], date1904) => addMonths(value, months, false, date1904), 2, 2), EOMONTH: dated(([value, months], date1904) => addMonths(value, months, true, date1904), 2, 2),
  DAYS: plain((to, from) => Math.trunc(num(to)) - Math.trunc(num(from)), 2, 2),
  DATEVALUE: plain((text) => (typeof text === "string" ? Math.trunc(num(text)) : E.value), 1, 1), TIMEVALUE: plain((text) => (typeof text === "string" ? num(text) % 1 : E.value), 1, 1),
  DATEDIF: dated(([from, to, unit], date1904) => {
    const [a, b] = [parts(from, date1904), parts(to, date1904)];
    if (num(from) > num(to)) return E.num;
    const months = (b.year - a.year) * 12 + b.month - a.month - (b.day < a.day ? 1 : 0);
    switch (str(unit).toUpperCase()) {
      case "Y": return Math.floor(months / 12);
      case "M": return months;
      case "D": return Math.trunc(num(to)) - Math.trunc(num(from));
      case "YM": return months % 12;
      case "MD": return b.day >= a.day ? b.day - a.day : b.day + lastDay(b.year, b.month - 1) - a.day;
      case "YD": {
        const start = serialOf(b.year, a.month, a.day, 0, 0, 0, date1904);
        const end = Math.trunc(num(to));
        return end - (start <= end ? start : serialOf(b.year - 1, a.month, a.day, 0, 0, 0, date1904));
      }
    }
    return E.num;
  }, 3, 3),
  NETWORKDAYS: whole(([from, to, holidays], ctx) => workdays(Math.trunc(num(oneOf(from, ctx))), Math.trunc(num(oneOf(to, ctx))), dayFree(undefined, ctx), new Set(holidays === undefined ? [] : numbers([holidays], ctx)), ctx.date1904), 2, 3),
  "NETWORKDAYS.INTL": whole(([from, to, weekend, holidays], ctx) => workdays(Math.trunc(num(oneOf(from, ctx))), Math.trunc(num(oneOf(to, ctx))), dayFree(weekend ?? undefined, ctx), new Set(holidays === undefined ? [] : numbers([holidays], ctx)), ctx.date1904), 2, 4),
  WORKDAY: workday(null, 2), "WORKDAY.INTL": workday(2, 3),

  // Looking up
  VLOOKUP: lookup(true), HLOOKUP: lookup(false),
  LOOKUP: whole(([wanted, from, to], ctx) => {
    const grid = gridOf(area(from), ctx);
    const tall = grid.length >= grid[0]!.length;
    const keys = to === undefined && !tall ? [...grid[0]!] : to === undefined ? grid.map((row) => row[0]!) : grid.flat();
    const results = to === undefined ? (tall ? grid.map((row) => row[row.length - 1]!) : [...grid[grid.length - 1]!]) : list(to, ctx);
    return each([wanted], ctx, (one) => {
      const at = findSorted(one ?? null, keys);
      return at < 0 ? E.na : (results[at] ?? null);
    });
  }, 2, 3),
  MATCH: whole(([wanted, where, how], ctx) => {
    const keys = list(area(where), ctx);
    const kind = how === undefined ? 1 : num(oneOf(how, ctx));
    return each([wanted], ctx, (one) => {
      const at = kind === 0 ? find(one ?? null, keys, 2) : findSorted(one ?? null, keys, kind < 0);
      return at < 0 ? E.na : at + 1;
    });
  }, 2, 3),
  XMATCH: whole(([wanted, where, how, way], ctx) => {
    const keys = list(area(where), ctx);
    return each([wanted], ctx, (one) => {
      const at = find(one ?? null, keys, count(how, ctx, 0), count(way, ctx, 1) < 0);
      return at < 0 ? E.na : at + 1;
    });
  }, 2, 4),
  XLOOKUP: whole(([wanted, where, from, or, how, way], ctx) => {
    const keysAt = area(where);
    const keys = gridOf(keysAt, ctx);
    const across = keys.length === 1 && keys[0]!.length > 1;
    const flatKeys = keys.flat();
    const source = area(from);
    const look = (one: Scalar) => find(one, flatKeys, count(how, ctx, 0), count(way, ctx, 1) < 0);
    const single = !isGrid(wanted) && !(isRef(wanted) && (wanted.r1 !== wanted.r2 || wanted.c1 !== wanted.c2));
    if (single) {
      const at = look(oneOf(wanted, ctx));
      if (at < 0) return or === undefined ? E.na : or;
      if (isRef(source)) return across ? { ...source, c1: source.c1 + at, c2: source.c1 + at } : { ...source, r1: source.r1 + at, r2: source.r1 + at };
      return across ? source.map((row) => [row[at]!]) : [source[at]!];
    }
    const grid = gridOf(source, ctx);
    return each([wanted], ctx, (one) => {
      const at = look(one ?? null);
      return at < 0 ? (or === undefined ? E.na : oneOf(or, ctx)) : ((across ? grid[0]![at] : grid[at]?.[0]) ?? null);
    });
  }, 3, 6),
  INDEX: whole(([from, row, col], ctx) => {
    const source = from instanceof CellError ? from : isRef(from) || isGrid(from) ? from : [[from ?? null]] as Grid;
    if (source instanceof CellError) return source;
    const [rows, cols] = isRef(source) ? [source.r2 - source.r1 + 1, source.c2 - source.c1 + 1] : [source.length, source[0]!.length];
    let [r, c] = [count(row, ctx, 0), count(col, ctx, 0)];
    if (col === undefined && rows === 1 && cols > 1) [r, c] = [1, r];
    if (r < 0 || c < 0 || r > rows || c > cols) return E.ref;
    if (isRef(source)) return { ...source, ...(r ? { r1: source.r1 + r - 1, r2: source.r1 + r - 1 } : {}), ...(c ? { c1: source.c1 + c - 1, c2: source.c1 + c - 1 } : {}) };
    return (r ? [source[r - 1]!] : source).map((line) => (c ? [line[c - 1]!] : line));
  }, 1, 3),
  OFFSET: whole(([from, down, right, tall, wide], ctx) => {
    if (!isRef(from)) return E.value;
    const [r1, c1] = [from.r1 + count(down, ctx, 0), from.c1 + count(right, ctx, 0)];
    const [rows, cols] = [count(tall, ctx, from.r2 - from.r1 + 1), count(wide, ctx, from.c2 - from.c1 + 1)];
    return r1 < 0 || c1 < 0 || rows < 1 || cols < 1 ? E.ref : { sheet: from.sheet, r1, c1, r2: r1 + rows - 1, c2: c1 + cols - 1 };
  }, 3, 5),
  INDIRECT: whole(([text], ctx) => {
    const name = str(oneOf(text, ctx)).trim();
    const token = tokenize(name)[0];
    if (token?.kind === "ref" && token.text.length === name.length) {
      const range = parseRange(name.slice(name.lastIndexOf("!") + 1));
      const sheet = token.sheet === undefined ? ctx.sheet : ctx.sheetId(token.sheet);
      return range && sheet !== null ? { sheet, ...range } : E.ref;
    }
    const named = ctx.name(name.toUpperCase());
    return named ? evaluate(named, ctx) : E.ref;
  }, 1, 2),
  ROW: whole(([of], ctx) => (of === undefined ? ctx.row + 1 : isRef(of) ? (of.r1 === of.r2 ? of.r1 + 1 : column(Array.from({ length: Math.min(of.r2, of.r1 + 100_000) - of.r1 + 1 }, (_, i) => of.r1 + i + 1))) : E.value), 0, 1),
  COLUMN: whole(([of], ctx) => (of === undefined ? ctx.col + 1 : isRef(of) ? (of.c1 === of.c2 ? of.c1 + 1 : [Array.from({ length: of.c2 - of.c1 + 1 }, (_, i) => of.c1 + i + 1)]) : E.value), 0, 1),
  ROWS: whole(([of]) => (isRef(of) ? of.r2 - of.r1 + 1 : isGrid(of) ? of.length : of instanceof CellError ? of : 1), 1, 1), COLUMNS: whole(([of]) => (isRef(of) ? of.c2 - of.c1 + 1 : isGrid(of) ? of[0]!.length : of instanceof CellError ? of : 1), 1, 1),
  ADDRESS: plain((row, col, kind = 1, a1 = true, sheet) => {
    const [r, c, how] = [num(row), num(col), num(kind)];
    if (r < 1 || c < 1) return E.value;
    const at = bool(a1) ? `${how === 1 || how === 3 ? "$" : ""}${colName(c - 1)}${how === 1 || how === 2 ? "$" : ""}${r}` : `R${how === 1 || how === 2 ? r : `[${r}]`}C${how === 1 || how === 3 ? c : `[${c}]`}`;
    return sheet === undefined ? at : `${quoteSheet(str(sheet))}!${at}`;
  }, 2, 5),
  SHEET: whole(([of], ctx) => {
    const names = ctx.sheetNames();
    const at = isRef(of) ? names.findIndex((name) => ctx.sheetId(name) === of.sheet) : of === undefined ? names.findIndex((name) => ctx.sheetId(name) === ctx.sheet) : names.findIndex((name) => name.toLowerCase() === str(oneOf(of, ctx)).toLowerCase());
    return at < 0 ? E.na : at + 1;
  }, 0, 1),
  SHEETS: ((_, ctx) => ctx.sheetNames().length) as Fn,

  // Lists
  TRANSPOSE: whole(([of], ctx) => turned(gridOf(of, ctx)), 1, 1),
  FILTER: whole(([from, which, or], ctx) => {
    const [grid, keep] = [gridOf(from, ctx), gridOf(which, ctx)];
    const result = keep.length === 1 && grid.length !== 1 ? grid.map((row) => row.filter((_, c) => bool(keep[0]![c]))) : grid.filter((_, r) => bool(keep[r]?.[0]));
    return result.length && result[0]!.length ? result : or === undefined ? E.calc : or;
  }, 2, 3),
  SORT: whole(([from, by, way, across], ctx) => {
    const grid = isTrue(across, ctx) ? turned(gridOf(from, ctx)) : gridOf(from, ctx);
    const [keys, ways] = [by === undefined || by === null ? [1] : list(by, ctx).map(num), way === undefined || way === null ? [1] : list(way, ctx).map(num)];
    if (keys.some((key) => key < 1 || key > grid[0]!.length)) return E.value;
    const result = [...grid].sort((a, b) => keys.reduce((found, key, i) => found || safe(a[key - 1]!, b[key - 1]!) * (ways[i] ?? ways[0] ?? 1), 0));
    return isTrue(across, ctx) ? turned(result) : result;
  }, 1, 4),
  SORTBY: whole(([from, ...rest], ctx) => {
    const grid = gridOf(from, ctx);
    const keys: { all: Scalar[]; way: number }[] = [];
    for (let i = 0; i < rest.length; i += 2) keys.push({ all: list(rest[i], ctx), way: count(rest[i + 1], ctx, 1) });
    const across = grid.length === 1;
    const lines = across ? turned(grid) : grid;
    if (keys.some(({ all }) => all.length !== lines.length)) return E.value;
    const result = lines.map((_, i) => i).sort((a, b) => keys.reduce((found, { all, way }) => found || safe(all[a]!, all[b]!) * way, 0)).map((i) => lines[i]!);
    return across ? turned(result) : result;
  }, 2),
  UNIQUE: whole(([from, across, once], ctx) => {
    const lines = isTrue(across, ctx) ? turned(gridOf(from, ctx)) : gridOf(from, ctx);
    const seen = new Map<string, number>();
    const keys = lines.map((row) => row.map((value) => `${typeof value}${typeof value === "string" ? value.toLowerCase() : String(value)}`).join("\0"));
    const first = new Map<string, number>();
    keys.forEach((key, i) => {
      seen.set(key, (seen.get(key) ?? 0) + 1);
      if (!first.has(key)) first.set(key, i);
    });
    const result = lines.filter((_, i) => (isTrue(once, ctx) ? seen.get(keys[i]!) === 1 : first.get(keys[i]!) === i));
    return filled(isTrue(across, ctx) ? turned(result) : result);
  }, 1, 3),
  SEQUENCE: whole(([rows, cols, from, step], ctx) => {
    const [r, c, start, by] = [count(rows, ctx, 1), count(cols, ctx, 1), from == null ? 1 : num(oneOf(from, ctx)), step == null ? 1 : num(oneOf(step, ctx))];
    return r < 1 || c < 1 || r * c > 1_000_000 ? E.value : Array.from({ length: r }, (_, i) => Array.from({ length: c }, (_, j) => start + (i * c + j) * by));
  }, 1, 4),
  RANDARRAY: whole(([rows, cols, from, to, whole1], ctx) => {
    const [r, c, low, high] = [count(rows, ctx, 1), count(cols, ctx, 1), from == null ? 0 : num(oneOf(from, ctx)), to == null ? 1 : num(oneOf(to, ctx))];
    return r < 1 || c < 1 || r * c > 1_000_000 ? E.value : Array.from({ length: r }, () => Array.from({ length: c }, () => (isTrue(whole1, ctx) ? low + Math.floor(Math.random() * (high - low + 1)) : low + Math.random() * (high - low))));
  }, 0, 5),
  VSTACK: whole((args, ctx) => {
    const grids = args.map((arg) => gridOf(arg, ctx));
    const most = Math.max(...grids.map((grid) => grid[0]!.length));
    return grids.flatMap((grid) => grid.map((row) => [...row, ...new Array<Scalar>(most - row.length).fill(E.na)]));
  }),
  HSTACK: whole((args, ctx) => beside(args.map((arg) => gridOf(arg, ctx)))),
  TAKE: whole(([from, rows, cols], ctx) => {
    const grid = gridOf(from, ctx);
    const some = rows == null ? grid : take(grid, count(rows, ctx, 0));
    return filled(cols == null ? some : some.map((row) => take([row] as unknown as Grid, 1)[0]!.slice(...((n) => (n >= 0 ? [0, n] : [n]))(count(cols, ctx, 0)))));
  }, 2, 3),
  DROP: whole(([from, rows, cols], ctx) => filled(drop(gridOf(from, ctx), count(rows, ctx, 0)).map((row) => row.slice(...((n) => (n >= 0 ? [n] : [0, n]))(count(cols, ctx, 0))))), 2, 3),
  CHOOSECOLS: whole(([from, ...at], ctx) => gridOf(from, ctx).map((row) => at.flatMap((one) => list(one, ctx)).map((one) => row[num(one) > 0 ? num(one) - 1 : row.length + num(one)] ?? E.value)), 2),
  CHOOSEROWS: whole(([from, ...at], ctx) => {
    const grid = gridOf(from, ctx);
    return at.flatMap((one) => list(one, ctx)).map((one) => grid[num(one) > 0 ? num(one) - 1 : grid.length + num(one)] ?? [E.value]);
  }, 2),
  TOCOL: whole(([from, skip, byColumn], ctx) => filled(column(flat(from, skip, byColumn, ctx))), 1, 3), TOROW: whole(([from, skip, byColumn], ctx) => filled([flat(from, skip, byColumn, ctx)]), 1, 3),
  WRAPROWS: whole(([from, by, pad], ctx) => (count(by, ctx, 1) < 1 ? E.num : wrap(list(from, ctx), count(by, ctx, 1), pad === undefined ? E.na : oneOf(pad, ctx))), 2, 3),
  WRAPCOLS: whole(([from, by, pad], ctx) => (count(by, ctx, 1) < 1 ? E.num : turned(wrap(list(from, ctx), count(by, ctx, 1), pad === undefined ? E.na : oneOf(pad, ctx)))), 2, 3),

  // Formulas in a formula
  LET: ((args, ctx) => {
    if (args.length < 3 || args.length % 2 === 0) return E.value;
    const vars = new Map(ctx.vars ?? []);
    const inner = { ...ctx, vars };
    for (let i = 0; i + 1 < args.length; i += 2) {
      const name = args[i]!;
      if (name.k !== "name") return E.name;
      vars.set(name.name, evaluate(args[i + 1]!, inner));
    }
    return evaluate(args[args.length - 1]!, inner);
  }) as Fn,
  LAMBDA: ((args, ctx) => {
    const params = args.slice(0, -1);
    return params.every((param): param is Extract<Node, { k: "name" }> => param.k === "name") && args.length ? { params: params.map((param) => param.name), body: args[args.length - 1]!, vars: ctx.vars } : E.value;
  }) as Fn,
  MAP: whole((args, ctx) => {
    const fn = args[args.length - 1];
    const grids = args.slice(0, -1).map((arg) => gridOf(arg, ctx));
    return grids[0]!.map((row, r) => row.map((_, c) => oneOf(callLambda(fn, grids.map((grid) => grid[r]?.[c] ?? E.na), ctx), ctx)));
  }, 2),
  BYROW: whole(([from, fn], ctx) => gridOf(from, ctx).map((row) => [oneOf(callLambda(fn, [[row]], ctx), ctx)]), 2, 2),
  BYCOL: whole(([from, fn], ctx) => [turned(gridOf(from, ctx)).map((col) => oneOf(callLambda(fn, [column(col)], ctx), ctx))], 2, 2),
  REDUCE: whole(([start, from, fn], ctx) => list(from, ctx).reduce<Val>((all, value) => callLambda(fn, [all, value], ctx), start), 3, 3),
  SCAN: whole(([start, from, fn], ctx) => {
    let all = start;
    return gridOf(from, ctx).map((row) => row.map((value) => oneOf((all = callLambda(fn, [all, value], ctx)), ctx)));
  }, 3, 3),
  MAKEARRAY: whole(([rows, cols, fn], ctx) => {
    const [r, c] = [count(rows, ctx, 1), count(cols, ctx, 1)];
    return r < 1 || c < 1 || r * c > 1_000_000 ? E.value : Array.from({ length: r }, (_, i) => Array.from({ length: c }, (_, j) => oneOf(callLambda(fn, [i + 1, j + 1], ctx), ctx)));
  }, 3, 3),
} satisfies Record<string, Fn>);

const SAME: Record<string, string> = { STDEV: "STDEV.S", STDEVP: "STDEV.P", VAR: "VAR.S", VARP: "VAR.P", MODE: "MODE.SNGL", RANK: "RANK.EQ", PERCENTILE: "PERCENTILE.INC", QUARTILE: "QUARTILE.INC", "ISO.CEILING": "CEILING.MATH", "CEILING.PRECISE": "CEILING.MATH", "FLOOR.PRECISE": "FLOOR.MATH" };
for (const [name, other] of Object.entries(SAME)) FUNCTIONS[name] = FUNCTIONS[other]!;

function pattern(rule: S): RegExp {
  try {
    return new RegExp(str(rule), "u");
  } catch {
    throw E.value;
  }
}

/** They give something else each time, or look at places that can't be known before. */
export const VOLATILE = new Set(["TODAY", "NOW", "RAND", "RANDBETWEEN", "RANDARRAY", "OFFSET", "INDIRECT", "SHEET", "SHEETS"]);
