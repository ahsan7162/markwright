// A table of any length and width: only the cells on screen are drawn. The table of a JSON file is this, and so are
// the rows of a database. What is in it, and what a change does, is up to the one who uses it.
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useFlyingFrame } from "../../editor/glide";
import { Icon, type IconName } from "../../editor/icons";
import type { At } from "./popup";
import { useRows } from "./rows";

export interface GridColumn {
  name: string;
  /** Before the name, for what it holds. `tip` says it in words. */
  icon?: IconName | undefined;
  tip?: string;
  /** The user's own width goes before this. */
  width: number;
}
export interface GridCell {
  text: string;
  look?: "nothing" | "missing" | "number" | "boolean" | "nested" | "blob";
  /** Has an arrow that goes to what it stands for. */
  link?: string;
}
/** From the cell where it began to the one it goes to. */
export interface Range {
  row: number;
  column: number;
  toRow: number;
  toColumn: number;
}
export const oneCell = (row: number, column: number): Range => ({ row, column, toRow: row, toColumn: column });
/** From the top left to the bottom right, both in it. */
export const boxOf = ({ row, column, toRow, toColumn }: Range) => ({ top: Math.min(row, toRow), bottom: Math.max(row, toRow), left: Math.min(column, toColumn), right: Math.max(column, toColumn) });

const ROW = 27;
const HEAD = 31;
const NARROWEST = 44;

export interface GridProps {
  label: string;
  columns: readonly GridColumn[];
  count: number;
  /** Null: it isn't here yet. */
  cell(row: number, column: number): GridCell | null;
  /** Another value when the cells show something else. */
  version: unknown;
  /** Another value goes back to the first row, as for another order. */
  from?: string;
  range: Range | null;
  onRange(range: Range): void;
  widths: Readonly<Record<string, number>>;
  onWidth(name: string, width: number): void;
  sort?: { column: number; down: boolean } | null;
  onSort?(column: number): void;
  onHead?(column: number, at: At): void;
  onMenu?(at: At): void;
  onVisible?(first: number, last: number): void;
  /** Enter, or a double click, on a cell that can't be edited. */
  onOpen?(row: number, column: number): void;
  onLink?(row: number, column: number): void;
  /** What an edit starts with. Null: this cell can't be edited here. */
  edit?(row: number, column: number): string | null;
  onEdit?(row: number, column: number, text: string): void;
  onKey?(event: KeyboardEvent): boolean;
  /** What a row is called, else its number. */
  rowName?(row: number): string;
  empty?: ReactNode;
}

const Row = memo(function Row(props: { id: string; row: number; top: number; from: number; to: number; lefts: readonly number[]; version: unknown; cell: GridProps["cell"]; /** Of the range: its columns, or null. */ left: number | null; right: number; at: number | null; name: string; editing: number | null }) {
  const { row, lefts } = props;
  const cells: ReactNode[] = [];
  for (let column = props.from; column < props.to; column += 1) {
    const cell = props.editing === column ? { text: "" } : props.cell(row, column);
    const chosen = props.left !== null && column >= props.left && column <= props.right;
    cells.push(
      <div
        key={column}
        id={`${props.id}-${row}-${column}`}
        role="gridcell"
        aria-colindex={column + 2}
        aria-selected={chosen}
        data-column={column}
        data-look={cell ? cell.look : "waits"}
        data-at={props.at === column || undefined}
        className="bbmd-grid-cell"
        style={{ left: lefts[column], width: lefts[column + 1]! - lefts[column]! }}
      >
        <span>{cell?.text ?? ""}</span>
        {cell?.link ? <button type="button" tabIndex={-1} data-link title={cell.link} aria-label={cell.link}><Icon name="goto" /></button> : null}
      </div>,
    );
  }
  return (
    <div role="row" aria-rowindex={row + 2} data-row={row} className="bbmd-grid-row" style={{ top: props.top, width: lefts[lefts.length - 1] }}>
      <div role="rowheader" data-chosen={props.left !== null || undefined} className="bbmd-grid-number">{props.name}</div>
      {cells}
    </div>
  );
});

export function Grid(props: GridProps) {
  const { columns, count, range, widths } = props;
  const id = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const rows = useRows(scroller, count, ROW, HEAD);
  const [side, setSide] = useState({ left: 0, width: 800 });
  const [editing, showEditing] = useState<{ row: number; column: number; text: string } | null>(null);
  /** The same at once: a field that goes away loses the focus, which would save once more. */
  const live = useRef(editing);
  const setEditing = (next: typeof editing) => showEditing((live.current = next));
  /** The width while a column is pulled. */
  const [pulled, setPulled] = useState<{ name: string; width: number } | null>(null);
  const number = Math.max(40, String(props.rowName ? "" : count).length * 8 + 18);
  const lefts = useMemo(() => {
    const all = [number];
    for (const { name, width } of columns) all.push(all[all.length - 1]! + (pulled?.name === name ? pulled.width : (widths[name] ?? width)));
    return all;
  }, [columns, widths, pulled, number]);
  const box = range && count ? boxOf(range) : null;

  useLayoutEffect(() => {
    const element = scroller.current!;
    const measure = () => setSide((old) => ({ ...old, width: element.clientWidth || 800 }));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(measure);
    seen.observe(element);
    return () => seen.disconnect();
  }, []);

  let from = 0;
  while (from < columns.length - 1 && lefts[from + 1]! < side.left + number) from += 1;
  let to = from;
  while (to < columns.length && lefts[to]! < side.left + side.width) to += 1;

  const { onVisible } = props;
  const { first, last } = rows;
  useEffect(() => onVisible?.(first, last), [onVisible, first, last, props.version]);

  const { reveal } = rows;
  const start = useRef(props.from);
  useEffect(() => {
    if (start.current === props.from) return;
    start.current = props.from;
    reveal(0);
  }, [props.from, reveal]);
  // The cell the keys move stays in sight.
  const [toRow, toColumn] = [range?.toRow, range?.toColumn];
  useEffect(() => {
    if (toRow === undefined || toColumn === undefined || toRow >= count || toColumn >= columns.length) return;
    reveal(toRow);
    const element = scroller.current!;
    const [start, end] = [lefts[toColumn]!, lefts[toColumn + 1]!];
    if (start < element.scrollLeft + number) element.scrollLeft = start - number;
    else if (end > element.scrollLeft + element.clientWidth) element.scrollLeft = Math.min(start - number, end - element.clientWidth);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toRow, toColumn, reveal]);
  // And when a panel opens beside or below it, if it was in sight before.
  const { page } = rows;
  const seen = useRef({ width: side.width, page });
  useEffect(() => {
    const old = seen.current;
    seen.current = { width: side.width, page };
    if (toRow === undefined || toColumn === undefined || toRow >= count || toColumn >= columns.length) return;
    const element = scroller.current!;
    const [start, end] = [lefts[toColumn]!, lefts[toColumn + 1]!];
    if (side.width < old.width && start >= element.scrollLeft + number && start < element.scrollLeft + old.width && end > element.scrollLeft + side.width) element.scrollLeft = Math.min(start - number, end - side.width);
    if (page < old.page && toRow >= first && toRow < first + old.page + 12) reveal(toRow);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [side.width, page]);

  const go = (row: number, column: number, wider: boolean) => {
    const next = { toRow: Math.max(0, Math.min(count - 1, row)), toColumn: Math.max(0, Math.min(columns.length - 1, column)) };
    props.onRange(wider && range ? { ...range, ...next } : { row: next.toRow, column: next.toColumn, ...next });
  };
  const edit = (row: number, column: number, typed?: string): boolean => {
    const text = props.edit?.(row, column) ?? null;
    if (text === null) return false;
    setEditing({ row, column, text: typed ?? text });
    return true;
  };
  const finish = (save: boolean, then?: [down: number, right: number]) => {
    const done = live.current;
    setEditing(null);
    scroller.current!.focus({ preventScroll: true });
    if (save && done && done.text !== props.edit?.(done.row, done.column)) props.onEdit?.(done.row, done.column, done.text);
    if (done && then) go(done.row + then[0], done.column + then[1], false);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== scroller.current || !count || !columns.length) return;
    const mod = event.metaKey || event.ctrlKey;
    const { toRow: row, toColumn: column } = range ?? oneCell(0, 0);
    const step: Record<string, [number, number]> = {
      ArrowUp: [mod ? 0 : row - 1, column],
      ArrowDown: [mod ? count - 1 : row + 1, column],
      ArrowLeft: [row, mod ? 0 : column - 1],
      ArrowRight: [row, mod ? columns.length - 1 : column + 1],
      Home: [mod ? 0 : row, 0],
      End: [mod ? count - 1 : row, columns.length - 1],
      PageUp: [row - rows.page, column],
      PageDown: [row + rows.page, column],
    };
    if (props.onKey?.(event)) {
      // it was for the one who uses this
    } else if (event.key in step) range ? go(...step[event.key]!, event.shiftKey) : go(0, 0, false);
    else if (mod && event.key.toLowerCase() === "a") props.onRange({ row: 0, column: 0, toRow: count - 1, toColumn: columns.length - 1 });
    else if ((event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) && range && props.onMenu) {
      const cell = document.getElementById(`${id}-${row}-${column}`)?.getBoundingClientRect();
      props.onMenu({ x: cell?.left ?? 0, y: cell?.bottom ?? 0 });
    } else if (!range) return;
    else if (event.key === "Enter" || event.key === "F2") edit(row, column) || props.onOpen?.(row, column);
    else if (event.key.length === 1 && event.key !== " " && !mod && !event.altKey) {
      if (!edit(row, column, event.key)) return;
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const placeOf = (event: { clientX: number; clientY: number }) => {
    const area = scroller.current!.getBoundingClientRect();
    const x = event.clientX - area.left + scroller.current!.scrollLeft;
    const y = event.clientY - area.top + scroller.current!.scrollTop - HEAD;
    let column = 0;
    while (column < columns.length - 1 && lefts[column + 1]! <= x) column += 1;
    return { row: Math.max(0, Math.min(count - 1, Math.floor((y - rows.top(0)) / ROW))), column };
  };
  const dragging = useRef(false);
  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest(".bbmd-grid-head, input") || !target.closest(".bbmd-grid-row")) return;
    const row = Number(target.closest<HTMLElement>("[data-row]")!.dataset.row);
    const cell = target.closest<HTMLElement>("[data-column]");
    const inside = cell && box && row >= box.top && row <= box.bottom && Number(cell.dataset.column) >= box.left && Number(cell.dataset.column) <= box.right;
    if (event.button === 2 && inside) return; // the menu is for all that is selected
    if (target.closest("[data-link]")) return;
    if (!cell) return props.onRange({ row: event.shiftKey && range ? range.row : row, column: 0, toRow: row, toColumn: columns.length - 1 });
    go(row, Number(cell.dataset.column), event.shiftKey);
    if (event.button !== 0) return;
    dragging.current = true;
  };

  const pull = (event: PointerEvent<HTMLElement>, column: number) => {
    event.preventDefault();
    event.stopPropagation();
    const { name } = columns[column]!;
    const start = event.clientX - (lefts[column + 1]! - lefts[column]!);
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const widthAt = (x: number) => Math.max(NARROWEST, Math.round(x - start));
    const move = (moved: globalThis.PointerEvent) => setPulled({ name, width: widthAt(moved.clientX) });
    const end = (moved: globalThis.PointerEvent) => {
      handle.removeEventListener("pointermove", move);
      setPulled(null);
      if (moved.type === "pointerup" && moved.clientX !== event.clientX) props.onWidth(name, widthAt(moved.clientX));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end, { once: true });
    handle.addEventListener("pointercancel", end, { once: true });
  };
  /** As wide as what is on screen needs. */
  const fit = (column: number) => {
    const texts = [`${columns[column]!.name}${columns[column]!.icon ? "          " : "    "}`];
    for (let row = first; row < last; row += 1) texts.push(props.cell(row, column)?.text ?? "");
    const pen = document.createElement("canvas").getContext?.("2d");
    if (!pen) return;
    pen.font = getComputedStyle(scroller.current!).font;
    props.onWidth(columns[column]!.name, Math.ceil(Math.min(600, Math.max(NARROWEST, ...texts.map((text) => pen.measureText(text.slice(0, 200)).width + 34)))));
  };

  const [atRow, atColumn] = [range?.toRow ?? -1, range?.toColumn ?? -1];
  // Only one cell: while a range is drawn, the frame stays at the pointer.
  const inSight = !editing && range?.row === atRow && range.column === atColumn && atRow >= first && atRow < last && atColumn >= 0 && atColumn < columns.length;
  const under = rows.top(0);
  // Another width of a column, or a very long list that is moved under its element, is no move of the frame.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const same = useMemo(() => ({}), [lefts, under]);
  const flying = useFlyingFrame(scroller, inSight ? { left: lefts[atColumn]!, top: rows.top(atRow), width: lefts[atColumn + 1]! - lefts[atColumn]!, height: ROW - 1 } : null, same);

  const drawn: ReactNode[] = [];
  for (let row = first; row < last; row += 1) {
    const chosen = box !== null && row >= box.top && row <= box.bottom;
    drawn.push(
      <Row
        key={row}
        id={id}
        row={row}
        top={rows.top(row)}
        from={from}
        to={to}
        lefts={lefts}
        version={props.version}
        cell={props.cell}
        left={chosen ? box.left : null}
        right={chosen ? box.right : -1}
        at={range?.toRow === row ? range.toColumn : null}
        name={props.rowName ? props.rowName(row) : (row + 1).toLocaleString("en")}
        editing={editing?.row === row ? editing.column : null}
      />,
    );
  }
  const shown = range && range.toRow >= first && range.toRow < last && range.toColumn >= from && range.toColumn < to;
  return (
    <div
      ref={scroller}
      role="grid"
      tabIndex={0}
      aria-label={props.label}
      aria-rowcount={count + 1}
      aria-colcount={columns.length + 1}
      aria-multiselectable
      aria-activedescendant={shown ? `${id}-${range.toRow}-${range.toColumn}` : undefined}
      className="bbmd-grid"
      onScroll={() => {
        rows.onScroll();
        const { scrollLeft: left } = scroller.current!;
        if (left !== side.left) setSide((old) => ({ ...old, left }));
      }}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={(event) => {
        dragging.current &&= event.buttons === 1;
        if (!dragging.current) return;
        const { row, column } = placeOf(event);
        if (row === range?.toRow && column === range.toColumn) return;
        event.currentTarget.setPointerCapture(event.pointerId); // not before: a click would lose its cell
        go(row, column, true);
      }}
      onPointerUp={() => (dragging.current = false)}
      onPointerCancel={() => (dragging.current = false)}
      onDoubleClick={(event) => {
        if (!(event.target as Element).closest(".bbmd-grid-row") || (event.target as Element).closest("[data-link], input") || !range) return;
        if (!edit(range.toRow, range.toColumn)) props.onOpen?.(range.toRow, range.toColumn);
      }}
      onClick={(event) => {
        const link = (event.target as Element).closest("[data-link]");
        if (link) props.onLink?.(Number(link.closest<HTMLElement>("[data-row]")!.dataset.row), Number(link.closest<HTMLElement>("[data-column]")!.dataset.column));
      }}
      onContextMenu={(event) => {
        if (!props.onMenu || !(event.target as Element).closest(".bbmd-grid-row")) return;
        event.preventDefault();
        props.onMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <div role="row" aria-rowindex={1} className="bbmd-grid-head" style={{ width: lefts[lefts.length - 1] }}>
        <div className="bbmd-grid-number" />
        {columns.slice(from, to).map(({ name, icon, tip }, i) => {
          const column = from + i;
          const sorted = props.sort?.column === column ? props.sort : null;
          return (
            <div key={column} role="columnheader" aria-colindex={column + 2} aria-sort={sorted ? (sorted.down ? "descending" : "ascending") : props.onSort ? "none" : undefined} data-chosen={(box && column >= box.left && column <= box.right) || undefined} className="bbmd-grid-title" style={{ left: lefts[column], width: lefts[column + 1]! - lefts[column]! }} onContextMenu={(event) => {
              if (!props.onHead) return;
              event.preventDefault();
              props.onHead(column, { x: event.clientX, y: event.clientY });
            }}>
              <button type="button" title={tip ?? name} disabled={!props.onSort} onClick={() => props.onSort?.(column)}>
                {icon ? <Icon name={icon} /> : null}
                <strong>{name}</strong>
                {sorted ? <Icon name={sorted.down ? "down" : "up"} /> : null}
              </button>
              {props.onHead ? <button type="button" className="bbmd-grid-more" aria-label={`More for ${name}`} aria-haspopup="menu" onClick={(event) => props.onHead!(column, event.currentTarget)}><Icon name="chevron" /></button> : null}
              <span aria-hidden className="bbmd-grid-pull" onPointerDown={(event) => pull(event, column)} onDoubleClick={() => fit(column)} />
            </div>
          );
        })}
      </div>
      <div role="rowgroup" className="bbmd-grid-body" style={{ height: rows.height, width: lefts[lefts.length - 1] }}>
        {drawn}
        <i ref={flying} aria-hidden className="bbmd-grid-flying" />
        {editing && editing.row >= first && editing.row < last ? (
          <input
            autoFocus
            aria-label={`${columns[editing.column]!.name}, row ${editing.row + 1}`}
            className="bbmd-grid-input"
            spellCheck={false}
            value={editing.text}
            style={{ top: rows.top(editing.row), left: lefts[editing.column], width: Math.max(120, lefts[editing.column + 1]! - lefts[editing.column]!) }}
            onChange={(event) => setEditing({ ...editing, text: event.target.value })}
            onBlur={() => live.current && finish(true)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.nativeEvent.isComposing) return;
              const next = { Enter: [event.shiftKey ? -1 : 1, 0], Tab: [0, event.shiftKey ? -1 : 1], Escape: null }[event.key] as [number, number] | null | undefined;
              if (next === undefined) return;
              event.preventDefault();
              finish(next !== null, next ?? undefined);
            }}
          />
        ) : null}
      </div>
      {!count && props.empty ? <div className="bbmd-grid-empty">{props.empty}</div> : null}
    </div>
  );
}

/** Rows and columns for a spreadsheet: what has a tab, a line end or a quote in it gets quotes. */
export const toTsv = (rows: readonly (readonly string[])[]) => rows.map((row) => row.map((text) => (/[\t\n\r"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text)).join("\t")).join("\n");
