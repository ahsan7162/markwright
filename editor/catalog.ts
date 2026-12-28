// The one list of insertable blocks. The toolbar's Insert menu, the `/` menu and
// the `+` gutter button all read it, so a block added here appears everywhere.
import type { Editor } from "@tiptap/core";
import { createCodec } from "../fidelity/document";
import { DOCUMENT_TEMPLATES, fillTemplate } from "../templates/documents";
import { freeNumber } from "./references";

/** Markdown → nodes through the repaired codec (Tiptap's own parse rejects empty list items such as `- `). */
export function markdownNodes(editor: Editor, markdown: string) {
  return createCodec(editor).parse(markdown).toJSON().content ?? [];
}

/** "Emoji" is that of the `:` menu, and the last three are those of a block's own menu. */
export type CatalogGroup = "Text" | "Lists" | "Advanced" | "Diagrams" | "Callouts" | "Components" | "Media" | "Templates" | "Recently used" | "Emoji" | "Block" | "Turn into" | "Turn the list into";

export interface CatalogItem {
  id: string;
  label: string;
  /** Short glyph shown beside the label; no icon font needed. */
  glyph: string;
  group: CatalogGroup;
  aliases: string[];
  hint?: string;
  /** "image" asks for a URL first; everything else runs immediately. */
  needs?: "url";
  run(editor: Editor, value?: string): void;
  /** What it puts in has a form to fill in. */
  edits?: boolean;
}

export const MERMAID_TEMPLATES: { id: string; label: string; code: string }[] = [
  { id: "flowchart", label: "Flowchart", code: "flowchart TD\n  A[Start] --> B{Ready?}\n  B -->|Yes| C[Ship it]\n  B -->|No| D[Fix]\n  D --> B" },
  { id: "sequence", label: "Sequence diagram", code: "sequenceDiagram\n  participant U as User\n  participant A as API\n  U->>A: Request\n  A-->>U: Response" },
  { id: "class", label: "Class diagram", code: "classDiagram\n  class Order {\n    +id: string\n    +total(): number\n  }\n  Customer \"1\" --> \"*\" Order" },
  { id: "state", label: "State diagram", code: "stateDiagram-v2\n  [*] --> Draft\n  Draft --> Review\n  Review --> Published\n  Published --> [*]" },
  { id: "er", label: "Entity relationship", code: "erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER ||--|{ LINE_ITEM : contains" },
  { id: "gantt", label: "Gantt chart", code: "gantt\n  title Plan\n  dateFormat YYYY-MM-DD\n  section Build\n  Design :a1, 2026-01-05, 5d\n  Build  :after a1, 10d" },
  { id: "pie", label: "Pie chart", code: "pie title Traffic\n  \"Search\" : 60\n  \"Direct\" : 30\n  \"Social\" : 10" },
  { id: "mindmap", label: "Mind map", code: "mindmap\n  root((Idea))\n    Goals\n    Risks\n    Next steps" },
];

export const CALLOUTS = [
  { id: "note", label: "Note", glyph: "ⓘ" },
  { id: "tip", label: "Tip", glyph: "✦" },
  { id: "important", label: "Important", glyph: "❢" },
  { id: "warning", label: "Warning", glyph: "⚠" },
  { id: "caution", label: "Caution", glyph: "⛔" },
] as const;

function insertCallout(editor: Editor, type: string) {
  // Same shape @tiptap/markdown parses `> [!NOTE]\n> text` into, so it round-trips.
  editor
    .chain()
    .focus()
    .insertContent({
      type: "blockquote",
      content: [{ type: "paragraph", content: [{ type: "text", text: `[!${type.toUpperCase()}]\nWrite here` }] }],
    })
    .run();
}

const heading = (level: 1 | 2 | 3 | 4 | 5 | 6): CatalogItem => ({
  id: `h${level}`,
  label: `Heading ${level}`,
  glyph: `H${level}`,
  group: "Text",
  aliases: [`h${level}`, "heading", "title"],
  hint: "#".repeat(level),
  run: (editor) => editor.chain().focus().setHeading({ level }).run(),
});

export const CATALOG: CatalogItem[] = [
  // Not just "plain": a `/plan` would be a slip of it.
  { id: "text", label: "Text", glyph: "¶", group: "Text", aliases: ["paragraph", "plain-text", "p"], run: (e) => e.chain().focus().setParagraph().run() },
  heading(1),
  heading(2),
  heading(3),
  heading(4),
  heading(5),
  heading(6),
  { id: "quote", label: "Quote", glyph: "❝", group: "Text", aliases: ["blockquote", "citation"], hint: ">", run: (e) => e.chain().focus().toggleBlockquote().run() },
  { id: "divider", label: "Divider", glyph: "—", group: "Text", aliases: ["hr", "rule", "separator", "line"], hint: "---", run: (e) => e.chain().focus().setHorizontalRule().run() },
  { id: "bullet", label: "Bulleted list", glyph: "•", group: "Lists", aliases: ["ul", "unordered", "list"], hint: "-", run: (e) => e.chain().focus().toggleBulletList().run() },
  { id: "numbered", label: "Numbered list", glyph: "1.", group: "Lists", aliases: ["ol", "ordered"], hint: "1.", run: (e) => e.chain().focus().toggleOrderedList().run() },
  { id: "checklist", label: "Checklist", glyph: "☑", group: "Lists", aliases: ["todo", "task", "checkbox"], hint: "[ ]", run: (e) => e.chain().focus().toggleTaskList().run() },
  { id: "table", label: "Table", glyph: "⊞", group: "Advanced", aliases: ["grid", "columns", "rows"], run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  {
    id: "footnote",
    label: "Footnote",
    glyph: "¹",
    group: "Advanced",
    aliases: ["note-below", "reference", "citation-note"],
    hint: "[^1]",
    edits: true,
    run: (e) => {
      const name = `[^${freeNumber(e.state)}]`;
      e.chain()
        .focus()
        .insertContent({ type: "rawTextInline", attrs: { kind: "reference", raw: name } })
        .command(({ tr }) => !!tr.insert(tr.doc.content.size, e.schema.nodes.rawTextBlock!.create({ kind: "footnote", raw: `${name}: Note` })))
        .run();
    },
  },
  { id: "formula", label: "Formula", glyph: "∑", group: "Advanced", aliases: ["math", "latex", "equation", "katex"], hint: "$$", edits: true, run: (e) => e.chain().focus().insertContent({ type: "rawTextBlock", attrs: { kind: "math", raw: "$$\nE = mc^2\n$$" } }).run() },
  { id: "code", label: "Code block", glyph: "</>", group: "Advanced", aliases: ["snippet", "pre", "fence"], hint: "```", run: (e) => e.chain().focus().setCodeBlock().run() },
  ...MERMAID_TEMPLATES.map<CatalogItem>((template) => ({
    id: `mermaid-${template.id}`,
    label: template.label,
    glyph: "◇",
    group: "Diagrams",
    aliases: ["mermaid", "diagram", "chart", "graph", template.id],
    run: (e) => e.chain().focus().insertContent({ type: "codeBlock", attrs: { language: "mermaid" }, content: [{ type: "text", text: template.code }] }).run(),
  })),
  ...CALLOUTS.map<CatalogItem>((callout) => ({
    id: `callout-${callout.id}`,
    label: `${callout.label} callout`,
    glyph: callout.glyph,
    group: "Callouts",
    aliases: ["callout", "alert", "admonition", callout.id],
    run: (e) => insertCallout(e, callout.id),
  })),
  {
    id: "image",
    label: "Image",
    glyph: "▣",
    group: "Media",
    aliases: ["img", "picture", "photo"],
    needs: "url",
    run: (e, url) => {
      if (url) e.chain().focus().setImage({ src: url, alt: "" }).run();
    },
  },
  // Fields work only at the top of a file, so a template with fields is only offered for an empty one.
  ...DOCUMENT_TEMPLATES.filter(({ frontMatter }) => !frontMatter).map<CatalogItem>((template) => ({
    id: `template-${template.id}`,
    label: template.label,
    glyph: "▤",
    group: "Templates",
    aliases: ["template", template.id],
    hint: "template",
    run: (e) => e.chain().focus().insertContent(markdownNodes(e, fillTemplate(template.markdown))).run(),
  })),
];

export const GROUP_ORDER: CatalogGroup[] = ["Text", "Lists", "Advanced", "Diagrams", "Callouts", "Components", "Media", "Templates"];

/**
 * What a slip of the fingers may have left of a word: less than half of the letters left out ("tbl"), two swapped ("tabel"), and in a
 * longer one also a wrong one ("tavle") or one too many ("tables"). Not more, so that a `/tmp` or `/test` stays one.
 */
function slipsOf(q: string): RegExp {
  const slips = [`(?=.{0,${q.length * 2 - 1}}$)${[...q].join(".*")}`];
  for (let i = 0; i < q.length; i += 1) {
    const [before, letter, after] = [q.slice(0, i), q[i]!, q.slice(i + 1)];
    if (after) slips.push(before + after[0] + letter + after.slice(1));
    if (i && q.length > 4) slips.push(`${before}${after}$`, ...(after ? [`${before}.${after}`] : []));
  }
  return new RegExp(`^(?:${slips.join("|")})`);
}

/** How well a block fits: it is called just `q`, a word of it starts so, has it inside, or is it with a slip. */
const [CALLED, STARTS, INSIDE, SLIP, NOT] = [0, 1, 2, 3, 4];

/**
 * The blocks for what was typed after the "/" (letters, digits and "-"), the best group first, and before them those
 * of `recent` that fit best. Those with a slip only when there are no others. Nothing typed: all of them.
 */
export function filterCatalog(query: string, recent: readonly string[] = [], more: readonly CatalogItem[] = []): CatalogItem[] {
  const all = [...CATALOG, ...more];
  const q = query.toLowerCase();
  const slips = q.length > 2 ? slipsOf(q) : null;
  const fit = new Map(
    all.map((item) => {
      const words = [...item.label.toLowerCase().split(/\W+/), ...item.aliases];
      const how = !q || words.includes(q) ? CALLED : words.some((word) => word.startsWith(q)) ? STARTS : words.some((word) => word.includes(q)) ? INSIDE : slips && words.some((word) => slips.test(word)) ? SLIP : NOT;
      return [item, how] as const;
    }),
  );
  const best = Math.min(...fit.values());
  const found = all.filter((item) => fit.get(item)! < (best === SLIP ? NOT : SLIP));
  const first = recent.flatMap((id) => found.find((item) => item.id === id && fit.get(item) === best) ?? []);
  const order = (group: CatalogGroup) => Math.min(...found.filter((item) => item.group === group).map((item) => fit.get(item)!)) * GROUP_ORDER.length + GROUP_ORDER.indexOf(group);
  // The whole list stays whole.
  const rest = (q ? found.filter((item) => !first.includes(item)) : found).sort((a, b) => order(a.group) - order(b.group) || fit.get(a)! - fit.get(b)!);
  return [...first.map((item) => ({ ...item, group: "Recently used" as const })), ...rest];
}

/** Whether a block was found by a slip only. */
export const isGuess = (item: CatalogItem, query: string) => ![item.label, ...item.aliases].some((word) => word.toLowerCase().includes(query.toLowerCase()));
