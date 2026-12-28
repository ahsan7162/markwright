// The lists of a Word file: what stands before each item, and new lists.
import type { Styles } from "./styles";
import { runCss } from "./styles";
import { attr, esc, kid, kids, number, val, type Part } from "./source";
import { merged, readPara, readRun, RUN, type RunProps } from "./props";

export interface Level {
  format: string;
  /** `%1.%2)`, or a bullet. */
  text: string;
  start: number;
  left: number;
  first: number;
  run: RunProps;
  /** The style whose paragraphs are on this level. */
  style: string | null;
}
interface List {
  /** Lists with the same one go on counting. */
  abstract: string;
  levels: Level[];
  /** Where it starts anew, by level. */
  restarts: Map<number, number>;
  /** Not in the file yet. */
  made?: { abstract?: string; num: string };
}
export type ListKind = "bullet" | "number";

const ROMAN: [number, string][] = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
export function numeral(value: number, format: string): string {
  if (format === "lowerRoman" || format === "upperRoman") {
    let [rest, text] = [Math.min(value, 9999), ""];
    for (const [size, letters] of ROMAN) for (; rest >= size; rest -= size) text += letters;
    return format === "upperRoman" ? text.toUpperCase() : text;
  }
  if (format === "lowerLetter" || format === "upperLetter") {
    const text = value < 1 ? "" : String.fromCharCode(97 + ((value - 1) % 26)).repeat(Math.min(20, Math.ceil(value / 26)));
    return format === "upperLetter" ? text.toUpperCase() : text;
  }
  if (format === "none") return "";
  if (format === "decimalZero") return String(value).padStart(2, "0");
  if (format === "ordinal") return `${value}${/1[123]$/.test(String(value)) ? "th" : (["th", "st", "nd", "rd"][value % 10] ?? "th")}`;
  return String(value);
}

/** Letters of the Symbol and Wingdings fonts, which other fonts don't have. */
const SIGNS: Record<string, string> = { "\uf0b7": "•", "\uf0a7": "▪", "\uf0d8": "➢", "\uf0fc": "✓", "\uf076": "❖", "\uf0e0": "→", "\uf0a8": "◻", "\uf06f": "□", "\uf02d": "–", "\uf0be": "–", o: "○" };
const signOf = (text: string) => (text.length === 1 ? (SIGNS[text] ?? (/[\uf000-\uf0ff]/.test(text) ? "•" : text)) : text);

const BULLETS = ["•", "○", "▪"];
const NUMBERS = [["decimal", "%1."], ["lowerLetter", "%2."], ["lowerRoman", "%3."]] as const;

export class Numbering {
  private readonly lists = new Map<string, List>();
  private next = 1;
  private readonly byStyle = new Map<string, { num: string; lvl: number }>();

  constructor(private readonly part: Part | null, private readonly styles: Styles) {
    const root = part?.root ?? null;
    const abstracts = new Map<string, Element>();
    for (const one of kids(root)) if (one.localName === "abstractNum") abstracts.set(attr(one, "abstractNumId") ?? "", one);
    const levelsOf = (id: string, seen: string[] = []): Level[] => {
      const abstract = abstracts.get(id);
      const link = val(abstract, "numStyleLink");
      if (link && !seen.includes(id)) {
        const own = [...abstracts].find(([, one]) => val(one, "styleLink") === link)?.[0];
        if (own) return levelsOf(own, [...seen, id]);
      }
      const levels: Level[] = [];
      for (const lvl of kids(abstract)) if (lvl.localName === "lvl") levels[number(attr(lvl, "ilvl")) ?? 0] = this.read(lvl);
      return levels;
    };
    for (const one of kids(root)) {
      if (one.localName !== "num") continue;
      const id = attr(one, "numId") ?? "";
      const abstract = val(one, "abstractNumId") ?? "";
      const levels = [...levelsOf(abstract)];
      const restarts = new Map<number, number>();
      for (const change of kids(one)) {
        if (change.localName !== "lvlOverride") continue;
        const lvl = number(attr(change, "ilvl")) ?? 0;
        const own = kid(change, "lvl");
        if (own) levels[lvl] = this.read(own);
        const start = number(val(change, "startOverride"));
        if (start !== null) restarts.set(lvl, start);
      }
      this.lists.set(id, { abstract, levels, restarts });
      levels.forEach((level, lvl) => level.style && !this.byStyle.has(level.style) && this.byStyle.set(level.style, { num: id, lvl }));
      this.next = Math.max(this.next, (Number(id) || 0) + 1);
    }
  }
  private read(lvl: Element): Level {
    const para = readPara(kid(lvl, "pPr"), this.styles.theme);
    return {
      format: val(lvl, "numFmt") ?? "decimal",
      text: val(lvl, "lvlText") ?? "",
      start: number(val(lvl, "start")) ?? 1,
      left: para.left ?? 0,
      first: para.first ?? 0,
      run: readRun(kid(lvl, "rPr"), this.styles.theme),
      style: val(lvl, "pStyle"),
    };
  }
  /** The list and level of a paragraph: its own, or those of its style. */
  of(style: string | null, num: string | null, lvl: number | null): { num: string; lvl: number } | null {
    const from = num ?? this.styles.look(style).para.num;
    if (from === null || from === "0" || !this.lists.has(from)) return null;
    return { num: from, lvl: Math.min(8, lvl ?? (num === null && style !== null ? (this.byStyle.get(style)?.lvl ?? this.styles.look(style).para.lvl) : null) ?? 0) };
  }
  level = (num: string, lvl: number): Level | null => this.lists.get(num)?.levels[lvl] ?? null;
  kind(num: string, lvl: number): ListKind {
    const format = this.level(num, lvl)?.format;
    return format === "bullet" ? "bullet" : "number";
  }

  /** Call it for each item in turn: it gives what stands before it. */
  counter(): (num: string, lvl: number) => string {
    const counts = new Map<string, number[]>();
    const seen = new Set<string>();
    return (num, lvl) => {
      const list = this.lists.get(num)!;
      let count = counts.get(list.abstract);
      if (!count) counts.set(list.abstract, (count = []));
      if (!seen.has(num)) {
        seen.add(num);
        list.restarts.forEach((start, level) => (count[level] = start - 1));
      }
      const level = list.levels[lvl];
      if (!level) return "";
      count[lvl] = (count[lvl] ?? level.start - 1) + 1;
      count.length = lvl + 1;
      if (level.format === "bullet") return signOf(level.text);
      return level.text.replace(/%([1-9])/g, (_, which: string) => {
        const at = Number(which) - 1;
        const other = list.levels[at];
        return numeral(count[at] ?? other?.start ?? 1, other?.format ?? "decimal");
      });
    };
  }

  private add(list: List): string {
    const id = String(this.next);
    this.next += 1;
    this.lists.set(id, { ...list, made: { ...list.made!, num: list.made!.num.replace("@", id) } });
    return id;
  }
  /** A new list. It is only in the file once a paragraph is in it. */
  make(kind: ListKind): string {
    const levels = Array.from({ length: 9 }, (_, lvl): Level => {
      const [format, text] = kind === "bullet" ? ["bullet", BULLETS[lvl % 3]!] : NUMBERS[lvl % 3]!;
      return { format, text: text.replace(/%\d/, `%${lvl + 1}`), start: 1, left: 36 * (lvl + 1), first: -18, run: RUN, style: null };
    });
    const abstract = `made${this.next}`;
    const xml = levels.map(({ format, text, left }, lvl) => `<w:lvl w:ilvl="${lvl}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${left * 20}" w:hanging="360"/></w:pPr></w:lvl>`).join("");
    return this.add({ abstract, levels, restarts: new Map(), made: { abstract: `<w:abstractNum w:abstractNumId="@"><w:multiLevelType w:val="hybridMultilevel"/>${xml}</w:abstractNum>`, num: '<w:num w:numId="@"><w:abstractNumId w:val="#"/></w:num>' } });
  }
  made = () => [...this.lists].flatMap(([id, { made }]) => (made ? [id] : []));
  /** The same list, counting from the start again. */
  restart(num: string, lvl: number): string {
    const list = this.lists.get(num)!;
    const start = list.levels[lvl]?.start ?? 1;
    return this.add({ ...list, restarts: new Map([[lvl, start]]), made: { num: `<w:num w:numId="@"><w:abstractNumId w:val="#"/><w:lvlOverride w:ilvl="${lvl}"><w:startOverride w:val="${start}"/></w:lvlOverride></w:num>` } });
  }

  /** The part with the new lists that `used` has. Null: there are none. */
  write(used: ReadonlySet<string>): string | null {
    const made = [...this.lists].filter(([id, list]) => list.made && used.has(id));
    if (!made.length) return null;
    const ids = kids(this.part?.root).filter(({ localName }) => localName === "abstractNum").map((one) => Number(attr(one, "abstractNumId")) || 0);
    let next = Math.max(-1, ...ids) + 1;
    const [abstracts, nums, given]: [string[], string[], Map<string, string>] = [[], [], new Map()];
    for (const [, { abstract }] of made) {
      // One made here, whose first list may be gone: another one still counts by it.
      const source = [...this.lists.values()].find((list) => list.abstract === abstract && list.made?.abstract)?.made!.abstract;
      if (!source || given.has(abstract)) continue;
      given.set(abstract, String(next));
      abstracts.push(source.replace("@", String(next)));
      next += 1;
    }
    for (const [, { abstract, made: { num } = { num: "" } }] of made) nums.push(num.replace("#", esc(given.get(abstract) ?? abstract)));
    if (!this.part) return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:numbering xmlns:w="${this.styles.namespace}">${abstracts.join("")}${nums.join("")}</w:numbering>`;
    const { root } = this.part;
    const first = kids(root).find(({ localName }) => localName === "num" || localName === "numIdMacAtCleanup");
    const mac = kid(root, "numIdMacAtCleanup");
    const body = this.part.before(root) + kids(root).map((one) => (one === first ? abstracts.join("") : "") + (one === mac ? nums.join("") : "") + this.part!.slice(one)).join("");
    return body + (first ? "" : abstracts.join("")) + (mac ? "" : nums.join("")) + this.part.after(root);
  }

  /** Where the items of a list stand. */
  css(scope: string, used: Iterable<string>): string {
    const out: string[] = [];
    for (const id of used) {
      const list = this.lists.get(id);
      list?.levels.forEach((level, lvl) => out.push(`${scope} p.n-${Number(id) || 0}-${lvl}{${levelCss(level)}}${labelCss(`${scope} p.n-${Number(id) || 0}-${lvl}`, level)}`));
    }
    return out.join("\n");
  }
}
const levelCss = ({ left, first }: Level) => `padding-left:${Math.max(0, left)}pt;text-indent:${first}pt;--hang:${Math.max(0, -first)}pt`;
export function labelCss(where: string, { run, text, format }: Level): string {
  // The sign is shown as one that all fonts have.
  const font = format === "bullet" && signOf(text) !== text ? null : run.font;
  const css = runCss(merged({ ...RUN }, { ...run, font, u: null, style: null }));
  return css ? `${where}::before{${css}}` : "";
}
