// The fields at the top of a file, to be changed one at a time. It never writes the YAML anew: only the lines of the
// changed field change, so comments, order, quotes and spacing stay. What isn't a plain value or list is only shown.
import { splitFile } from "../fidelity/text";

type Value = string | boolean | string[];
export interface Field {
  name: string;
  /** "lines": text over several lines, after `|` or `>`. "raw": something only a person should change. */
  kind: "text" | "check" | "date" | "list" | "lines" | "raw";
  value: Value;
  /** Its lines in the front matter. */
  from: number;
  to: number;
}

/** `name:`, the space after it, and its value. */
const FIELD = /^([A-Za-z_][\w .-]*?):(?:([ \t]+)(.*))?$/;
const COMMENT = /^(.*?)([ \t]+#.*|[ \t]*)$/;
const DATE = /^\d{4}-\d\d-\d\d$/;
const WORD = /^(?:true|false|yes|no|on|off|null|~)$/i;
const NUMBER = /^[-+]?[\d.][\d._eE+-]*$/;
/** Fields that are lists, even when they are empty. */
const LISTS = /^(?:tags|aliases|keywords|categories)$/i;
/** Cursor's `globs: *.ts` isn't YAML. Quotes would become a part of it. */
const isBare = (name: string) => name === "globs";

interface Scalar {
  value: string;
  quote: "" | "'" | '"';
  /** After it: spaces and a comment. */
  after: string;
}

/** One value on one line. Null: something else, such as a list, an alias or text with an escape we don't know. */
function scalarIn(source: string, bare = false): Scalar | null {
  const single = /^'((?:[^']|'')*)'([ \t]*|[ \t]+#.*)$/.exec(source);
  if (single) return { value: single[1]!.replaceAll("''", "'"), quote: "'", after: single[2]! };
  const double = /^"((?:[^"\\]|\\["\\])*)"([ \t]*|[ \t]+#.*)$/.exec(source);
  if (double) return { value: double[1]!.replace(/\\(.)/g, "$1"), quote: '"', after: double[2]! };
  if (source.startsWith("#")) return { value: "", quote: "", after: ` ${source}` };
  if (!bare && /^(?:[[\]{}&*!|>'"%@`,]|[-?:](?:\s|$))/.test(source)) return null;
  const [, value, after] = COMMENT.exec(source)!;
  return { value: value!, quote: "", after: after! };
}

function isPlain(value: string, before: string, inList: boolean): boolean {
  if (/^[\s[\]{}#&*!|>'"%@`,]|^[-?:](?:\s|$)|:(?:\s|$)|\s#|\s$/.test(value) || (inList && /[,[\]{}]/.test(value))) return false;
  // `true`, `12` and dates are no text in YAML. Only where there was none before.
  return !(WORD.test(value) || NUMBER.test(value) || DATE.test(value)) || !before || WORD.test(before) || NUMBER.test(before) || DATE.test(before);
}

function written(value: string, before: Scalar, inList = false): string {
  if (before.quote === "'") return `'${value.replaceAll("'", "''")}'`;
  if (!before.quote && (!value || isPlain(value, before.value, inList))) return value;
  return `"${value.replace(/["\\]/g, "\\$&")}"`;
}

interface Item extends Scalar {
  source: string;
}
/** The items of `[a, "b"]`. Null: not all of them are plain. */
function inlineList(source: string): { items: Item[]; after: string } | null {
  const match = /^\[(.*)\]([ \t]*|[ \t]+#.*)$/.exec(source);
  if (!match) return null;
  const parts = match[1]!.trim() ? (match[1]!.match(/(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,"'])+/g) ?? []).map((part) => part.trim()) : [];
  const items = parts.map((part) => (/[[\]{}]|\s#/.test(part.replace(/^(["']).*\1$/, "")) ? null : scalarIn(part)));
  return items.every((item) => item?.value) && parts.join(",").replace(/\s/g, "") === match[1]!.replace(/\s/g, "") ? { items: items.map((item, at) => ({ ...item!, source: parts[at]! })), after: match[2]! } : null;
}

const ITEM = /^([ \t]*-[ \t]+)(\S.*)$/;
function listLines(lines: readonly string[]): Item[] | null {
  const items = lines.map((line) => {
    const [, , source] = ITEM.exec(line) ?? [];
    const item = source ? scalarIn(source) : null;
    // `- name: x` is a list of more than words.
    return item && item.value && (item.quote || !/:(?:\s|$)/.test(item.value)) ? { ...item, source: line } : null;
  });
  return items.every((item) => item !== null) ? items : null;
}

const linesOf = (front: string) => front.trimEnd().split("\n");

/** The fields in `front`, as `splitFile` gives it. Null: it isn't a list of fields, so it can only be changed as text. */
export function fieldsIn(front: string): Field[] | null {
  const lines = linesOf(front);
  const fields: Field[] = [];
  for (let at = 1; at < lines.length - 1; ) {
    if (/^\s*(?:#.*)?$/.test(lines[at]!)) {
      at += 1;
      continue;
    }
    const [, name, , source = ""] = FIELD.exec(lines[at]!) ?? [];
    if (!name || fields.some((field) => field.name === name)) return null;
    let to = at + 1;
    while (to < lines.length - 1 && /^(?:\s|-(?:\s|$)|$)/.test(lines[to]!)) to += 1;
    while (to > at + 1 && !lines[to - 1]!.trim()) to -= 1;
    const [kind, value] = read(name, source, lines.slice(at + 1, to));
    fields.push({ name, kind, value, from: at, to });
    at = to;
  }
  return fields;
}

function read(name: string, source: string, more: readonly string[]): [Field["kind"], Value] {
  const raw = [source, ...more].join("\n");
  if (/^[|>][-+]?[ \t]*$/.test(source)) {
    const indent = /^[ \t]*/.exec(more[0] ?? "")![0];
    return indent && more.every((line) => !line.trim() || line.startsWith(indent)) ? ["lines", more.map((line) => line.slice(indent.length)).join("\n")] : ["raw", raw];
  }
  const scalar = scalarIn(source, isBare(name));
  if (more.length) {
    const items = scalar && !scalar.value ? listLines(more) : null;
    return items ? ["list", items.map(({ value }) => value)] : ["raw", raw];
  }
  const items = isBare(name) ? null : inlineList(source);
  if (items) return ["list", items.items.map(({ value }) => value)];
  if (!scalar) return ["raw", raw];
  if (!scalar.value && !scalar.quote && LISTS.test(name)) return ["list", []];
  if (!scalar.quote && /^(?:true|false)$/.test(scalar.value)) return ["check", scalar.value === "true"];
  return [!scalar.quote && DATE.test(scalar.value) ? "date" : "text", scalar.value];
}

/** `front` with another value for `name`. Null: it can't be written so that it reads back as that. */
export function withField(front: string, name: string, value: Value): string | null {
  const field = fieldsIn(front)?.find((one) => one.name === name);
  if (!field || field.kind === "raw") return null;
  if (typeof value === "string" && field.kind !== "lines") value = value.trim();
  if (JSON.stringify(value) === JSON.stringify(field.value)) return front;
  const lines = linesOf(front);
  const [, , space = " ", source = ""] = FIELD.exec(lines[field.from]!)!;
  const more = lines.slice(field.from + 1, field.to);
  const line = (text: string, after = "") => `${name}:${text || after.trim() ? space : ""}${text}${text || !after ? after : after.trimStart()}`;
  let next: string[];
  if (Array.isArray(value)) {
    const old = more.length ? listLines(more)! : (inlineList(source)?.items ?? []);
    const model: Scalar = old[0] ?? { value: "", quote: "", after: "" };
    const sourceOf = (item: string) => old.find((one) => one.value === item)?.source;
    const fresh = (item: string) => written(item, { ...model, value: model.quote ? model.value : "a" }, !more.length);
    const { after } = more.length ? scalarIn(source)! : (inlineList(source) ?? scalarIn(source)!);
    if (more.length && value.length) next = [lines[field.from]!, ...value.map((item) => sourceOf(item) ?? `${ITEM.exec(more[0]!)![1]}${fresh(item)}`)];
    else next = [line(`[${value.map((item) => sourceOf(item) ?? fresh(item)).join(", ")}]`, after.trim() ? ` ${after.trim()}` : "")];
  } else if (field.kind === "lines") {
    const indent = /^[ \t]*/.exec(more[0]!)![0];
    next = [lines[field.from]!, ...String(value).trimEnd().split("\n").map((text) => (text.trim() ? indent + text : ""))];
  } else {
    const before = scalarIn(source, isBare(name))!;
    const text = isBare(name) && !before.quote ? String(value) : written(String(value), typeof value === "boolean" ? { ...before, value: "" } : before);
    next = [line(text, before.after)];
  }
  const result = put(front, field.from, field.to, next);
  const now = fieldsIn(result)?.find((one) => one.name === name);
  const same = now && splitFile(result).frontMatter === result && fieldsIn(result)!.length === fieldsIn(front)!.length;
  return same && String(now.value) === (field.kind === "lines" ? String(value).trimEnd() : String(value)) ? result : null;
}

function put(front: string, from: number, to: number, next: readonly string[]): string {
  const lines = front.split("\n");
  lines.splice(from, to - from, ...next);
  return lines.join("\n");
}

/** Without that field. Nothing at all once there is none. */
export function withoutField(front: string, name: string): string {
  const fields = fieldsIn(front)!;
  const { from, to } = fields.find((field) => field.name === name)!;
  const next = put(front, from, to, []);
  return linesOf(next).length > 2 ? next : "";
}

/** With an empty field at the end. Null: there is one with that name, or it can't be one. */
export function withNewField(front: string, name: string): string | null {
  if (!/^[A-Za-z_][\w.-]*$/.test(name) || !fieldsIn(front) || fieldsIn(front)!.some((field) => field.name === name)) return null;
  const end = linesOf(front).length - 1;
  return put(front, end, end, [`${name}:`]);
}

/** Whether `text` is front matter, and nothing after it. */
export const isFrontMatter = (text: string) => splitFile(text).frontMatter === text;
