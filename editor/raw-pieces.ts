// The pieces of a file that the document keeps as their source text (nodes/raw-text.ts): the form
// to change one. What comes out of the form has to read back as the same kind
// of piece, or it isn't taken.
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { Token } from "marked";
import { componentPairs, tagsIn } from "./components";
import { createMarked, definitionLabel, referenceLabel, referenceText } from "./marked";
import { mdxSchemas, readMdxInline, type Tag } from "./mdx";
import type { RawKind } from "./nodes/raw-text";
import { definedAs, timesUsed } from "./references";
import { definitionOf, noteText } from "./shown-text";

const marked = createMarked();
const mdx = createMarked({ mdx: true });

/** Whether `raw` is still one piece of this kind, with this name. */
function reads(kind: RawKind, raw: string, label: string | null): boolean {
  const lexer = new marked.Lexer();
  if (kind === "reference") {
    lexer.tokens.links[label!] = { href: "", title: undefined };
    const tokens = lexer.inlineTokens(raw);
    return tokens.length === 1 && tokens[0]!.type === "rawTextInline" && tokens[0]!.raw === raw && referenceLabel(raw) === label;
  }
  const tokens = lexer.lex(raw);
  const [token] = tokens as (Token & { kind?: RawKind; text?: string })[];
  return tokens.length === 1 && token!.type === "rawTextBlock" && token!.kind === kind && token!.text === raw && (kind === "math" || definitionLabel(raw) === label);
}

export interface PieceForm {
  title: string;
  fields: { label: string; value: string; lines?: boolean; help?: string }[];
  /** Where it leads. */
  href?: string;
  /** Put what the fields have now in the document. A text: why that can't be. */
  apply(tr: Transaction, values: readonly string[]): string | null;
}

const MATH = /^( {0,3}\$\$[ \t]*\n?)([\s\S]*?)(\n?[ \t]*\$\$[ \t]*)$/;
const CANT = "Markdown would read that differently. Try it without the last change.";

const swap = (tr: Transaction, at: number, node: PMNode, raw: string) => void (raw === node.attrs.raw || tr.setNodeMarkup(at, undefined, { ...node.attrs, raw }));

function noteForm(node: PMNode, at: number): PieceForm {
  const raw = String(node.attrs.raw);
  const label = definitionLabel(raw)!;
  const before = /^ {0,3}\[\^[^\]]+\]:[ \t]*/.exec(raw)![0];
  const value = noteText(raw);
  return {
    title: `Footnote ${label.slice(1)}`,
    fields: [{ label: "Text of the note", value, lines: true }],
    apply(tr, [text]) {
      if (text === value) return null;
      const next = `${before.trimEnd()} ${text!.trim().replace(/\n(?=[^\n])/g, "\n    ")}`.trimEnd();
      if (!reads("footnote", next, label)) return CANT;
      swap(tr, at, node, next);
      return null;
    },
  };
}

/** Change where a name leads, for all that use it. */
function setAddress(tr: Transaction, at: number, node: PMNode, address: string): string | null {
  const { before, href, after } = definitionOf(node.attrs.raw)!;
  if (address === href) return null;
  const next = `${before}${/[\s<>]|^$/.test(address) ? `<${address}>` : address}${after}`;
  if (!reads("definition", next, definitionLabel(node.attrs.raw))) return CANT;
  swap(tr, at, node, next);
  return null;
}

/** Whether `raw` is still one piece of MDX, on lines of its own or in a text. */
function readsAsCode(node: PMNode, raw: string): boolean {
  if (node.isInline) return readMdxInline(raw) === raw;
  const tokens = new mdx.Lexer().lex(raw) as (Token & { kind?: RawKind; text?: string })[];
  const [token] = tokens;
  return tokens.length === 1 && token!.type === "rawTextBlock" && token!.kind === node.attrs.kind && token!.text === raw;
}
const CANT_CODE = "MDX would read that differently. Look for a quote or a bracket that isn't closed.";

function codeForm(node: PMNode, at: number): PieceForm {
  const value = String(node.attrs.raw);
  return {
    title: "Code",
    fields: [{ label: "Code (never runs here)", value, lines: true }],
    apply(tr, [text]) {
      const next = text!.trim();
      if (text === value) return null;
      if (!next || !readsAsCode(node, next)) return CANT_CODE;
      swap(tr, at, node, next);
      return null;
    },
  };
}

/** `value` as MDX has it after the `=`. It knows no `\"`. */
const quoted = (value: string) => (!value.includes('"') ? `"${value}"` : !value.includes("'") ? `'${value}'` : `{${JSON.stringify(value)}}`);

function componentForm(node: PMNode, at: number): PieceForm | null {
  const raw = String(node.attrs.raw);
  const tags = tagsIn(raw).filter((part): part is Tag => typeof part !== "string" && !part.closes);
  const [first] = tags;
  if (!first) return null;
  const settings = tags.flatMap((tag) => tag.settings.map((setting) => ({ tag, setting, now: setting.kind === null ? "true" : setting.value })));
  // One new one has a clear place only if there is one tag.
  const more = tags.length === 1 ? [{ label: "Add a setting", value: "", help: settings.length ? "Such as title=\"Read this\". To remove one, empty it." : "Such as title=\"Read this\"." }] : [];
  if (!settings.length && !more.length) return null;
  return {
    title: first.name || "Group",
    fields: [...settings.map(({ tag, setting, now }) => ({ label: `${tags.length > 1 ? `${tag.name}: ` : ""}${setting.name || "code"}${setting.kind === "code" ? " {code}" : ""}`, value: now, lines: now.includes("\n") })), ...more],
    apply(tr, values) {
      let next = raw;
      const added = more.length ? values.at(-1)!.trim() : "";
      if (added) next = `${next.slice(0, first.settingsEnd)} ${added}${next.slice(first.settingsEnd)}`;
      for (const [index, { setting, now }] of [...settings.entries()].reverse()) {
        const value = values[index]!;
        if (value === now) continue;
        const { name, kind, from, to } = setting;
        const text = kind === "text" ? `${name}=${quoted(value)}` : name ? `${name}={${value}}` : `{${value}}`;
        next = value.trim() ? next.slice(0, from) + text + next.slice(to) : next.slice(0, from).trimEnd() + next.slice(to);
      }
      if (next === raw) return null;
      const names = (text: string) => tagsIn(text).map((part) => (typeof part === "string" ? part : `${part.closes}${part.alone}${part.name}`)).join("\n");
      if (!readsAsCode(node, next) || names(next) !== names(raw)) return CANT_CODE;
      swap(tr, at, node, next);
      return null;
    },
  };
}

/** The form for the piece at `at`. Null: there is none to change here. */
export function pieceForm(state: EditorState, at: number): PieceForm | null {
  const node = state.doc.nodeAt(at);
  const { kind, raw } = (node?.attrs ?? {}) as { kind?: RawKind; raw?: string };
  if (!node || !raw) return null;
  if (kind === "code") return codeForm(node, at);
  if (kind === "tag") {
    const pair = componentPairs(state).find(({ close }) => close === at);
    return pair ? componentForm(state.doc.nodeAt(pair.open)!, pair.open) : componentForm(node, at);
  }
  if (node.type.name === "rawHtmlInline") return !mdxSchemas.has(state.schema) ? null : raw.startsWith("{") ? codeForm(node, at) : componentForm(node, at);
  if (kind === "math") {
    const [, start, value, end] = MATH.exec(raw) ?? [];
    if (value === undefined) return null;
    return {
      title: "Formula",
      fields: [{ label: "LaTeX", value, lines: true }],
      apply(tr, [text]) {
        if (text === value) return null;
        // Lines of its own for both signs, once there is more than one.
        const own = text!.includes("\n") && !start!.includes("\n");
        const next = own ? `$$\n${text!.trim()}\n$$` : `${start}${text!.replace(/^\n+|\s+$/g, "")}${end}`;
        if (!reads("math", next, null)) return text!.trim() ? CANT : "Type a formula, or press Esc.";
        swap(tr, at, node, next);
        return null;
      },
    };
  }
  if (kind === "footnote") return noteForm(node, at);
  if (kind === "definition") {
    const definition = definitionOf(raw);
    const used = timesUsed(state, definitionLabel(raw)!);
    return definition && { title: `Where [${raw.slice(raw.indexOf("[") + 1, raw.indexOf("]:"))}] goes`, href: definition.href, fields: [{ label: "Address", value: definition.href, help: `Used ${used === 1 ? "once" : `${used} times`} in this file.` }], apply: (tr, [address]) => setAddress(tr, at, node, address!.trim()) };
  }
  if (kind !== "reference") return null;

  const label = referenceLabel(raw)!;
  const place = definedAs(state, label);
  const target = place && state.doc.nodeAt(place.at);
  if (label.startsWith("^")) return target ? noteForm(target, place.at) : null;
  const definition = target && definitionOf(target.attrs.raw);
  const text = referenceText(raw)!;
  const image = raw.startsWith("!");
  const name = raw.slice(raw.lastIndexOf("[") + 1, -1) || text;
  const used = timesUsed(state, label);
  return {
    title: image ? "Image" : "Link",
    href: definition?.href,
    fields: [{ label: image ? "Description" : "Text", value: text }, ...(definition ? [{ label: "Address", value: definition.href, help: used > 1 ? `Used ${used} times in this file. All of them change.` : undefined }] : [])],
    apply(tr, [next, address]) {
      if (next !== text) {
        const written = `${image ? "!" : ""}[${next!.trim()}][${name}]`;
        if (!next!.trim() || !reads("reference", written, label)) return next!.trim() ? CANT : "Type a text for it.";
        swap(tr, at, node, written);
      }
      return definition ? setAddress(tr, place!.at, target!, address!.trim()) : null;
    },
  };
}
