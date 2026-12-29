// A list of objects as a table: a row for each, and a column for each key any of them has. What is sorted and filtered
// here is only how it is shown. The file changes with an edit, and then only at that value.
import { ruleOf, type Query } from "../../editor/query";
import { useCallback, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Node } from "jsonc-parser";
import { experimental_copyToClipboard as copyToClipboard } from "@get-bb/plugin-sdk/app";
import type { IconName } from "../../editor/icons";
import { Tool } from "../../editor/Tool";
import { MAX_QUOTE } from "../../opener/Notes";
import type { EditorProps } from "../editor";
import { Bar, Divider, FindReplace } from "../kit/bar";
import { isSet, passes, type Filter } from "../kit/filter";
import { Filters } from "../kit/Filters";
import { boxOf, Grid, oneCell, toTsv, type GridCell, type GridColumn, type Range } from "../kit/Grid";
import { useMoreTools } from "../kit/finder";
import { Dialog, Drop, Menu, type At, type Entry } from "../kit/popup";
import { copyOf, existing, freeKey, fresh, insertAt, isBranch, keyOf, layout, rearrange, setKey, setValue, sourceOf, sourceOfTyped, styleOf, together, valueOf, type Edit } from "./edit";
import { jsonPath, placeText, stepsOf, type Step } from "./path";
import { nodeAt, type JsonState } from "./state";
import { compareValues, fieldOf, plural } from "./Tree";
import type { Doc } from "./doc";

/** Letters of a cell that are drawn. */
const SHOWN = 200;
/** Matches that are kept to go to. */

const isRows = (node: Node) => node.type === "array" && node.children!.every(({ type }) => type === "object");

/** The lists that can be a table, those with the most rows first. */
export function tablesIn(root: Node | undefined): Node[] {
  const found: Node[] = [];
  const visit = (node: Node) => {
    if (!isBranch(node)) return;
    if (node.children!.length && isRows(node)) found.push(node);
    for (const item of node.children!) visit(valueOf(item));
  };
  if (root) visit(root);
  return found.sort((a, b) => b.children!.length - a.children!.length || a.offset - b.offset);
}
export function hasTable(root: Node | undefined): boolean {
  if (!root || !isBranch(root)) return false;
  return (root.children!.length > 0 && isRows(root)) || root.children!.some((item) => hasTable(valueOf(item)));
}

/** The text of a cell, to copy it and to compare it. */
const textOf = (doc: Doc, value: Node | undefined): string | null =>
  !value || value.type === "null" ? null : value.type === "string" ? (value.value as string) : isBranch(value) ? layout(sourceOf(doc, value), { ...styleOf(doc), minified: true }) : sourceOf(doc, value);

function shown(doc: Doc, value: Node | undefined): GridCell {
  if (!value) return { text: "", look: "missing" };
  if (value.type === "null") return { text: "null", look: "nothing" };
  if (value.type === "string") return { text: (value.value as string).slice(0, SHOWN).replace(/\s/g, " ") };
  if (!isBranch(value)) return { text: sourceOf(doc, value).slice(0, SHOWN), look: value.type === "number" ? "number" : "boolean" };
  const [first, count] = [value.type === "array" ? "[" : "{", value.children!.length];
  return { text: count ? `${plural(count, value.type === "array" ? "item" : "key")}  ${doc.text.slice(value.offset, value.offset + Math.min(value.length, SHOWN)).replace(/\s+/g, " ")}` : first === "[" ? "[]" : "{}", look: "nested", link: "Open it in the tree" };
}

/** How wide a column is, from its name and its first rows. */
function widthOf(name: string, rows: readonly Node[]): number {
  let most = name.length + 6;
  for (const row of rows.slice(0, 40)) {
    const value = fieldOf(row, name);
    if (value) most = Math.max(most, isBranch(value) ? 24 : value.type === "string" ? value.value.length : value.length);
  }
  return Math.round(Math.min(320, Math.max(70, most * 7.2 + 24)));
}

const HOLDS: Partial<Record<Node["type"], IconName>> = { string: "letters", number: "number", boolean: "boolean", object: "json", array: "bullet" };
/** Only where all of the first rows hold the same. */
function iconOf(name: string, rows: readonly Node[]): IconName | undefined {
  const types = new Set(rows.slice(0, 40).map((row) => fieldOf(row, name)?.type));
  for (const nothing of [undefined, "null"] as const) types.delete(nothing);
  return types.size === 1 ? HOLDS[[...types][0]!] : undefined;
}

/** Text from a spreadsheet, or from a CSV file with tabs. */
export function cellsOf(text: string): string[][] {
  const rows: string[][] = [[]];
  for (const [, quoted, plain, end] of text.replace(/\r\n?/g, "\n").replace(/\n$/, "").matchAll(/(?:"((?:[^"]|"")*)"|([^\t\n]*))(\t|\n|$)/g)) {
    rows[rows.length - 1]!.push(quoted === undefined ? plain! : quoted.replace(/""/g, '"'));
    if (end === "\n") rows.push([]);
    if (end === "") break;
  }
  return rows;
}
const toCsv = (rows: readonly (readonly string[])[]) => rows.map((row) => row.map((text) => (/[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text)).join(",")).join("\n");

export interface TableProps {
  json: JsonState;
  readOnly: boolean;
  onChat: EditorProps["onChat"];
  onNotice: EditorProps["onNotice"];
  /** Shows a value in the tree. */
  onTree(value: Node): void;
  finding: number;
  step(which: "undo" | "redo"): void;
  /** At the end of the last line. */
  foot?: ReactNode;
}

export function Table({ json, readOnly, onChat, onNotice, onTree, finding, step, foot }: TableProps) {
  const { state, set, apply } = json;
  const { doc } = state;
  const all = useMemo(() => tablesIn(doc.root), [doc]);
  const chosen = nodeAt(doc.root, state.list);
  const list = chosen && isRows(chosen) ? chosen : (all[0] ?? null);
  if (!list) return <p className="bbmd-grid-empty">There is no list of objects in this file any more.</p>;
  // Another list has columns, filters and a selection of its own.
  return <Rows key={stepsOf(list).join("\n")} {...{ json, doc, list, all, readOnly, onChat, onNotice, onTree, finding, step, foot, set, apply }} />;
}

function Rows({ json, doc, list, all, readOnly, onChat, onNotice, onTree, finding, step, foot, set, apply }: TableProps & { doc: Doc; list: Node; all: Node[]; set: JsonState["set"]; apply: JsonState["apply"] }) {
  const items = list.children!;
  const names = useMemo(() => {
    const seen = new Set<string>();
    for (const row of items) for (const item of row.children!) seen.add(keyOf(item)!);
    return [...seen];
  }, [items]);
  const guessed = useRef<Record<string, number>>({});
  const columns = useMemo(() => names.map((name): GridColumn => ({ name, icon: iconOf(name, items), width: (guessed.current[name] ??= widthOf(name, items)) })), [names, items]);
  const [widths, setWidths] = useState<Record<string, number>>({});
  const [sort, setSort] = useState<{ name: string; down: boolean } | null>(null);
  const [filters, setFilters] = useState<Filter[]>([]);
  const [focus, setFocus] = useState(0);
  const count = items.length;
  // An edit doesn't move its row away, so this isn't done anew for one.
  const order = useMemo(() => {
    if (!sort && !filters.length) return null;
    let rows = items.map((_, i) => i);
    for (const filter of filters.filter(isSet)) rows = rows.filter((row) => (filter.column ? [filter.column] : names).some((name) => passes(filter, textOf(doc, fieldOf(items[row]!, name)))));
    if (sort) {
      const by = new Map(rows.map((row) => [row, fieldOf(items[row]!, sort.name)]));
      rows.sort((a, b) => compareValues(by.get(a), by.get(b), sort.down) || a - b);
    }
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sort, filters, count]);
  const shownCount = order?.length ?? count;
  /** The place in the file of a row on screen. */
  const placeOf = useCallback((row: number) => order?.[row] ?? row, [order]);
  const [range, setRange] = useState<Range | null>(() => {
    const at = json.now.current.at;
    const row = at === null ? -1 : items.findIndex((one) => at >= one.offset && at < one.offset + one.length);
    if (row < 0) return count ? oneCell(0, 0) : null;
    const column = names.findIndex((name) => fieldOf(items[row]!, name) === nodeAt(doc.root, at));
    return oneCell(row, Math.max(0, column));
  });
  const [menu, setMenu] = useState<At | null>(null);
  const [head, setHead] = useState<{ column: number; at: At } | null>(null);
  const [naming, setNaming] = useState<{ was: string | null } | null>(null);
  const [searching, setSearching] = useState({ open: false, focus: 0 });
  const [found, setFound] = useState<{ all: [row: number, column: number][]; at: number }>({ all: [], at: 0 });
  const seenFinding = useRef(0);
  if (finding !== seenFinding.current) {
    seenFinding.current = finding;
    setSearching({ open: true, focus: searching.focus + 1 });
  }

  const at = useCallback((row: number, column: number) => fieldOf(items[placeOf(row)]!, names[column]!), [items, names, placeOf]);
  const cell = useCallback((row: number, column: number): GridCell => shown(doc, at(row, column)), [doc, at]);
  const choose = (next: Range) => {
    setRange(next);
    const value = at(next.toRow, next.toColumn) ?? items[placeOf(next.toRow)];
    if (value) set({ at: value.offset });
  };
  const box = range && shownCount && names.length ? boxOf({ ...range, row: Math.min(range.row, shownCount - 1), toRow: Math.min(range.toRow, shownCount - 1), column: Math.min(range.column, names.length - 1), toColumn: Math.min(range.toColumn, names.length - 1) }) : null;
  const rowsIn = () => (box ? Array.from({ length: box.bottom - box.top + 1 }, (_, i) => placeOf(box.top + i)) : []);
  const namesIn = () => (box ? names.slice(box.left, box.right + 1) : []);
  const one = box && box.top === box.bottom && box.left === box.right;

  // Editing. A cell that isn't there gets its key.

  /** What each row gets, as one edit. */
  const write = (rows: ReadonlyMap<number, readonly (readonly [name: string, source: (old: Node | undefined) => string])[]>, more: readonly string[] = []): boolean => {
    const edits: Edit[] = [];
    for (const [place, cells] of rows) {
      const row = items[place]!;
      const added = [];
      for (const [name, source] of cells) {
        const old = fieldOf(row, name);
        if (old) edits.push(setValue(doc, old, source(old)));
        else added.push(fresh(doc, source(undefined), name));
      }
      if (added.length) edits.push(insertAt(doc, row, row.children!.length, added));
    }
    if (more.length) edits.push(insertAt(doc, list, count, more.map((source) => fresh(doc, source, ""))));
    const { splices } = together(edits);
    return !readOnly && apply({ splices });
  };
  /** Text in this column stays text, also in a row that has no value yet. */
  const typed = (name: string, text: string) => (old: Node | undefined) => {
    if (old) return sourceOfTyped(doc, text, old);
    const other = items.slice(0, 200).map((row) => fieldOf(row, name)).find((value) => value && value.type !== "null");
    return other?.type === "string" ? JSON.stringify(text) : sourceOfTyped(doc, text, null);
  };
  const remove = (rows: readonly number[], keys: readonly string[]) => {
    const edits = rows.flatMap((place) => {
      const row = items[place]!;
      const kept = row.children!.flatMap((item, i) => (keys.includes(keyOf(item)!) ? [] : [i]));
      return kept.length === row.children!.length ? [] : [rearrange(doc, row, kept)];
    });
    apply(together(edits));
  };
  const removeRows = () => {
    const gone = new Set(rowsIn());
    apply(rearrange(doc, list, items.flatMap((_, i) => (gone.has(i) ? [] : [i]))));
    setRange(box && { ...oneCell(Math.max(0, Math.min(box.top, count - gone.size - 1)), box.left) });
  };
  /** A row like the one beside it, with nothing in it. */
  const addRow = (where: "before" | "after" | "end") => {
    const beside = items[box ? placeOf(where === "before" ? box.top : box.bottom) : count - 1];
    const index = where === "end" || !box ? count : placeOf(where === "before" ? box.top : box.bottom) + (where === "after" ? 1 : 0);
    const inner = beside?.children!.map((item) => `${JSON.stringify(keyOf(item))}: ${valueOf(item).type === "string" ? '""' : "null"}`) ?? [];
    if (!apply(insertAt(doc, list, index, [fresh(doc, `{${inner.join(", ")}}`, "")]))) return;
    if (order) onNotice("The new row is in the file, but it may not be where you look: the table is sorted or filtered.");
    else setRange(oneCell(index, box?.left ?? 0));
  };
  const duplicateRow = () => {
    if (box) apply(insertAt(doc, list, placeOf(box.bottom) + 1, rowsIn().map((place) => existing(doc, items[place]!, "", true))));
  };
  const nameColumn = (name: string) => {
    const was = naming!.was;
    setNaming(null);
    if (!name || name === was) return;
    if (names.includes(name)) return onNotice(`There is a column “${name}” already.`);
    if (was === null) return void write(new Map(items.map((_, place) => [place, [[name, () => "null"]] as const])));
    apply(together(items.flatMap((row) => row.children!.filter((item) => keyOf(item) === was).map((item) => setKey(doc, item, name)))));
    setFilters(filters.map((filter) => (filter.column === was ? { ...filter, column: name } : filter)));
    if (sort?.name === was) setSort({ ...sort, name });
  };

  // Copying

  const texts = () => rowsIn().map((place) => namesIn().map((name) => textOf(doc, fieldOf(items[place]!, name)) ?? ""));
  const asJson = (rows = rowsIn()): string => {
    if (one) {
      const value = at(box.top, box.left);
      return value ? copyOf(doc, value) : "";
    }
    const whole = box!.left === 0 && box!.right === names.length - 1;
    const parts = rows.map((place) => (whole ? copyOf(doc, items[place]!) : `{${namesIn().flatMap((name) => {
      const value = fieldOf(items[place]!, name);
      return value ? [`${JSON.stringify(name)}: ${layout(sourceOf(doc, value), { ...styleOf(doc), minified: true })}`] : [];
    }).join(", ")}}`));
    return parts.length === 1 ? parts[0]! : `[\n${parts.join(",\n")}\n]`;
  };
  const copy = async (text: string) => {
    if (!(await copyToClipboard({ text }))) onNotice("Couldn't copy.");
  };
  const paste = (text: string) => {
    if (!box || !text || readOnly) return;
    const cells = cellsOf(text);
    const columnsAt = (i: number) => names[box.left + i];
    // One value goes into all that is selected.
    if (cells.length === 1 && cells[0]!.length === 1) return void write(new Map(rowsIn().map((place) => [place, namesIn().map((name) => [name, typed(name, cells[0]![0]!)] as const)])));
    const rows = new Map(cells.slice(0, shownCount - box.top).map((row, i) => [placeOf(box.top + i), row.flatMap((value, j) => (columnsAt(j) === undefined ? [] : [[columnsAt(j)!, typed(columnsAt(j)!, value)] as const]))]));
    const more = cells.slice(shownCount - box.top).map((row) => `{${row.flatMap((value, j) => (columnsAt(j) === undefined ? [] : [`${JSON.stringify(columnsAt(j))}: ${typed(columnsAt(j)!, value)(undefined)}`])).join(", ")}}`);
    if (write(rows, more)) setRange({ row: box.top, column: box.left, toRow: Math.min(shownCount + (order ? 0 : more.length), box.top + cells.length) - 1, toColumn: Math.min(names.length - 1, box.left + Math.max(...cells.map(({ length }) => length)) - 1) });
  };

  const chat = (ask: boolean) => {
    if (!box) return;
    const rows = rowsIn();
    const path = jsonPath(stepsOf(list));
    const which = rows.length === 1 ? `[${rows[0]}]` : rows.every((place, i) => !i || place === rows[i - 1]! + 1) ? `[${rows[0]}:${rows.at(-1)! + 1}]` : rows.length < 12 ? `[${rows.join(",")}]` : `, ${rows.length} rows of a filtered table`;
    const long = rows.length > MAX_QUOTE / 2;
    const steps: Step[] = box.left === box.right ? [names[box.left]!] : [];
    // A long selection isn't put in the chat, so there is no need to write all of it.
    const lines = list === doc.root ? doc.lines : undefined;
    const at = !lines ? `${path}${which}${jsonPath(steps).slice(1)}` : `${rows.length === 1 ? "line" : "lines"} ${which.includes(":") ? `${lines[rows[0]!]}-${lines[rows.at(-1)!]}` : rows.length < 12 ? rows.map((row) => lines[row]).join(", ") : `${lines[rows[0]!]} and ${rows.length - 1} more of a filtered table`}${steps.length ? `, ${jsonPath(steps)}` : ""}`;
    onChat(at, asJson(long ? rows.slice(0, 5) : rows), ask, long || undefined);
  };

  const find = (query: Query) => {
    const rule = ruleOf(query);
    const matches: [number, number][] = [];
    for (let row = 0; rule && row < shownCount; row += 1) {
      for (let column = 0; column < names.length; column += 1) {
        const value = textOf(doc, at(row, column));
        if (value !== null && value.search(rule) >= 0) matches.push([row, column]);
      }
    }
    setFound({ all: matches, at: 0 });
    if (matches[0]) choose(oneCell(...matches[0]));
  };

  const cellMenu = (): Entry[] => {
    if (!box) return [];
    const many = box.bottom - box.top + 1;
    const value = one ? at(box.top, box.left) : undefined;
    return [
      value !== undefined && { label: "Show in the tree", icon: "outline", keys: isBranch(value) ? "Enter" : undefined, run: () => onTree(value) },
      one && value !== undefined && { label: `Only rows where ${names[box.left]!.slice(0, 20)} is this`, icon: "filter", run: () => setFilters([...filters, { column: names[box.left]!, test: value.type === "null" ? "is null" : "is", value: textOf(doc, value) ?? "" }]) },
      "-",
      { label: "Copy", icon: "copy", keys: "⌘C", run: () => void copy(toTsv(texts())) },
      { label: "Copy as", items: [
        { label: "Table with the names", run: () => void copy(toTsv([namesIn(), ...texts()])) },
        { label: "CSV", run: () => void copy(toCsv([namesIn(), ...texts()])) },
        { label: "JSON", run: () => void copy(asJson()) },
      ] },
      !readOnly && "-",
      !readOnly && { label: "Set to null", run: () => void write(new Map(rowsIn().map((place) => [place, namesIn().map((name) => [name, () => "null"] as const)]))) },
      !readOnly && { label: one ? "Remove the key from this row" : "Remove these keys", keys: "⌫", run: () => remove(rowsIn(), namesIn()) },
      !readOnly && "-",
      !readOnly && { label: "Add a row before", icon: "row-above", run: () => addRow("before") },
      !readOnly && { label: "Add a row after", icon: "row-below", run: () => addRow("after") },
      !readOnly && { label: many === 1 ? "Duplicate the row" : `Duplicate ${many.toLocaleString("en")} rows`, icon: "duplicate", keys: "⌘D", run: duplicateRow },
      !readOnly && { label: many === 1 ? "Delete the row" : `Delete ${many.toLocaleString("en")} rows`, icon: "delete-row", danger: true, run: removeRows },
      "-",
      { label: "Quote in the chat", icon: "chat", run: () => chat(false) },
      { label: "Ask the agent about it", icon: "ask", run: () => chat(true) },
    ];
  };
  const headMenu = (column: number): Entry[] => {
    const name = names[column]!;
    const inFile = (down: boolean) => {
      const by = items.map((row) => fieldOf(row, name));
      setSort(null);
      apply(rearrange(doc, list, items.map((_, i) => i).sort((a, b) => compareValues(by[a], by[b], down) || a - b)));
    };
    return [
      { label: "Show A to Z", icon: "sort-down", on: sort?.name === name && !sort.down, run: () => setSort({ name, down: false }) },
      { label: "Show Z to A", icon: "sort-up", on: sort?.name === name && sort.down, run: () => setSort({ name, down: true }) },
      sort && { label: "Show as in the file", run: () => setSort(null) },
      { label: "Filter…", icon: "filter", run: () => addFilter(name) },
      !readOnly && "-",
      !readOnly && { label: "Sort the file by it", items: [{ label: "A to Z", run: () => inFile(false) }, { label: "Z to A", run: () => inFile(true) }] },
      !readOnly && { label: "Rename in all rows…", icon: "edit", run: () => setNaming({ was: name }) },
      !readOnly && { label: "Remove from all rows", icon: "delete-column", danger: true, run: () => remove(items.map((_, i) => i), [name]) },
    ];
  };
  const addFilter = (column: string) => {
    setFilters([...filters, { column, test: "contains", value: "" }]);
    setFocus(focus + 1);
  };

  const onKey = (event: KeyboardEvent): boolean => {
    const mod = event.metaKey || event.ctrlKey;
    const letter = event.key.toLowerCase();
    if (mod && letter === "c") void copy(toTsv(texts()));
    else if (mod && letter === "d" && !readOnly) duplicateRow();
    else if ((event.key === "Delete" || event.key === "Backspace") && !readOnly) remove(rowsIn(), namesIn());
    else if (event.key === " " && one && at(box.top, box.left)?.type === "boolean") write(new Map([[placeOf(box.top), [[names[box.left]!, (old) => String(!old!.value)]]]]));
    else return false;
    return true;
  };

  useMoreTools(cellMenu);
  return (
    <div className="bbmd-pane bbmd-json" onPaste={(event) => {
      if ((event.target as Element).matches("input, textarea")) return;
      event.preventDefault();
      paste(event.clipboardData.getData("text/plain"));
    }} onKeyDown={(event) => {
      const mod = event.metaKey || event.ctrlKey;
      const letter = event.key.toLowerCase();
      if (mod && letter === "f") setSearching({ open: true, focus: searching.focus + 1 });
      else if ((event.target as Element).matches("input, textarea")) return;
      else if (mod && letter === "z") step(event.shiftKey ? "redo" : "undo");
      else if (event.ctrlKey && letter === "y") step("redo");
      else return;
      event.preventDefault();
      event.stopPropagation();
    }}>
      <Bar label="Table" end={
        <>
          <Tool icon="search" title="Find (⌘F)" active={searching.open} run={() => setSearching({ open: true, focus: searching.focus + 1 })} />
          <Tool icon="undo" title="Undo (⌘Z)" disabled={!json.history.canUndo} run={() => step("undo")} />
          <Tool icon="redo" title="Redo (⌘⇧Z)" disabled={!json.history.canRedo} run={() => step("redo")} />
        </>
      }>
        <Drop icon="table" title="The list that is shown" text={<span className="bbmd-json-which">{jsonPath(stepsOf(list))}</span>} items={all.slice(0, 60).map((one): Entry => ({ label: `${jsonPath(stepsOf(one)).slice(0, 60)}  (${one.children!.length.toLocaleString("en")})`, on: one === list, run: () => set({ list: one.offset, at: one.offset }) }))} />
        <Divider />
        <Tool icon="row-below" title="Add a row" disabled={readOnly} run={() => addRow(box ? "after" : "end")} />
        <Tool icon="delete-row" title="Delete the rows" disabled={readOnly || !box} run={removeRows} />
        <Tool icon="column-right" title="Add a column" disabled={readOnly || !count} run={() => setNaming({ was: null })} />
        <Divider />
        <Tool icon="filter" title="Filter the rows" active={filters.length > 0} disabled={!names.length} run={() => addFilter(names[box?.left ?? 0]!)} />
        <Divider />
        <Tool icon="chat" title="Quote the selection in the chat" disabled={!box} run={() => chat(false)} />
        <Tool icon="ask" title="Ask the agent about the selection" disabled={!box} run={() => chat(true)} />
      </Bar>
      <FindReplace open={searching.open} focus={searching.focus} found={{ total: found.all.length, at: found.at }} onFind={find} onGo={(by) => {
        if (!found.all.length) return;
        const next = (found.at + by + found.all.length) % found.all.length;
        setFound({ ...found, at: next });
        choose(oneCell(...found.all[next]!));
      }} onClose={() => setSearching({ ...searching, open: false })} />
      <Filters filters={filters} columns={names} focus={focus} onChange={setFilters} />
      <div className="bbmd-pane-body">
        <Grid
          label={`Table of ${jsonPath(stepsOf(list))}`}
          columns={columns}
          count={shownCount}
          cell={cell}
          version={cell}
          from={JSON.stringify([sort, filters])}
          range={range}
          onRange={choose}
          widths={widths}
          onWidth={(name, width) => setWidths({ ...widths, [name]: width })}
          sort={sort && { column: names.indexOf(sort.name), down: sort.down }}
          onSort={(column) => setSort(sort?.name !== names[column] ? { name: names[column]!, down: false } : sort!.down ? null : { ...sort!, down: true })}
          onHead={(column, at) => setHead({ column, at })}
          onMenu={setMenu}
          onOpen={(row, column) => { const value = at(row, column); if (value) onTree(value); }}
          onLink={(row, column) => onTree(at(row, column)!)}
          rowName={(row) => String((list === doc.root && doc.lines?.[placeOf(row)]) || placeOf(row))}
          edit={readOnly ? undefined : (row, column) => { const value = at(row, column); return value && isBranch(value) ? null : value?.type === "null" ? "null" : (textOf(doc, value) ?? ""); }}
          onEdit={(row, column, text) => void write(new Map([[placeOf(row), [[names[column]!, typed(names[column]!, text)]]]]))}
          onKey={onKey}
          empty={count ? "No row passes the filters." : "This list is empty."}
        />
      </div>
      <footer className="bbmd-status-bar">
        <span className="bbmd-json-where">{box ? placeText(doc, [...stepsOf(list), placeOf(box.top), names[box.left]!]) : ""}</span>
        <span className="flex-1" />
        {box && !one ? <span>{plural(box.bottom - box.top + 1, "row")} × {plural(box.right - box.left + 1, "column")}</span> : null}
        <span>{order && shownCount !== count ? `${shownCount.toLocaleString("en")} of ${plural(count, "row")}` : plural(count, "row")}</span>
        <span>{plural(names.length, "column")}</span>
        {foot}
      </footer>
      {menu ? <Menu at={menu} items={cellMenu()} label="These cells" onClose={() => setMenu(null)} /> : null}
      {head ? <Menu at={head.at} items={headMenu(head.column)} label={names[head.column]!} onClose={() => setHead(null)} /> : null}
      {naming ? <NameColumn was={naming.was} free={freeKey(items[0] ?? list, "new")} onName={nameColumn} onClose={() => setNaming(null)} /> : null}
    </div>
  );
}

function NameColumn({ was, free, onName, onClose }: { was: string | null; free: string; onName(name: string): void; onClose(): void }) {
  const [name, setName] = useState(was ?? free);
  return (
    <Dialog title={was === null ? "Add a column" : `Rename “${was.slice(0, 40)}”`} onClose={onClose} onSubmit={() => onName(name)} actions={
      <>
        <button type="button" className="bbmd-tool bbmd-lined" onClick={onClose}>Cancel</button>
        <button type="submit" className="bbmd-tool bbmd-main">{was === null ? "Add" : "Rename"}</button>
      </>
    }>
      <label>Key<input autoFocus className="bbmd-field" value={name} onFocus={(event) => event.target.select()} onChange={(event) => setName(event.target.value)} /></label>
      <p className="text-muted-foreground">{was === null ? "Every row gets it, with null in it." : "It is renamed in every row."}</p>
    </Dialog>
  );
}
