// What the table toolbar does beyond Tiptap's own commands, and cells as a spreadsheet takes them.
import type { Node as PMNode, Slice } from "@tiptap/pm/model";
import { type EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { isInTable, selectedRect } from "@tiptap/pm/tables";

export type Align = "left" | "center" | "right";

/** That of the column with the caret, or of all that are selected. */
export function columnAlign(state: EditorState): Align | null {
  if (!isInTable(state)) return null;
  const { table, left, right } = selectedRect(state);
  const [first, ...others] = table.firstChild!.children.slice(left, right).map((cell) => cell.attrs.align as Align | null);
  return others.every((align) => align === first) ? (first ?? null) : null;
}

/** Markdown has one alignment for a whole column. */
export function alignColumns(tr: Transaction, state: EditorState, align: Align | null) {
  if (!isInTable(state)) return;
  const { map, tableStart, left, right } = selectedRect(state);
  for (const pos of map.cellsInRect({ left, right, top: 0, bottom: map.height })) tr.setNodeAttribute(tableStart + pos, "align", align);
}

/** The text of a cell, with a line for each of its own. */
const textOf = (cell: PMNode) =>
  cell
    .textBetween(0, cell.content.size, "\n", ({ type, attrs }) => {
      const raw = String(attrs.alt ?? attrs.raw ?? "");
      return type.name === "hardBreak" || /^<br\s*\/?>$/i.test(raw) ? "\n" : raw.startsWith("<") ? "" : raw; // another tag isn't text
    })
    .trim();

const NUMBER = /^[-+−]?[$€£]?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d*\.?\d+)\s?%?$/;
const numberIn = (text: string) => (NUMBER.test(text) ? Number(text.replace("−", "-").replace(/[^\d.-]/g, "")) : null);
const words = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Sort the rows below the header by the column with the caret, which stays in its cell. Rows with nothing there come last. */
export function sortRows(tr: Transaction, state: EditorState, descending: boolean) {
  if (!isInTable(state)) return;
  const { table, tableStart, left, top } = selectedRect(state);
  const head = table.firstChild!.firstChild?.type.name === "tableHeader" ? 1 : 0;
  const rows = table.children.slice(head).map((row, at) => ({ row, at: at + head, text: row.maybeChild(left) ? textOf(row.child(left)) : "" }));
  const numbers = rows.map(({ text }) => numberIn(text));
  const byNumber = rows.every(({ text }, i) => !text || numbers[i] !== null);
  const sorted = [...rows].sort((a, b) => {
    if (!a.text || !b.text) return Number(!a.text) - Number(!b.text);
    const order = byNumber ? numbers[a.at - head]! - numbers[b.at - head]! : words.compare(a.text, b.text);
    return descending ? -order : order;
  });
  if (sorted.every(({ at }, i) => at === i + head)) return;
  const startOf = (order: readonly PMNode[], index: number) => order.slice(0, index).reduce((at, row) => at + row.nodeSize, tableStart);
  const after = [...table.children.slice(0, head), ...sorted.map(({ row }) => row)];
  const inRow = state.selection.from - startOf(table.children, top);
  tr.replaceWith(startOf(table.children, head), startOf(table.children, table.childCount), after.slice(head));
  tr.setSelection(TextSelection.near(tr.doc.resolve(startOf(after, after.indexOf(table.child(top))) + inRow)));
}

/** Cells as text with tabs, as a spreadsheet has them. Null: it isn't just cells. */
export function cellsAsText({ content, openStart }: Slice): string | null {
  const first = content.firstChild;
  const rows = first?.type.name === "tableRow" ? content.content : content.childCount === 1 && first?.type.name === "table" && openStart <= 1 ? first.children : null;
  // Quotes keep a cell with more than one line in one cell.
  const written = (text: string) => (/["\t\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
  return rows && rows.map((row) => row.children.map((cell) => written(textOf(cell))).join("\t")).join("\n");
}
