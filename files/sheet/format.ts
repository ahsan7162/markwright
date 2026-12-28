// How a number looks: the formats of Excel and Google Sheets, such as `#,##0.00`, `0%` or `d mmm yyyy`.

/** Days from here on: day 1 is 1 January 1900, and day 60 a 29 February that never was, as in Excel. */
const EPOCH = Date.UTC(1899, 11, 30);
const DAY = 86_400_000;

export interface DateParts {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hours: number;
  minutes: number;
  seconds: number;
}
/** `date1904`: files from old Macs count from 1904. */
export function dateOf(serial: number, date1904 = false): DateParts | null {
  let value = date1904 ? serial + 1462 : serial;
  if (!Number.isFinite(value) || value < 0 || value >= 2_958_466) return null;
  if (value < 60 && !date1904) value += 1;
  const at = new Date(EPOCH + Math.round(value * DAY));
  return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate(), weekday: at.getUTCDay(), hours: at.getUTCHours(), minutes: at.getUTCMinutes(), seconds: at.getUTCSeconds() + at.getUTCMilliseconds() / 1000 };
}
export function serialOf(year: number, month: number, day: number, hours = 0, minutes = 0, seconds = 0, date1904 = false): number {
  const at = new Date(0);
  at.setUTCFullYear(year, month - 1, day);
  at.setUTCHours(0, 0, 0, 0);
  const days = (at.getTime() - EPOCH) / DAY;
  return (days < 61 ? days - 1 : days) - (date1904 ? 1462 : 0) + (hours * 3600 + minutes * 60 + seconds) / 86_400;
}

export const BUILT_IN: Record<number, string> = {
  0: "General", 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 5: '"$"#,##0_);("$"#,##0)', 6: '"$"#,##0_);[Red]("$"#,##0)', 7: '"$"#,##0.00_);("$"#,##0.00)', 8: '"$"#,##0.00_);[Red]("$"#,##0.00)',
  9: "0%", 10: "0.00%", 11: "0.00E+00", 12: "# ?/?", 13: "# ??/??", 14: "m/d/yyyy", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "m/d/yyyy h:mm",
  37: "#,##0_);(#,##0)", 38: "#,##0_);[Red](#,##0)", 39: "#,##0.00_);(#,##0.00)", 40: "#,##0.00_);[Red](#,##0.00)", 41: '_(* #,##0_);_(* (#,##0);_(* "-"_);_(@_)', 42: '_("$"* #,##0_);_("$"* (#,##0);_("$"* "-"_);_(@_)', 43: '_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)', 44: '_("$"* #,##0.00_);_("$"* (#,##0.00);_("$"* "-"??_);_(@_)',
  45: "mm:ss", 46: "[h]:mm:ss", 47: "mm:ss.0", 48: "##0.0E+0", 49: "@",
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const COLORS: Record<string, string> = { black: "#000000", blue: "#0000ff", cyan: "#00b8b8", green: "#008000", magenta: "#ff00ff", red: "#ff0000", white: "#ffffff", yellow: "#c9a800" };

type Piece = { kind: "text"; text: string } | { kind: "digits"; text: string } | { kind: "date"; text: string } | { kind: "at" } | { kind: "percent" } | { kind: "exp"; text: string } | { kind: "general" };
interface Section {
  pieces: Piece[];
  color: string | null;
  condition: ((value: number) => boolean) | null;
  isDate: boolean;
  ampm: boolean;
}

const RULE = /"([^"]*)"?|\\(.)|_(.)|\*(.)|\[([^\]]*)\]|(General)|(AM\/PM|A\/P)|([Ee][+-])(?=[0#?])|(y+|m+|d+|h+|s+(?:\.0+)?|e+|g+|b+)|([0#?.,/]+)|(%)|(@)|([^])/giy;

function readSection(format: string): Section {
  const section: Section = { pieces: [], color: null, condition: null, isDate: false, ampm: false };
  const text = (piece: string) => {
    const last = section.pieces[section.pieces.length - 1];
    if (last?.kind === "text") last.text += piece;
    else section.pieces.push({ kind: "text", text: piece });
  };
  RULE.lastIndex = 0;
  for (let match = RULE.exec(format); match && RULE.lastIndex <= format.length; match = RULE.exec(format)) {
    const [all, quoted, escaped, space, , bracket, general, ampm, exp, date, digits, percent, at, other] = match;
    if (quoted !== undefined) text(quoted);
    else if (escaped !== undefined) text(escaped);
    else if (space !== undefined) text(" ");
    else if (bracket !== undefined) {
      const name = bracket.toLowerCase();
      const compare = /^(<=|>=|<>|<|>|=)\s*(-?[\d.]+)$/.exec(name);
      if (COLORS[name]) section.color = COLORS[name]!;
      else if (compare) {
        const limit = Number(compare[2]);
        section.condition = ({ "<": (v) => v < limit, ">": (v) => v > limit, "=": (v) => v === limit, "<=": (v) => v <= limit, ">=": (v) => v >= limit, "<>": (v) => v !== limit } as Record<string, (v: number) => boolean>)[compare[1]!]!;
      } else if (/^(h+|m+|s+)$/.test(name)) {
        section.isDate = true;
        section.pieces.push({ kind: "date", text: `[${name}]` });
      } else if (name.startsWith("$")) text(bracket.slice(1).split("-")[0]!); // a currency, with its country after it
    } else if (general) section.pieces.push({ kind: "general" });
    else if (ampm) {
      section.ampm = section.isDate = true;
      section.pieces.push({ kind: "date", text: ampm.toUpperCase() });
    } else if (exp) section.pieces.push({ kind: "exp", text: exp });
    else if (date) {
      section.isDate = true;
      section.pieces.push({ kind: "date", text: date.toLowerCase() });
    } else if (digits) {
      // In "d/m" the "/" stands between days and months, and "," between words.
      if (/[0#?]/.test(digits)) section.pieces.push({ kind: "digits", text: digits });
      else text(digits);
    } else if (percent) section.pieces.push({ kind: "percent" });
    else if (at) section.pieces.push({ kind: "at" });
    else if (all[0] !== "*") text(other ?? "");
  }
  // An "m" after hours or before seconds is minutes.
  const dates = section.pieces.filter((piece): piece is Extract<Piece, { kind: "date" }> => piece.kind === "date");
  dates.forEach((piece, i) => {
    if (!/^m{1,2}$/.test(piece.text)) return;
    if (/^\[?h/.test(dates[i - 1]?.text ?? "") || /^\[?s/.test(dates[i + 1]?.text ?? "")) piece.text = piece.text.replaceAll("m", "n");
  });
  return section;
}

const known = new Map<string, Section[]>();
function sectionsOf(format: string): Section[] {
  let sections = known.get(format);
  if (sections) return sections;
  const parts: string[] = [];
  let from = 0;
  let [inQuotes, inBrackets] = [false, false];
  for (let i = 0; i <= format.length; i += 1) {
    const char = format[i];
    if (char === '"') inQuotes = !inQuotes;
    else if (char === "\\" && !inQuotes) i += 1;
    else if (char === "[" && !inQuotes) inBrackets = true;
    else if (char === "]" && !inQuotes) inBrackets = false;
    if (i === format.length || (char === ";" && !inQuotes && !inBrackets)) {
      parts.push(format.slice(from, i));
      from = i + 1;
    }
  }
  sections = parts.slice(0, 4).map(readSection);
  if (known.size > 500) known.clear();
  known.set(format, sections);
  return sections;
}

export const isDateFormat = (format: string) => sectionsOf(format)[0]!.isDate;
export const isPercentFormat = (format: string) => sectionsOf(format)[0]!.pieces.some(({ kind }) => kind === "percent");

/** A number without a format: at most 11 characters, as in Excel. */
export function general(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) < 1e11) return String(value);
  const size = Math.abs(value);
  if (size !== 0 && (size >= 1e11 || size < 1e-9)) {
    const [digits, power] = value.toExponential(5).split("e") as [string, string];
    return `${digits.replace(/\.?0+$/, "")}E${power[0]}${power.slice(1).padStart(2, "0")}`;
  }
  const whole = String(Math.trunc(size)).length;
  return String(Number(value.toFixed(Math.max(0, 10 - whole))));
}

/** A number without a format in a narrow cell: with fewer decimals, then as a power, as in Excel. Null when neither fits. */
export function generalIn(value: number, fits: (text: string) => boolean): string | null {
  const full = general(value);
  if (fits(full)) return full;
  if (!full.includes("E")) {
    for (let places = (full.split(".")[1] ?? "").length - 1; places >= 0; places -= 1) {
      const text = String(Number(value.toFixed(places)));
      if (Number(text) !== 0 && !text.includes("e") && fits(text)) return text;
    }
  }
  for (let places = 4; places >= 0; places -= 1) {
    const [digits, power] = value.toExponential(places).split("e") as [string, string];
    const text = `${digits.replace(/\.0*$|(\.\d*?)0+$/, "$1")}E${power[0]}${power.slice(1).padStart(2, "0")}`;
    if (fits(text)) return text;
  }
  return null;
}

/** Rounds as people do: 1.005 to two places is 1.01, though the computer's 1.005 is a little less. */
export function fixed(value: number, places: number): string {
  if (Math.abs(value) >= 1e15) return value.toFixed(Math.min(places, 20));
  const shifted = Number(`${value}e${places}`);
  return (Number.isFinite(shifted) ? Math.round(shifted + (Math.abs(shifted) < 1e14 ? 1e-9 : 0)) / 10 ** places : value).toFixed(Math.min(places, 20));
}

function digitsText(value: number, format: string): string {
  let scale = 1;
  let pattern = format.replace(/,+(?=\.|$)/, (commas) => ((scale = 1000 ** commas.length), ""));
  const thousands = /[0#?],[0#?]/.test(pattern);
  pattern = pattern.replaceAll(",", "");
  const [whole = "", part = ""] = pattern.split(".") as [string, string?];
  let [int, fraction = ""] = fixed(value / scale, part.length).split(".") as [string, string?];
  for (let i = part.length - 1; i >= 0 && part[i] !== "0" && fraction[i] === "0"; i -= 1) fraction = part[i] === "?" ? `${fraction.slice(0, i)} ` : fraction.slice(0, i);
  const least = (whole.match(/0/g) ?? []).length;
  if (int === "0" && least === 0) int = "";
  int = int.padStart(least, "0");
  if (thousands) int = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const width = (whole.match(/[0?]/g) ?? []).length;
  if (whole.includes("?")) int = int.padStart(width, " ");
  return int + (pattern.includes(".") ? `.${fraction}` : "");
}

function fractionText(value: number, format: string): string {
  const [, before = "", top = "", bottom = ""] = /^([^/]*?)([0#?]+)\s*\/\s*([0-9#?]+)$/.exec(format.trim()) ?? [];
  const hasWhole = /[0#?]/.test(before);
  const whole = hasWhole ? Math.floor(value) : 0;
  const rest = value - whole;
  let [best, over] = [0, 1];
  if (/^[1-9]\d*$/.test(bottom)) [best, over] = [Math.round(rest * Number(bottom)), Number(bottom)];
  else {
    const most = 10 ** Math.min(bottom.length, 4) - 1;
    let near = Infinity;
    for (let i = 1; i <= most; i += 1) {
      const n = Math.round(rest * i);
      const off = Math.abs(rest - n / i);
      if (off < near - 1e-12) [near, best, over] = [off, n, i];
      if (off < 1e-9) break;
    }
  }
  if (best === over && hasWhole) return String(whole + 1);
  if (best === 0 && hasWhole) return String(whole);
  return `${hasWhole && whole ? `${whole} ` : ""}${String(best).padStart(Math.min(top.length, 1))}/${over}`;
}

function dateText(piece: string, at: DateParts, serial: number, ampm: boolean): string {
  const two = (value: number) => String(value).padStart(2, "0");
  if (piece[0] === "[") {
    const total = piece[1] === "h" ? serial * 24 : piece[1] === "m" || piece[1] === "n" ? serial * 1440 : serial * 86_400;
    return String(Math.floor(total + 1e-6)).padStart(piece.length - 2, "0");
  }
  if (piece === "AM/PM") return at.hours < 12 ? "AM" : "PM";
  if (piece === "A/P") return at.hours < 12 ? "A" : "P";
  const count = piece.length;
  switch (piece[0]) {
    case "y":
    case "e":
      return count <= 2 && piece[0] === "y" ? two(at.year % 100) : String(at.year);
    case "m":
      return count === 1 ? String(at.month) : count === 2 ? two(at.month) : count === 3 ? MONTHS[at.month - 1]!.slice(0, 3) : count === 5 ? MONTHS[at.month - 1]![0]! : MONTHS[at.month - 1]!;
    case "d":
      return count === 1 ? String(at.day) : count === 2 ? two(at.day) : count === 3 ? DAYS[at.weekday]!.slice(0, 3) : DAYS[at.weekday]!;
    case "h": {
      const hours = ampm ? at.hours % 12 || 12 : at.hours;
      return count === 1 ? String(hours) : two(hours);
    }
    case "n":
      return count === 1 ? String(at.minutes) : two(at.minutes);
    case "s": {
      const [whole, part] = piece.split(".");
      const seconds = part ? at.seconds.toFixed(part.length).padStart(part.length + 3, "0") : String(Math.floor(at.seconds + 1e-6));
      return part ? seconds : whole!.length === 1 ? seconds : seconds.padStart(2, "0");
    }
    default:
      return "";
  }
}

export interface Shown {
  text: string;
  /** From the format, such as red for what is below zero. */
  color: string | null;
}

export function formatNumber(value: number, format: string, date1904 = false): Shown {
  if (format === "General" || format === "") return { text: general(value), color: null };
  const sections = sectionsOf(format);
  let index = sections.findIndex(({ condition }) => condition?.(value));
  let own = false; // the section is for numbers below zero, so it says so itself
  if (index < 0) {
    if (sections.some(({ condition }) => condition)) index = Math.max(0, sections.findIndex(({ condition }) => !condition));
    else if (value < 0 && sections.length > 1) [index, own] = [1, true];
    else if (value === 0 && sections.length > 2) index = 2;
    else index = 0;
  }
  const section = sections[index]!;
  if (!section.pieces.length) return { text: "", color: section.color };
  if (section.isDate) {
    // Rounded to what is shown, or 9:59:59.9999 would be a second behind.
    const small = section.pieces.some((piece) => piece.kind === "date" && /^\[?s|\.0/.test(piece.text));
    const step = section.pieces.some((piece) => piece.kind === "date" && piece.text.includes(".")) ? 86_400_000 : small ? 86_400 : 0;
    const serial = step ? Math.round(value * step) / step : value + 1e-9;
    const at = dateOf(serial, date1904);
    if (!at) return { text: "########", color: null };
    return { text: section.pieces.map((piece) => (piece.kind === "text" ? piece.text : piece.kind === "date" ? dateText(piece.text, at, serial, section.ampm) : piece.kind === "digits" ? piece.text : "")).join(""), color: section.color };
  }
  const percents = section.pieces.filter(({ kind }) => kind === "percent").length;
  let size = Math.abs(value) * 100 ** percents;
  const minus = value < 0 && !own;
  const exp = section.pieces.findIndex(({ kind }) => kind === "exp");
  let text = "";
  if (exp > 0) {
    const [before, after] = [section.pieces[exp - 1], section.pieces[exp + 1]];
    const pattern = before?.kind === "digits" ? before.text : "0";
    const places = pattern.split(".")[1]?.length ?? 0;
    const step = Math.max(1, (pattern.split(".")[0]!.match(/[0#?]/g) ?? []).length);
    let power = size === 0 ? 0 : Math.floor(Math.log10(size));
    if (step > 1) power = Math.floor(power / step) * step;
    let digits = size / 10 ** power;
    if (Number(digits.toFixed(places)) >= 10 ** step) [digits, power] = [digits / 10 ** step, power + step];
    const sign = power < 0 ? "-" : (section.pieces[exp] as { text: string }).text[1] === "+" ? "+" : "";
    text = section.pieces.map((piece, i) => (i === exp - 1 ? digitsText(digits, pattern.replace(/^#+0/, "0")) : i === exp ? `E${sign}` : i === exp + 1 ? String(Math.abs(power)).padStart(after?.kind === "digits" ? after.text.length : 1, "0") : piece.kind === "text" ? piece.text : piece.kind === "percent" ? "%" : "")).join("");
    return { text: (minus ? "-" : "") + text, color: section.color };
  }
  const digits = section.pieces.filter((piece): piece is Extract<Piece, { kind: "digits" }> => piece.kind === "digits");
  if (digits.some((piece) => piece.text.includes("/"))) {
    const from = section.pieces.findIndex(({ kind }) => kind === "digits");
    const to = section.pieces.length - 1 - [...section.pieces].reverse().findIndex(({ kind }) => kind === "digits");
    const pattern = section.pieces.slice(from, to + 1).map((piece) => (piece.kind === "digits" || piece.kind === "text" ? piece.text : "")).join("");
    text = [...section.pieces.slice(0, from).map((piece) => (piece.kind === "text" ? piece.text : "")), fractionText(size, pattern), ...section.pieces.slice(to + 1).map((piece) => (piece.kind === "text" ? piece.text : ""))].join("");
    return { text: (minus ? "-" : "") + text, color: section.color };
  }
  if (digits.length > 1) {
    // Digits with something between, such as 000-000-0000: the last ones first.
    const [point] = digits.filter((piece) => piece.text.includes("."));
    if (!point) {
      let left = fixed(size, 0);
      const parts = new Map<Piece, string>();
      for (let i = digits.length - 1; i >= 0; i -= 1) {
        const width = digits[i]!.text.length;
        const own = i === 0 ? left : left.slice(-width);
        left = left.slice(0, Math.max(0, left.length - width));
        parts.set(digits[i]!, own.padStart((digits[i]!.text.match(/0/g) ?? []).length, "0"));
      }
      return { text: (minus ? "-" : "") + section.pieces.map((piece) => (piece.kind === "digits" ? parts.get(piece) : piece.kind === "text" ? piece.text : piece.kind === "percent" ? "%" : "")).join(""), color: section.color };
    }
  }
  let zero = true;
  for (const piece of section.pieces) {
    if (piece.kind === "digits") {
      const part = piece === digits[0] ? digitsText(size, piece.text) : "";
      if (/[1-9]/.test(part)) zero = false;
      text += part;
      size = 0;
    } else if (piece.kind === "general") {
      text += general(size);
      zero = size === 0;
    } else text += piece.kind === "text" ? piece.text : piece.kind === "percent" ? "%" : piece.kind === "at" ? general(size) : "";
  }
  return { text: (minus && !(zero && digits.length) ? "-" : "") + text, color: section.color };
}

export function formatText(value: string, format: string): string {
  if (format === "General" || format === "@" || format === "") return value;
  const sections = sectionsOf(format);
  const section = sections.length === 4 ? sections[3]! : sections.find(({ pieces }) => pieces.some(({ kind }) => kind === "at"));
  return section ? section.pieces.map((piece) => (piece.kind === "at" ? value : piece.kind === "text" ? piece.text : "")).join("") : value;
}

/** One digit more or less after the point. */
export function moreDecimals(format: string, by: 1 | -1, value: number | null): string {
  if (format === "General" || format === "") {
    const places = value === null ? 0 : (general(value).split(".")[1]?.length ?? 0);
    const now = Math.max(0, places + by);
    return now ? `0.${"0".repeat(now)}` : "0";
  }
  if (isDateFormat(format)) return format;
  return format.split(";").map((section) => {
    if (by > 0) return /\.[0#?]+/.test(section) ? section.replace(/\.[0#?]+/, "$&0") : section.replace(/[0#?](?![0#?,]*[0#?])/, "$&.0");
    return section.replace(/\.([0#?]+)/, (_, digits: string) => (digits.length > 1 ? `.${digits.slice(0, -1)}` : ""));
  }).join(";");
}

// ---- What a person types. ----

const CURRENCY = /^([$€£¥₹])/;
export interface Typed {
  value: string | number | boolean;
  /** The format that goes with how it was typed. Null: as the cell has it. */
  format: string | null;
}
const DATE_ISO = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const DATE_SLASH = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/;
const DATE_WORDS = /^(\d{1,2})[ -]([A-Za-z]{3,9})\.?(?:[ -,]+(\d{4}|\d{2}))?$/;
const TIME = /^(\d{1,3}):(\d{2})(?::(\d{2}(?:\.\d+)?))?\s*(am|pm)?$/i;

/** `text`: the cell's format is text, so it stays as typed. */
export function readTyped(text: string, format: string, date1904 = false): Typed {
  if (format === "@") return { value: text, format: null };
  const typed = text.trim();
  if (typed === "") return { value: text, format: null };
  if (text.startsWith("'")) return { value: text.slice(1), format: "@" };
  if (/^(true|false)$/i.test(typed)) return { value: typed.toLowerCase() === "true", format: null };
  const minus = /^-|^\(.*\)$/.test(typed);
  let bare = typed.replace(/^\((.*)\)$/, "$1").replace(/^[+-]/, "").trim();
  const percent = bare.endsWith("%");
  if (percent) bare = bare.slice(0, -1).trim();
  const currency = CURRENCY.exec(bare)?.[1];
  if (currency) bare = bare.slice(1).trim();
  if (/^(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d*)?(?:e[+-]?\d+)?$/i.test(bare) && /\d/.test(bare)) {
    // More digits than a number can hold, such as those of a card, or zeros before it: kept as typed.
    if (!percent && !currency && /^0\d/.test(bare)) return { value: text, format: null };
    if (/^\d{16,}$/.test(bare)) return { value: text, format: "@" };
    const value = Number(bare.replaceAll(",", "")) * (minus ? -1 : 1);
    const places = bare.split(".")[1]?.length ?? 0;
    const digits = `${bare.includes(",") || currency ? "#,##0" : "0"}${places ? ".00" : ""}`;
    const plain = format === "General" || format === "";
    if (percent) return { value: Number(`${value}e-2`), format: plain ? `0${places ? `.${"0".repeat(places)}` : ""}%` : null };
    return { value, format: plain ? (currency ? `"${currency}"${digits}` : bare.includes(",") ? digits : /e/i.test(bare) ? "0.00E+00" : null) : null };
  }
  const plain = !isDateFormat(format);
  const valid = (year: number, month: number, day: number) => month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate() && year >= 1900;
  const long = (year: string | undefined) => (year === undefined ? new Date().getFullYear() : year.length === 2 ? Number(year) + (Number(year) < 30 ? 2000 : 1900) : Number(year));
  let match = DATE_ISO.exec(typed);
  if (match) {
    const [y, m, d, h, min, s] = match.slice(1).map((part) => (part === undefined ? undefined : Number(part)));
    if (valid(y!, m!, d!)) return { value: serialOf(y!, m!, d!, h ?? 0, min ?? 0, s ?? 0, date1904), format: plain ? (h === undefined ? "yyyy-mm-dd" : "yyyy-mm-dd h:mm") : null };
  }
  match = DATE_SLASH.exec(typed);
  if (match) {
    const year = long(match[3]);
    const [a, b] = [Number(match[1]), Number(match[2])];
    // Which one is the month depends on where the user lives.
    const dayFirst = new Intl.DateTimeFormat().formatToParts(new Date(2000, 11, 25)).findIndex(({ type }) => type === "day") < new Intl.DateTimeFormat().formatToParts(new Date(2000, 11, 25)).findIndex(({ type }) => type === "month");
    const [month, day] = (dayFirst && b <= 12) || a > 12 ? [b, a] : [a, b];
    if (valid(year, month, day)) return { value: serialOf(year, month, day, 0, 0, 0, date1904), format: plain ? (month === b && a !== b ? "d/m/yyyy" : "m/d/yyyy") : null };
  }
  match = DATE_WORDS.exec(typed);
  if (match) {
    const month = MONTHS.findIndex((name) => name.toLowerCase().startsWith(match![2]!.toLowerCase())) + 1;
    const year = long(match[3]);
    if (month && valid(year, month, Number(match[1]))) return { value: serialOf(year, month, Number(match[1]), 0, 0, 0, date1904), format: plain ? (match[3] ? "d mmm yyyy" : "d mmm") : null };
  }
  match = TIME.exec(typed);
  if (match) {
    const pm = match[4]?.toLowerCase();
    const hours = pm ? (Number(match[1]) % 12) + (pm === "pm" ? 12 : 0) : Number(match[1]);
    if (Number(match[2]) < 60 && Number(match[3] ?? 0) < 60 && (!pm || Number(match[1]) <= 12)) return { value: (hours * 3600 + Number(match[2]) * 60 + Number(match[3] ?? 0)) / 86_400, format: plain ? (pm ? "h:mm AM/PM" : hours > 23 ? "[h]:mm:ss" : match[3] ? "h:mm:ss" : "h:mm") : null };
  }
  return { value: text, format: null };
}

/** What the field shows when a person goes to change the cell. */
export function editText(value: string | number | boolean | null, format: string, date1904 = false): string {
  if (value === null) return "";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "string") return value;
  if (isPercentFormat(format)) return `${Number((value * 100).toPrecision(15))}%`;
  if (isDateFormat(format) && value >= 0) {
    const at = dateOf(value, date1904);
    if (at) {
      const two = (part: number) => String(part).padStart(2, "0");
      const time = `${at.hours}:${two(at.minutes)}${Math.round(at.seconds) ? `:${two(Math.round(at.seconds))}` : ""}`;
      return value < 1 ? time : `${at.year}-${two(at.month)}-${two(at.day)}${value % 1 > 1e-9 ? ` ${time}` : ""}`;
    }
  }
  return String(value);
}
