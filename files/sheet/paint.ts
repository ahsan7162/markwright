// What a cell looks like on the screen: its style, what its value does to that, and the rules that colour cells.
import type { CSSProperties } from "react";
import type { Calc } from "./calc";
import { formatNumber, formatText } from "./format";
import { compare } from "./formula";
import { CellError, eachCell, type Book, type Cell, type CondRule, type Scalar, type Sheet, type Table } from "./model";
import { has, moveFormula } from "./refs";
import { PLAIN, type Look, type LookChange, type Side, type SideName, type Styles } from "./styles";

const FONTS: Record<string, string> = { calibri: "Calibri, Carlito, var(--font-sans, system-ui), sans-serif", cambria: "Cambria, Caladea, Georgia, serif" };
const familyOf = (font: string) => FONTS[font.toLowerCase()] ?? `"${font.replace(/["\\<>]/g, "")}", var(--font-sans, system-ui), sans-serif`;

export const lightness = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** Text without a colour of its own is black or white, whichever can be read on the cell. */
const inkOn = (fill: string) => (lightness(fill) > 0.45 ? "#1f1f1f" : "#ffffff");
export const isDark = () => typeof document !== "undefined" && (document.documentElement.classList.contains("dark") || document.documentElement.dataset.theme === "dark" || getComputedStyle(document.documentElement).colorScheme === "dark");
/** Dark text of a file made for white paper, on a dark one. */
const readable = (color: string, dark: boolean) => (dark && lightness(color) < 0.35 ? `color-mix(in srgb, ${color} 45%, #ffffff)` : color);

const LINES: Record<string, string> = { thin: "1px solid", medium: "2px solid", thick: "3px solid", dashed: "1px dashed", dotted: "1px dotted", double: "3px double", hair: "1px dotted", mediumDashed: "2px dashed", dashDot: "1px dashed", mediumDashDot: "2px dashed", dashDotDot: "1px dotted", mediumDashDotDot: "2px dotted", slantDashDot: "2px dashed" };
export const lineOf = (side: Side) => `${LINES[side.style] ?? "1px solid"} ${!side.color || side.color === "#000000" ? "var(--foreground)" : side.color}`;

export interface Bar {
  color: string;
  /** Parts of the width of the cell. */
  from: number;
  to: number;
}
export interface Painted {
  look: Look;
  text: string;
  /** From the format of the number, such as red below zero. */
  ink: string | null;
  bar: Bar | null;
  icon: string | null;
  hideText: boolean;
}

interface Stats {
  numbers: number[];
  counts: Map<string, number> | null;
}
/** The rules of a sheet that colour cells, as far as they were needed. A new one for each state of the book. */
export class Rules {
  private readonly stats = new Map<CondRule, Stats>();
  private readonly points = new Map<CondRule, number[]>();
  readonly on: boolean;
  private readonly sorted: CondRule[];
  constructor(private readonly book: Book, private readonly sheet: Sheet, private readonly styles: Styles | null, private readonly calc: Calc) {
    this.on = sheet.conditions.length > 0;
    this.sorted = [...sheet.conditions].sort((a, b) => a.priority - b.priority);
  }
  private statsOf(rule: CondRule): Stats {
    let stats = this.stats.get(rule);
    if (!stats) {
      const numbers: number[] = [];
      const counts = /duplicate|unique/i.test(rule.type) ? new Map<string, number>() : null;
      for (const range of rule.ranges) eachCell(this.sheet, range, ({ v }) => {
        if (typeof v === "number") numbers.push(v);
        if (counts && v !== null) counts.set(String(v).toLowerCase(), (counts.get(String(v).toLowerCase()) ?? 0) + 1);
      });
      numbers.sort((a, b) => a - b);
      this.stats.set(rule, (stats = { numbers, counts }));
    }
    return stats;
  }
  private value(formula: string, rule: CondRule, row: number, col: number): Scalar {
    const from = rule.ranges.reduce((first, range) => ({ r1: Math.min(first.r1, range.r1), c1: Math.min(first.c1, range.c1), r2: 0, c2: 0 }), rule.ranges[0]!);
    return this.calc.value(this.book, this.sheet.id, row, col, moveFormula(formula, row - from.r1, col - from.c1));
  }
  private pointsOf(rule: CondRule): number[] {
    let points = this.points.get(rule);
    if (!points) {
      const { numbers } = this.statsOf(rule);
      const [low, high] = [numbers[0] ?? 0, numbers[numbers.length - 1] ?? 0];
      points = (rule.points ?? []).map(({ type, value }) => {
        const number = value === null ? 0 : Number.isFinite(Number(value)) ? Number(value) : Number(this.calc.value(this.book, this.sheet.id, 0, 0, value)) || 0;
        if (type === "min" || type === "autoMin") return type === "autoMin" ? Math.min(0, low) : low;
        if (type === "max" || type === "autoMax") return high;
        if (type === "percent") return low + ((high - low) * number) / 100;
        if (type === "percentile") return numbers[Math.round(((numbers.length - 1) * number) / 100)] ?? 0;
        return number;
      });
      this.points.set(rule, points);
    }
    return points;
  }
  private holds(rule: CondRule, value: Scalar, row: number, col: number): boolean {
    const text = () => (value === null ? "" : String(value)).toLowerCase();
    const wanted = (rule.text ?? "").toLowerCase();
    switch (rule.type) {
      case "cellIs": {
        if (value instanceof CellError) return false;
        const [a, b] = rule.formulas.map((formula) => this.value(formula, rule, row, col));
        if (a === undefined || a instanceof CellError || b instanceof CellError) return false;
        if (value === null && a !== null && rule.operator !== "equal" && rule.operator !== "notEqual" && rule.operator !== "lessThan") return false;
        const by = compare(value, a);
        switch (rule.operator) {
          case "equal": return by === 0;
          case "notEqual": return by !== 0;
          case "greaterThan": return by > 0;
          case "greaterThanOrEqual": return by >= 0;
          case "lessThan": return by < 0;
          case "lessThanOrEqual": return by <= 0;
          case "between": return by >= 0 && compare(value, b ?? null) <= 0;
          case "notBetween": return by < 0 || compare(value, b ?? null) > 0;
        }
        return false;
      }
      case "containsText": return wanted ? text().includes(wanted) : this.isTrue(rule, row, col);
      case "notContainsText": return !text().includes(wanted);
      case "beginsWith": return text().startsWith(wanted);
      case "endsWith": return text().endsWith(wanted);
      case "containsBlanks": return text().trim() === "";
      case "notContainsBlanks": return text().trim() !== "";
      case "containsErrors": return value instanceof CellError;
      case "notContainsErrors": return !(value instanceof CellError);
      case "duplicateValues": return value !== null && (this.statsOf(rule).counts!.get(text()) ?? 0) > 1;
      case "uniqueValues": return value !== null && this.statsOf(rule).counts!.get(text()) === 1;
      case "top10": {
        if (typeof value !== "number") return false;
        const { numbers } = this.statsOf(rule);
        const count = Math.max(1, rule.percent ? Math.floor((numbers.length * (rule.rank ?? 10)) / 100) : Math.min(rule.rank ?? 10, numbers.length));
        return rule.bottom ? value <= numbers[count - 1]! : value >= numbers[numbers.length - count]!;
      }
      case "aboveAverage": {
        if (typeof value !== "number") return false;
        const { numbers } = this.statsOf(rule);
        const mean = numbers.reduce((sum, one) => sum + one, 0) / numbers.length;
        return rule.below ? value < mean || (rule.equal === true && value === mean) : value > mean || (rule.equal === true && value === mean);
      }
      default: return rule.formulas.length > 0 && this.isTrue(rule, row, col);
    }
  }
  private isTrue(rule: CondRule, row: number, col: number) {
    const value = this.value(rule.formulas[0] ?? "", rule, row, col);
    return value === true || (typeof value === "number" && value !== 0);
  }

  /** Changes what is painted. */
  apply(painted: Painted, value: Scalar, row: number, col: number): Painted {
    let result = painted;
    const done = new Set<string>();
    for (const rule of this.sorted) {
      if (!rule.ranges.some((range) => has(range, row, col))) continue;
      if (rule.type === "colorScale" || rule.type === "dataBar" || rule.type === "iconSet") {
        if (typeof value !== "number" || done.has(rule.type)) continue;
        done.add(rule.type);
        const points = this.pointsOf(rule);
        if (rule.type === "colorScale") {
          const fill = scaled(value, points, rule.colors ?? []);
          if (fill && !done.has("fill")) result = { ...result, look: { ...result.look, fill } };
        } else if (rule.type === "dataBar") {
          const [low, high] = [points[0] ?? 0, points[1] ?? 1];
          const share = high > low ? Math.min(1, Math.max(0, (value - low) / (high - low))) : 1;
          const zero = low < 0 && high > 0 ? -low / (high - low) : 0;
          result = { ...result, bar: { color: value < 0 ? "#e5484d" : (rule.colors?.[0] ?? "#638ec6"), from: Math.min(zero, share), to: Math.max(zero, share, 0.01) }, hideText: rule.hideValue === true };
        } else {
          let step = 0;
          points.forEach((point, i) => value >= point && (step = i));
          result = { ...result, icon: iconAt(rule.icons ?? "", rule.reverse ? points.length - 1 - step : step, points.length), hideText: rule.hideValue === true };
        }
        continue;
      }
      if (!this.holds(rule, value, row, col)) continue;
      if (rule.dxf !== undefined && this.styles) {
        const change: LookChange = { ...this.styles.diff(rule.dxf) };
        for (const key of Object.keys(change) as (keyof LookChange)[]) if (done.has(key)) delete change[key];
          else done.add(key);
        result = { ...result, look: { ...result.look, ...change, borders: { ...result.look.borders, ...change.borders } } };
        if (change.format && typeof value === "number") result.text = formatNumber(value, change.format, this.book.date1904).text;
      }
      if (rule.stop) break;
    }
    return result;
  }
}
function scaled(value: number, points: readonly number[], colors: readonly string[]): string | null {
  if (colors.length < 2 || points.length < 2) return null;
  const last = Math.min(points.length, colors.length) - 1;
  let at = 0;
  while (at < last - 1 && value > points[at + 1]!) at += 1;
  const [low, high] = [points[at]!, points[at + 1]!];
  const share = high > low ? Math.min(1, Math.max(0, (value - low) / (high - low))) : value >= high ? 1 : 0;
  const mix = (i: number) => Math.round(parseInt(colors[at]!.slice(i, i + 2), 16) * (1 - share) + parseInt(colors[at + 1]!.slice(i, i + 2), 16) * share).toString(16).padStart(2, "0");
  return `#${mix(1)}${mix(3)}${mix(5)}`;
}
function iconAt(name: string, step: number, count: number): string {
  if (/Arrow/i.test(name)) return (count === 3 ? ["🔻", "➖", "🔺"] : count === 4 ? ["↓", "↘", "↗", "↑"] : ["↓", "↘", "→", "↗", "↑"])[step] ?? "";
  if (/Sign|Symbol/i.test(name)) return ["❌", "⚠️", "✅"][step] ?? "";
  if (/Flag/i.test(name)) return ["🚩", "🏳️", "🏁"][step] ?? "";
  if (/Rating|Star/i.test(name)) return "★".repeat(step + 1) + "☆".repeat(count - step - 1);
  return (count === 3 ? ["🔴", "🟡", "🟢"] : count === 4 ? ["⚫", "🔴", "🟡", "🟢"] : ["○", "◔", "◑", "◕", "●"])[step] ?? "";
}

/** Tables have a look of their own, from the colours of the file. */
export function tableLook(tables: readonly Table[], styles: Styles | null, row: number, col: number): LookChange | null {
  const table = tables.find((one) => has(one.range, row, col));
  if (!table?.style || !styles) return null;
  const [, kind = "Medium", number = "2"] = /TableStyle(Light|Medium|Dark)(\d+)/.exec(table.style) ?? [];
  const at = (Number(number) - 1) % 7;
  const accent = at === 0 ? "#595959" : (styles.theme[3 + at] ?? "#4472c4");
  const mixed = (share: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(accent.slice(i, i + 2), 16) * share + 255 * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
  if (table.header && row === table.range.r1) return kind === "Light" ? { bold: true, borders: { bottom: { style: "thin", color: accent } } } : { bold: true, fill: accent, color: "#ffffff" };
  if (table.totals && row === table.range.r2) return { bold: true, borders: { top: { style: "double", color: accent } } };
  return table.banded && (row - table.range.r1 - (table.header ? 1 : 0)) % 2 === 0 ? { fill: mixed(kind === "Dark" ? 0.4 : 0.18) } : null;
}

export function paint(cell: Cell | undefined, style: number, row: number, col: number, book: Book, sheet: Sheet, styles: Styles | null, rules: Rules): Painted {
  let look = styles ? styles.look(style) : PLAIN;
  const table = sheet.tables.length ? tableLook(sheet.tables, styles, row, col) : null;
  if (table) look = { ...look, ...(look.fill ? {} : { fill: table.fill ?? null, color: look.color ?? table.color ?? null }), bold: look.bold || table.bold === true, borders: { ...table.borders, ...look.borders } as Look["borders"] };
  let [text, ink]: [string, string | null] = ["", null];
  const value = cell?.v ?? null;
  if (cell?.t !== undefined && cell.f === undefined) text = cell.t;
  else if (typeof value === "number") ({ text, color: ink } = formatNumber(value, look.format, book.date1904));
  else if (typeof value === "string") text = formatText(value, look.format);
  else if (value !== null) text = value instanceof CellError ? value.code : value ? "TRUE" : "FALSE";
  const painted: Painted = { look, text, ink, bar: null, icon: null, hideText: false };
  return rules.on ? rules.apply(painted, value, row, col) : painted;
}

/** The side of a value: numbers at the right, yes and no in the middle. */
export const sideOf = (look: Look, value: Scalar): "left" | "center" | "right" | "justify" => (look.align === "fill" || look.align === null ? (typeof value === "number" ? "right" : typeof value === "boolean" || value instanceof CellError ? "center" : "left") : look.align);

const cache = new WeakMap<Look, Map<string, CSSProperties>>();
/** The parts of a look that don't depend on where the cell is. */
export function cssOf(look: Look, value: Scalar, ink: string | null, zoom: number, dark: boolean): CSSProperties {
  const side = sideOf(look, value);
  const key = `${side}${ink}${zoom}${dark}`;
  let known = cache.get(look);
  if (!known) cache.set(look, (known = new Map()));
  let css = known.get(key);
  if (css) return css;
  const color = ink && !look.fill ? readable(ink, dark) : (ink ?? (look.color ? (look.fill ? look.color : readable(look.color, dark)) : look.fill ? inkOn(look.fill) : undefined));
  css = {
    ...(color ? { color } : {}),
    ...(look.fill ? { background: look.fill, borderColor: "transparent" } : {}),
    ...(look.bold ? { fontWeight: 700 } : {}),
    ...(look.italic ? { fontStyle: "italic" } : {}),
    ...(look.underline || look.strike ? { textDecoration: `${look.underline ? "underline " : ""}${look.strike ? "line-through" : ""}` } : {}),
    ...(look === PLAIN ? {} : { fontFamily: familyOf(look.font), fontSize: Math.round(look.size * (96 / 72) * zoom * 10) / 10 }),
    justifyContent: side === "right" ? "flex-end" : side === "center" ? "center" : "flex-start",
    alignItems: look.valign === "top" ? "flex-start" : look.valign === "middle" ? "center" : "flex-end",
    textAlign: side,
    ...(look.wrap || look.align === "justify" ? { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } : {}),
    ...(look.indent ? { [side === "right" ? "paddingRight" : "paddingLeft"]: 4 + look.indent * 9 * zoom } : {}),
  };
  known.set(key, css);
  return css;
}

/** The line between two cells is of the one that has it. */
export function sideAt(sheet: Sheet, styles: Styles | null, row: number, col: number, side: SideName, style: (row: number, col: number) => number): Side | null {
  if (!styles) return null;
  const own = styles.look(style(row, col)).borders[side];
  if (own) return own;
  const [r, c, other] = side === "right" ? [row, col + 1, "left" as const] : [row + 1, col, "top" as const];
  return styles.look(style(r, c)).borders[other];
}

// ---- Sizes that fit. ----

let canvas: CanvasRenderingContext2D | null | undefined;
export function textWidth(text: string, look: Look): number {
  if (canvas === undefined) canvas = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  const size = (look.size * 96) / 72;
  if (!canvas) return text.length * size * 0.55;
  canvas.font = `${look.italic ? "italic " : ""}${look.bold ? "700 " : ""}${size}px ${look === PLAIN ? "system-ui" : `"${look.font}", system-ui`}, sans-serif`;
  return canvas.measureText(text).width;
}
export function linesIn(text: string, look: Look, width: number): number {
  const room = Math.max(10, width - 8);
  return text.split("\n").reduce((total, line) => {
    if (!look.wrap) return total + 1;
    let [lines, used] = [1, 0];
    const space = textWidth(" ", look);
    for (const word of line.split(" ")) {
      const own = textWidth(word, look);
      if (used && used + space + own > room) [lines, used] = [lines + 1, 0];
      if (own > room) {
        lines += Math.ceil(own / room) - 1;
        used = own % room;
      } else used += (used ? space : 0) + own;
    }
    return total + lines;
  }, 0);
}
export const lineHeight = (look: Look) => Math.ceil(look.size * (96 / 72) * 1.3);
/** The height a row needs, or null when the usual one is enough. */
export function fitRow(sheet: Sheet, row: number, styles: Styles | null, width: (col: number) => number, date1904: boolean, cells: readonly (Cell | undefined)[]): number | null {
  let most = 0;
  cells.forEach((cell, col) => {
    if (!cell || !styles) return;
    const look = styles.look(cell.s);
    const text = typeof cell.v === "string" ? cell.v : typeof cell.v === "number" ? formatNumber(cell.v, look.format, date1904).text : "";
    if (!text || sheet.merges.some((range) => has(range, row, col))) return;
    const lines = look.wrap ? linesIn(text, look, width(col)) : 1;
    most = Math.max(most, lines * lineHeight(look) + 2);
  });
  return most > sheet.defaultHeight ? most : null;
}
export function fitColumn(sheet: Sheet, col: number, styles: Styles | null, show: (cell: Cell, row: number) => string): number {
  let most = 0;
  let seen = 0;
  eachCell(sheet, { r1: 0, r2: Math.min(sheet.rowCount, 200_000), c1: col, c2: col }, (cell, row) => {
    const text = show(cell, row);
    if (!text || sheet.merges.some((range) => has(range, row, col) && range.c1 !== range.c2)) return;
    // Measuring is slow: after the first ones, only texts that could be wider.
    if ((seen += 1) > 2000 && text.length * 6 < most) return;
    for (const line of text.split("\n")) most = Math.max(most, textWidth(line, styles?.look(cell.s) ?? PLAIN));
  });
  return most ? Math.min(600, Math.ceil(most) + 12) : sheet.defaultWidth;
}
