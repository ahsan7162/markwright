// What is pasted, as Markdown can hold it. Web pages, documents and spreadsheets put their looks on
// the clipboard, too: some of it can't be saved, and the rest is noise in the file.
import { combineTransactionSteps, Extension, getChangedRanges } from "@tiptap/core";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, TextSelection, type Transaction } from "@tiptap/pm/state";
import { handlePaste as pasteCells, isInTable, TableMap } from "@tiptap/pm/tables";
import type { EditorView } from "@tiptap/pm/view";
import { isList } from "./blocks";

const HEADINGS = "h1,h2,h3,h4,h5,h6";
const BLOCKS = `${HEADINGS},p,div,ul,ol,dl,table,pre,blockquote,hr,figure,section,article`;
const NOISE = "style,script,meta,title,svg,button,[aria-hidden=true],.Apple-interchange-newline,img[src^='data:'],img[src^='file:'],img[src^='blob:']";
const KEPT = /^(?:href|src|alt|style|align|colspan|rowspan|start|data-type|data-checked)$/;

const find = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll<HTMLElement>(selector));

/** An address that a Markdown link can hold: a space or a bracket without its other half would end it. */
function linkable(address: string): string {
  let open = 0;
  const paired = Array.from(address).every((sign) => (open += sign === "(" ? 1 : sign === ")" ? -1 : 0) >= 0) && !open;
  const whole = address.trim().replace(/\s/g, "%20");
  return paired ? whole : whole.replace(/\(/g, "%28").replace(/\)/g, "%29");
}

/** The block right before or after `node`, if there is nothing else in between. */
function besideBlock(node: Node, way: "previousSibling" | "nextSibling"): boolean {
  let at = node[way];
  while (at && !(at instanceof Element) && !(at instanceof Text && at.data.trim())) at = at[way];
  return at instanceof Element && at.matches(BLOCKS);
}

/** Only its text and its language. */
function cleanCode(pre: Element) {
  const codes = pre.querySelectorAll("code");
  const source = codes.length === 1 ? codes[0]! : pre;
  source.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  find(source, "div,p,li,tr").reverse().forEach((line) => line.textContent!.endsWith("\n") || line.append("\n"));
  const language = /\b(?:language|lang|highlight-source)-([\w+#.-]+)/.exec([source, pre, pre.parentElement].map((element) => element?.className).join(" "))?.[1];
  const code = document.createElement("code");
  code.textContent = source.textContent!.replace(/\n+$/, "");
  if (language) code.className = `language-${language}`;
  pre.replaceChildren(code);
}

/** Checkboxes of a web page or of Google Docs. Items without one get a list of their own, as Markdown has it. */
function cleanTasks(root: DocumentFragment) {
  for (const item of find(root, "li")) {
    const box = find(item, "input[type=checkbox]").find((input) => input.closest("li") === item);
    if (!box && item.getAttribute("role") !== "checkbox") continue;
    item.dataset.type = "taskItem";
    item.dataset.checked = String(box ? box.hasAttribute("checked") : item.getAttribute("aria-checked") === "true");
    box?.remove();
  }
  for (const list of find(root, "ul,ol")) {
    const isTask = (child: Element) => child.matches("[data-type=taskItem]");
    const items = Array.from(list.children);
    if (!items.some(isTask)) continue;
    let [part, tasks]: [Element | null, boolean] = [null, false];
    for (const item of items) {
      if (!part || (item.matches("li") && isTask(item) !== tasks)) {
        tasks = isTask(item);
        part = tasks ? document.createElement("ul") : (list.cloneNode() as Element);
        if (tasks) part.setAttribute("data-type", "taskList");
        list.before(part);
      }
      part.append(item);
    }
    list.remove();
  }
}

export function cleanHtml(html: string): string {
  if (html.includes("data-pm-slice")) return html; // from here, so it is exact, or from another editor of this kind
  const template = document.createElement("template"); // runs and loads nothing
  template.innerHTML = html;
  const root = template.content;
  const all = (selector: string) => find(root, selector);
  // A formula is there twice, as signs and as its source.
  all("math annotation").forEach((source) => source.closest("math")!.replaceWith(source.textContent!));
  all("button").forEach((button) => button.closest(HEADINGS) && button.replaceWith(...Array.from(button.childNodes))); // a heading that opens
  all(NOISE).forEach((element) => element.remove());
  for (const image of all("img:not([alt])")) image.setAttribute("alt", "");
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const text = texts.currentNode as Text;
    text.data = text.data.replace(/\u00a0/g, " ").replace(/[\u200b\ufeff]/g, "");
  }
  all("pre").forEach(cleanCode);
  // All that code can have is a link, on the whole of it.
  for (const element of all("code *")) if (!element.matches("a") || element.textContent !== element.closest("code")!.textContent) element.replaceWith(...Array.from(element.childNodes));
  // The sign beside a heading that links to it.
  for (const link of all("a")) if (link.closest(HEADINGS) && /^[\s#¶§🔗]*$/u.test(link.textContent!) && !link.querySelector("img")) link.remove();
  for (const link of all("a[href^='https://www.google.com/url?']")) {
    const { searchParams } = new URL(link.getAttribute("href")!);
    const address = searchParams.get("q") ?? searchParams.get("url");
    if (address) link.setAttribute("href", address);
  }
  for (const name of ["href", "src"]) for (const element of all(`[${name}]`)) element.setAttribute(name, linkable(element.getAttribute(name)!));
  // Google Docs has lists that start further in. Without an item above it, that list is one of its own.
  for (const list of all("ul,ol")) {
    const outer = list.parentElement;
    if (!outer?.matches("ul,ol") || outer.firstElementChild !== list) continue;
    outer.before(list);
    if (!outer.children.length) outer.remove();
  }
  cleanTasks(root);
  for (const table of all("table")) {
    // One cell is just its text, and a table around tables is there for the layout.
    const cells = all("td,th").filter((cell) => cell.closest("table") === table);
    if (cells.length > 1 && !table.querySelector("table")) continue;
    table.replaceWith(
      ...cells.map((cell) => {
        const block = document.createElement("div");
        block.append(...Array.from(cell.childNodes));
        return block;
      }),
    );
  }
  // Headings and header cells are bold by themselves.
  for (const heading of [...all(HEADINGS), ...all("table").flatMap((table) => Array.from((table as HTMLTableElement).rows[0]?.cells ?? []))]) {
    for (const element of [heading, ...find(heading, "*")]) {
      element.style?.removeProperty("font-weight");
      if (element.matches("b,strong")) element.replaceWith(...Array.from(element.childNodes));
    }
  }
  for (const br of all("br")) if (besideBlock(br, "previousSibling") || besideBlock(br, "nextSibling")) br.remove();
  for (const block of all(`p,div,pre,${HEADINGS}`)) if (!block.textContent!.trim() && !block.querySelector("img,hr,td,th,li")) block.remove();
  for (const element of all("*")) {
    for (const name of element.getAttributeNames()) if (!KEPT.test(name) && !(name === "class" && element.matches("pre > code"))) element.removeAttribute(name);
  }
  // Markdown has no other way to write these, and 10² isn't 102.
  for (const element of all("sup,sub")) {
    const tag = (raw: string) => {
      const code = document.createElement("code");
      code.setAttribute("data-bbmd-raw-html-inline", raw);
      return code;
    };
    const name = element.localName;
    if (element.textContent!.trim()) element.replaceWith(tag(`<${name}>`), ...Array.from(element.childNodes), tag(`</${name}>`));
  }
  return template.innerHTML;
}

const isParagraph = (node: PMNode) => node.type.name === "paragraph";

/** Its lines as paragraphs, which is all that a cell can hold. */
function linesOf(content: Fragment): PMNode[] {
  const lines: PMNode[] = [];
  content.descendants((node) => {
    const { paragraph } = node.type.schema.nodes;
    const source = node.type.spec.code ? node.textContent : node.isBlock && node.isLeaf ? String(node.attrs.raw ?? "") : null;
    const marks = node.type.spec.code ? [node.type.schema.marks.code!.create()] : [];
    if (source !== null) for (const line of source.split("\n")) if (line.trim()) lines.push(paragraph!.create(null, node.type.schema.text(line, marks)));
    if (source === null && node.isTextblock && node.childCount) lines.push(isParagraph(node) ? node : paragraph!.create(null, node.content));
    return !node.isTextblock;
  });
  return lines;
}

/** A table as Markdown has it: one header row, no merged cells, and an alignment for each column. `aligned`: those it had. */
function tidyTable(table: PMNode, flat: boolean, aligned: unknown[] = []): PMNode {
  const { tableHeader, tableCell, paragraph } = table.type.schema.nodes;
  const { width, map } = TableMap.get(table);
  const seen = new Set([0]); // 0: no cell there
  const rows = table.children.map((_, row) => map.slice(row * width, (row + 1) * width).map((pos) => (seen.has(pos) ? null : (seen.add(pos), table.nodeAt(pos)))));
  // A cell can say that it is wider than the table.
  const columns = map.slice(0, width).flatMap((_, column) => (rows.some((row) => row[column]) ? [column] : []));
  // That of the numbers in it, else that of its header.
  const alignment = (column: number) => {
    const [first, ...others] = rows.slice(1).flatMap((row) => (row[column]?.textContent ? [row[column].attrs.align as unknown] : []));
    return others.every((align) => align === first) ? (first ?? rows[0]![column]?.attrs.align) : null;
  };
  const aligns = columns.map((column) => (column < aligned.length ? aligned[column] : alignment(column)));
  const tidy = rows.map((row, i) =>
    table.child(i).copy(
      Fragment.from(
        columns.map((column, at) => {
          const cell = row[column];
          const lines = cell && (!flat || cell.children.every(isParagraph)) ? cell.children : linesOf(cell?.content ?? Fragment.empty);
          return (i ? tableCell! : tableHeader!).create({ align: aligns[at] }, lines.length ? lines : paragraph!.create());
        }),
      ),
    ),
  );
  return table.copy(Fragment.from(tidy));
}

function tidyTables(content: Fragment, flat: boolean): Fragment {
  const nodes: PMNode[] = [];
  content.forEach((node) => void nodes.push(node.type.name === "table" ? tidyTable(node, flat) : node.isLeaf || node.isTextblock ? node : node.copy(tidyTables(node.content, flat))));
  return Fragment.from(nodes);
}

/** How far a slice is open on one side: its text joins the text there. Not code of several lines, which stays a block. */
function openTo({ content }: Slice, open: number, side: "firstChild" | "lastChild"): number {
  let node = content[side];
  for (let depth = 0; depth < open; depth += 1, node = node![side]) if (node!.type.spec.code && node!.textContent.includes("\n")) return depth;
  return open;
}

/** Cells of a spreadsheet that came as text: the same number of tabs in every line. A line of code can start with one. */
function cellsIn(text: string): string[][] | null {
  const rows = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n").map((line) => line.split("\t"));
  const isTable = rows.length > 1 && rows[0]!.length > 1 && rows.every((row) => row.length === rows[0]!.length) && rows.some((row) => row[0]);
  return isTable ? rows : null;
}

const URL_ONLY = /^https?:\/\/\S+$/i;

const asPaste = (tr: Transaction) => tr.scrollIntoView().setMeta("paste", true).setMeta("uiEvent", "paste");

/** Paste into the table with the caret: cells over its cells, anything else as lines in one. */
function pasteInTable(view: EditorView, event: ClipboardEvent, slice: Slice): true {
  const { $from } = view.state.selection;
  let depth = $from.depth;
  while ($from.node(depth).type.name !== "table") depth -= 1;
  const [start, before] = [$from.start(depth), $from.node(depth)];
  // The cells come with a header of their own.
  const dispatch = (tr: Transaction) => {
    const table = tr.doc.nodeAt(start - 1)!;
    const tidy = tidyTable(table, false, before.firstChild!.children.map((cell) => cell.attrs.align));
    table.descendants((cell, pos) => {
      const now = tidy.nodeAt(pos)!;
      if (cell.type !== now.type || cell.attrs.align !== now.attrs.align) tr.setNodeMarkup(start + pos, now.type, now.attrs);
      return cell.type.name === "tableRow";
    });
    view.dispatch(asPaste(tr));
  };
  const { content } = slice;
  const fits = content.firstChild?.isInline || (content.childCount === 1 && content.firstChild!.type.name === "table");
  const lines = fits ? slice : new Slice(Fragment.from(linesOf(content)), 1, 1);
  if (lines.content.childCount && !pasteCells({ state: view.state, dispatch } as EditorView, event, lines)) {
    view.dispatch(asPaste(view.state.tr.replaceSelection(lines)));
  }
  return true;
}

/** Two lists of a kind right after each other are one list in Markdown, so what was pasted joins the lists around it. */
function joinLists(before: EditorState, { doc, tr }: EditorState, transactions: readonly Transaction[]): Transaction | null {
  const joins = new Set<number>();
  for (const { newRange } of getChangedRanges(combineTransactionSteps(before.doc, [...transactions]))) {
    doc.nodesBetween(Math.max(0, newRange.from - 1), Math.min(doc.content.size, newRange.to + 1), (node, pos, parent, index) => {
      const above = parent?.maybeChild(index - 1);
      const markers = new Set([above, node].flatMap((list) => list?.attrs.marker ?? [])); // none yet: the one of the file
      if (isList(node) && above?.type === node.type && markers.size < 2) joins.add(pos);
    });
  }
  Array.from(joins)
    .sort((a, b) => b - a)
    .forEach((pos) => tr.join(pos));
  return tr.docChanged ? tr : null;
}

export const SmartPaste = Extension.create({
  name: "smartPaste",
  priority: 1001, // before links, tables and code blocks
  addProseMirrorPlugins() {
    const { editor } = this;
    let plain = false; // ⇧⌘V: the text as it is
    return [
      new Plugin({
        appendTransaction: (transactions, before, after) =>
          transactions.some((tr) => tr.docChanged && ["paste", "drop"].includes(tr.getMeta("uiEvent"))) ? joinLists(before, after, transactions) : null,
        props: {
          transformPastedHTML(html) {
            plain = false;
            return cleanHtml(html);
          },
          clipboardTextParser(text, _context, asPlain, view) {
            plain = asPlain;
            const rows = plain ? null : cellsIn(text);
            if (!rows) return null as unknown as Slice; // the default
            const { table, tableRow, tableCell, paragraph } = view.state.schema.nodes;
            const cell = (words: string) => tableCell!.create(null, paragraph!.create(null, words.trim() ? view.state.schema.text(words.trim()) : null));
            return new Slice(Fragment.from(table!.create(null, rows.map((row) => tableRow!.create(null, row.map(cell))))), 0, 0);
          },
          transformPasted(slice, view) {
            const { content, openStart, openEnd } = slice;
            // Cells selected in a table come as rows only.
            if (content.firstChild?.type.name === "tableRow") return new Slice(tidyTables(Fragment.from(view.state.schema.nodes.table!.create(null, content)), true), 0, 0);
            // Text copied from inside a cell is open down to that cell, and has to stay so.
            return new Slice(tidyTables(content, Math.max(openStart, openEnd) <= 2), openTo(slice, openStart, "firstChild"), openTo(slice, openEnd, "lastChild"));
          },
          handlePaste(view, event, slice) {
            const { selection, doc } = view.state;
            if (selection.$from.parent.type.spec.code) return false;
            const url = event.clipboardData?.getData("text/plain").trim() ?? "";
            if (!plain && URL_ONLY.test(url) && selection instanceof TextSelection && !selection.empty && !URL_ONLY.test(doc.textBetween(selection.from, selection.to))) {
              return editor.commands.setMark("link", { href: linkable(url), title: null, written: null });
            }
            return isInTable(view.state) && pasteInTable(view, event, slice);
          },
        },
      }),
    ];
  },
});
