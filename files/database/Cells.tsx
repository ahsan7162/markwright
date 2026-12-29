// The rows of a table or of a query, and all that can be done with those that are selected.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { experimental_copyToClipboard as copyToClipboard } from "@get-bb/plugin-sdk/app";
import type { IconName } from "../../editor/icons";
import { useMoreTools } from "../kit/finder";
import { boxOf, Grid, oneCell, type GridCell, type GridColumn, type Range } from "../kit/Grid";
import { Figure } from "../kit/figure";
import { Menu, type At, type Entry } from "../kit/popup";
import { FORMATS, isCut, plural, shown, textOf, write, type Format } from "./values";
import type { Answer, Cell } from "./contract";
import { Detail } from "./Detail";

/** Rows that are added up. */
const MOST_ADDED = 20_000;
/** Rows that are copied at once. An export has no such limit. */
const MOST_COPIED = 50_000;

export interface ColumnOf {
  name: string;
  type: string;
  icon?: IconName | undefined;
  tip?: string;
  /** What its arrow says. */
  link?: string;
}
export interface CellsProps {
  label: string;
  /** For INSERT, and for the chat. */
  table: string;
  columns: readonly ColumnOf[];
  count: number;
  rows: ReadonlyMap<number, Cell[]>;
  /** Changes with `rows`. */
  version: unknown;
  from?: string;
  range: Range | null;
  onRange(range: Range): void;
  /** Values that aren't cut off, to copy them. */
  full(from: number, count: number): Promise<Cell[][]>;
  whole(row: number, column: number): Promise<Answer<"value">>;
  onVisible?(first: number, last: number): void;
  sort?: { column: number; down: boolean } | null;
  onSort?(column: number): void;
  onHead?(column: number, at: At): void;
  onLink?(cell: Cell, column: number): void;
  /** More for the menu of one cell. */
  items?(cell: Cell, column: number): Entry[];
  detail: boolean;
  onDetail(open: boolean): void;
  onChat(place: string, text: string, ask: boolean): void;
  onNotice(text: string | null): void;
  empty: ReactNode;
  /** How many rows there are, in words, while it isn't known for sure. */
  countText?: string | undefined;
  /** At the foot, before the totals. */
  status?: ReactNode;
}

function widthOf(name: string, icon: unknown, rows: Iterable<Cell[]>, column: number): number {
  let most = name.length + (icon ? 6 : 4);
  let left = 40;
  for (const row of rows) {
    if (!left--) break;
    most = Math.max(most, Math.min(44, shown(row[column] ?? null).text.length + 3));
  }
  return Math.round(Math.min(340, Math.max(64, most * 7.7 + 22)));
}

export function Cells(props: CellsProps) {
  const { columns, rows, count, range, onNotice } = props;
  const [widths, setWidths] = useState<Record<string, number>>({});
  const [menu, setMenu] = useState<At | null>(null);
  const names = columns.map(({ name, type }) => `${name} ${type}`).join("\n");
  const first = useRef<{ names: string; widths: number[] }>({ names: "", widths: [] });
  // From the first rows there are, so that a column doesn't change while the user scrolls.
  if (first.current.names !== names || (!first.current.widths.length && rows.size)) first.current = { names, widths: rows.size ? columns.map(({ name, icon }, i) => widthOf(name, icon, rows.values(), i)) : [] };
  const drawn = useMemo(() => columns.map(({ name, icon, tip }, i): GridColumn => ({ name, icon, tip, width: first.current.widths[i] ?? 120 })), [columns, first.current.widths]);
  const links = columns.map(({ link }) => link);
  const cell = useCallback((row: number, column: number): GridCell | null => {
    const value = rows.get(row)?.[column];
    if (value === undefined) return null;
    const look = shown(value);
    return value !== null && links[column] ? { ...look, link: links[column] } : look;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, props.version, columns]);

  const box = range && count && columns.length ? boxOf({ row: Math.min(range.row, count - 1), toRow: Math.min(range.toRow, count - 1), column: Math.min(range.column, columns.length - 1), toColumn: Math.min(range.toColumn, columns.length - 1) }) : null;
  const one = box && box.top === box.bottom && box.left === box.right;
  const at = range && box ? { row: Math.min(range.toRow, count - 1), column: Math.min(range.toColumn, columns.length - 1) } : null;
  const atCells = at ? rows.get(at.row) : undefined;

  /** The selected values, whole. Those that aren't here yet are asked for. */
  const selected = async (most: number): Promise<{ columns: string[]; rows: Cell[][] }> => {
    const { top, bottom, left, right } = box!;
    const here: Cell[][] = [];
    for (let row = top; row <= bottom && here.length < most; row += 1) {
      const cells = rows.get(row)?.slice(left, right + 1);
      if (!cells || cells.some(isCut)) break;
      here.push(cells);
    }
    const end = Math.min(bottom + 1, top + most);
    while (top + here.length < end) {
      const more = await props.full(top + here.length, Math.min(5000, end - top - here.length));
      if (!more.length) break;
      here.push(...more.map((cells) => cells.slice(left, right + 1)));
    }
    return { columns: columns.slice(left, right + 1).map(({ name }) => name), rows: here };
  };
  const copy = async (format: Format) => {
    if (!box) return;
    try {
      const { columns: own, rows: values } = await selected(MOST_COPIED);
      const single = one && format === "Table" ? textOf(values[0]?.[0] ?? null) : write(format, own, values, props.table);
      if (!(await copyToClipboard({ text: single }))) return onNotice("Couldn't copy.");
      const all = box.bottom - box.top + 1;
      const cut = values.reduce((sum, cells) => sum + cells.filter(isCut).length, 0);
      onNotice(all > values.length ? `Only the first ${plural(values.length, "row")} were copied. Export the table to get all of them.` : cut ? `${plural(cut, "value")} of more than 5 MB, or 1 MB for a blob, ${cut === 1 ? "was" : "were"} cut off.` : null);
    } catch (cause) {
      onNotice(`Couldn't copy: ${(cause as Error).message}`);
    }
  };
  const chat = async (ask: boolean) => {
    if (!box) return;
    try {
      const { columns: own, rows: values } = await selected(500);
      const all = box.bottom - box.top + 1;
      const where = all === 1 ? `row ${box.top + 1}` : `rows ${box.top + 1}-${box.bottom + 1}`;
      props.onChat(`${props.table}, ${where}${values.length < all ? `, the first ${values.length} here` : ""}`, write("CSV", own, values, props.table), ask);
    } catch (cause) {
      onNotice(`Couldn't put that in the chat: ${(cause as Error).message}`);
    }
  };
  const [totals, setTotals] = useState<Totals | null>(null);
  const spot = box && !one ? `${box.top} ${box.bottom} ${box.left} ${box.right}` : "";
  useEffect(() => {
    setTotals(null);
    if (!spot) return;
    let gone = false;
    // Not while the user still pulls.
    const timer = setTimeout(() => selected(MOST_ADDED).then(({ rows: all }) => !gone && setTotals(totalsOf(all, box!.bottom - box!.top + 1)), () => {}), 200);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spot, props.from, count]);

  const entries = (): Entry[] => {
    if (!box || !at) return [];
    const value = atCells?.[at.column];
    return [
      ...(one && value !== undefined ? (props.items?.(value, at.column) ?? []) : []),
      { label: "Show it beside the table", icon: "side-panel", keys: "Enter", run: () => props.onDetail(true) },
      "-",
      { label: "Copy", icon: "copy", keys: "⌘C", run: () => void copy("Table") },
      { label: "Copy as", items: FORMATS.map((format): Entry => ({ label: format === "Table" ? "Text with tabs" : format === "INSERT" ? "INSERT statements" : format, run: () => void copy(format) })) },
      "-",
      { label: "Quote in the chat", icon: "chat", run: () => void chat(false) },
      { label: "Ask the agent about it", icon: "ask", run: () => void chat(true) },
    ];
  };
  useMoreTools(entries);
  const onKey = (event: KeyboardEvent): boolean => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "c") void copy("Table");
    else if (event.key === "Escape" && props.detail) props.onDetail(false);
    else return false;
    return true;
  };

  return (
    <>
    <div className="bbmd-db-cells">
      <div className="bbmd-db-grid">
        <Grid
          label={props.label}
          columns={drawn}
          count={count}
          cell={cell}
          version={cell}
          from={props.from}
          range={range}
          onRange={props.onRange}
          widths={widths}
          onWidth={(name, width) => setWidths({ ...widths, [name]: width })}
          sort={props.sort}
          onSort={props.onSort}
          onHead={props.onHead}
          onMenu={setMenu}
          onVisible={props.onVisible}
          onOpen={() => props.onDetail(true)}
          onLink={props.onLink && ((row, column) => props.onLink!(rows.get(row)![column]!, column))}
          onKey={onKey}
          empty={props.empty}
        />
      </div>
      {props.detail && at && atCells ? <Detail columns={columns} row={at.row} column={at.column} cells={atCells} whole={props.whole} onColumn={(column) => props.onRange(oneCell(at.row, column))} onClose={() => props.onDetail(false)} /> : null}
      {menu ? <Menu at={menu} items={entries()} label="These cells" onClose={() => setMenu(null)} /> : null}
    </div>
    <footer className="bbmd-status-bar">
      {props.status}
      <span className="flex-1" />
      {totals ? (
        <span className="bbmd-totals" aria-live="polite">
          {totals.partly ? <span>Of the first {MOST_ADDED.toLocaleString("en")} rows</span> : null}
          {totals.numbers ? <><Figure name="Sum" value={number(totals.sum)} /><Figure name="Average" value={number(totals.sum / totals.numbers)} /><Figure wide name="Smallest" value={number(totals.min)} /><Figure wide name="Largest" value={number(totals.max)} /></> : null}
          <Figure name="Count" value={totals.count.toLocaleString("en")} />
        </span>
      ) : at ? <span>Row {(at.row + 1).toLocaleString("en")} of {props.countText ?? count.toLocaleString("en")}</span> : null}
    </footer>
    </>
  );
}

interface Totals {
  count: number;
  numbers: number;
  sum: number;
  min: number;
  max: number;
  /** Not all rows are in it. */
  partly: boolean;
}
const number = (value: number) => Number(value.toPrecision(12)).toLocaleString("en", { maximumFractionDigits: 10 });
export function totalsOf(rows: readonly (readonly Cell[])[], all: number): Totals {
  const totals: Totals = { count: 0, numbers: 0, sum: 0, min: Infinity, max: -Infinity, partly: rows.length < all };
  for (const row of rows) for (const cell of row) {
    if (cell === null || cell === "") continue;
    totals.count += 1;
    const value = typeof cell === "number" ? cell : typeof cell === "object" && "n" in cell ? Number(cell.n) : NaN;
    if (Number.isNaN(value)) continue;
    totals.numbers += 1;
    totals.sum += value;
    totals.min = Math.min(totals.min, value);
    totals.max = Math.max(totals.max, value);
  }
  return totals;
}
