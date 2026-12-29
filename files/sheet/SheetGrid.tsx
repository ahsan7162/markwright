// Draws the part of a sheet that is on the screen, and says what the pointer does on it. A row is drawn again only when
// something in it is different, so typing in a large sheet costs as much as in a small one.
import { forwardRef, memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useFlyingFrame, type Frame } from "../../editor/glide";
import { Icon } from "../../editor/icons";
import { cellsOf, heightOf, isEmpty, keyOf, mergeAt, rowAt, widthOf, type Book, type Cell, type Row, type Sheet } from "./model";
import { general, generalIn } from "./format";
import { cssOf, lineOf, paint, sideAt, sideOf, type Rules } from "./paint";
import { cellName, colName, meets, type Range } from "./refs";
import type { Styles } from "./styles";

/** Where rows and columns are, in px. */
export class Geometry {
  readonly headHeight: number;
  readonly headWidth: number;
  private readonly tops: Float64Array;
  private readonly lefts: Float64Array;
  constructor(sheet: Sheet, readonly rows: number, readonly cols: number, readonly zoom: number) {
    this.headHeight = Math.round(23 * Math.min(zoom, 1.4));
    this.headWidth = Math.max(34, 14 + String(rows).length * 8);
    this.tops = new Float64Array(rows + 1);
    this.lefts = new Float64Array(cols + 1);
    const usual = Math.round(sheet.defaultHeight * zoom);
    const some = sheet.rows.size > 0;
    for (let row = 0; row < rows; row += 1) this.tops[row + 1] = this.tops[row]! + (some && sheet.rows.has(row) ? Math.round(heightOf(sheet, row) * zoom) : usual);
    for (let col = 0; col < cols; col += 1) this.lefts[col + 1] = this.lefts[col]! + Math.round(widthOf(sheet, col) * zoom);
  }
  top = (row: number) => this.tops[Math.min(Math.max(row, 0), this.rows)]!;
  left = (col: number) => this.lefts[Math.min(Math.max(col, 0), this.cols)]!;
  height = (row: number) => this.top(row + 1) - this.top(row);
  width = (col: number) => this.left(col + 1) - this.left(col);
  rowAt = (y: number) => find(this.tops, y, this.rows);
  colAt = (x: number) => find(this.lefts, x, this.cols);
}
function find(places: Float64Array, at: number, count: number): number {
  let [low, high] = [0, count - 1];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (places[middle]! <= at) low = middle;
    else high = middle - 1;
  }
  return low;
}

export interface Mark {
  range: Range;
  kind: "chosen" | "active" | "copied" | "part" | "found" | "fill";
  color?: string;
}
export type Place = { kind: "cell" | "row" | "col" | "all"; row: number; col: number };
export interface GridHandle {
  element: HTMLDivElement;
  reveal(row: number, col: number): void;
  /** On the screen, from the top left of the grid. */
  rect(range: Range): { left: number; top: number; width: number; height: number };
  /** How many rows fit. */
  page(): number;
}
export interface GridProps {
  book: Book;
  sheet: Sheet;
  styles: Styles | null;
  rules: Rules;
  geometry: Geometry;
  dark: boolean;
  marks: readonly Mark[];
  chosen: readonly Range[];
  /** No handle to fill with while a cell is changed. */
  fillHandle: boolean;
  onPress(place: Place, event: ReactPointerEvent, step: "down" | "move" | "up"): void;
  onOpen(place: Place): void;
  onMenu(place: Place, x: number, y: number): void;
  onResize(axis: "row" | "col", index: number, size: number | null): void;
  onFill(to: Range, copy: boolean): void;
  onFilter(col: number, button: Element): void;
  onFit(col: number): void;
  onScroll(): void;
  onReach(row: number, col: number): void;
  label: string;
  children?: ReactNode;
}

interface View {
  book: Book;
  sheet: Sheet;
  styles: Styles | null;
  rules: Rules;
  geometry: Geometry;
  dark: boolean;
  from: number;
  to: number;
  onFilter: { current: GridProps["onFilter"] };
  onFit: { current: GridProps["onFit"] };
}

/** What of the marks is in one row: a text, so an unchanged one is the same. */
const marksIn = (marks: readonly Mark[], row: number) => {
  let text = "";
  for (const { range, kind, color } of marks) if (row >= range.r1 && row <= range.r2) text += `${kind} ${range.c1} ${range.c2} ${row === range.r1 ? 1 : 0} ${row === range.r2 ? 1 : 0} ${color ?? ""}|`;
  return text;
};
const MarkLines = ({ marks, from, to, geometry, offset }: { marks: string; from: number; to: number; geometry: Geometry; offset: number }) => (
  <>
    {marks.split("|").map((mark, i) => {
      if (!mark) return null;
      const [kind, a, b, top, bottom, color] = mark.split(" ");
      const [c1, c2] = [Math.max(Number(a), from), Math.min(Number(b), to)];
      if (c1 > c2) return null;
      const style: CSSProperties = { left: geometry.left(c1) - offset - (c1 === Number(a) ? 1 : 0), width: geometry.left(c2 + 1) - geometry.left(c1) + (c1 === Number(a) ? 1 : 0) };
      return <i key={i} aria-hidden className="bbmd-sheet-mark" data-kind={kind} data-top={top === "1" || undefined} data-bottom={bottom === "1" || undefined} data-left={c1 === Number(a) || undefined} data-right={c2 === Number(b) || undefined} style={color ? { ...style, "--mark": color } as CSSProperties : style} />;
    })}
  </>
);

const RowView = memo(function RowView({ row, data, below, view, marks, on, handle }: { row: number; data: Row | undefined; below: Row | undefined; view: View; marks: string; /** Its number is lit: something in it is chosen. */ on: boolean; handle: number }) {
  const { sheet, geometry, styles } = view;
  const { frozen } = sheet;
  const cells = cellsOf(data);
  const beneath = cellsOf(below);
  const style = (r: number, c: number) => (r === row ? cells : beneath)[c]?.s ?? sheet.rows.get(r)?.style ?? sheet.cols.get(c)?.style ?? 0;
  const height = geometry.height(row);
  const isFilterRow = sheet.filter?.range.r1 === row;
  const draw = (col: number, offset: number, end: number): ReactNode => {
    let [width, tall] = [geometry.width(col), height];
    const cell = cells[col];
    const merged = mergeAt(sheet, row, col);
    if (merged) {
      if (merged.r1 !== row || merged.c1 !== col) return null;
      width = geometry.left(merged.c2 + 1) - geometry.left(col);
      tall = geometry.top(merged.r2 + 1) - geometry.top(row);
    }
    if (!width || !tall) return null;
    const painted = paint(cell, style(row, col), row, col, view.book, sheet, styles, view.rules);
    const { look, bar, icon } = painted;
    const text = painted.hideText ? "" : painted.text;
    const value = cell?.v ?? null;
    const css: CSSProperties = { ...cssOf(look, value, painted.ink, geometry.zoom, view.dark), left: geometry.left(col) - offset, width, height: tall };
    if (styles) {
      const [right, bottom] = [look.borders.right ?? sideAt(sheet, styles, merged?.r1 ?? row, merged?.c2 ?? col, "right", style), look.borders.bottom ?? (merged && merged.r2 !== row ? null : sideAt(sheet, styles, row, col, "bottom", style))];
      if (right) css.borderRight = lineOf(right);
      if (bottom) css.borderBottom = lineOf(bottom);
      if (row === 0 && look.borders.top) css.borderTop = lineOf(look.borders.top);
      if (col === 0 && look.borders.left) css.borderLeft = lineOf(look.borders.left);
    }
    const isText = typeof value === "string" && !look.wrap && !merged;
    const side = sideOf(look, value);
    // Text goes on over empty cells beside it.
    let over = 0;
    if (isText && text && (side === "left" || side === "center") && look.align !== "fill") {
      let last = col;
      while (last + 1 < end && isEmpty(cells[last + 1]) && geometry.width(col) + over < 3000 && !mergeAt(sheet, row, last + 1) && over < text.length * look.size * 1.4 * geometry.zoom) {
        last += 1;
        over += geometry.width(last);
      }
    }
    // A number that doesn't fit says so, or people would read another one.
    const shown = typeof value === "number" && !look.wrap && !look.shrink && text.length > 3 && text.length * look.size * 0.75 * geometry.zoom > width - 8 ? <Fitted onFit={() => view.onFit.current(col)} text={text} width={width} value={text === general(value) ? value : null} /> : text;
    const key = keyOf(row, col);
    const [note, link] = [sheet.comments.get(key), sheet.links.get(key)];
    const filter = isFilterRow && col >= sheet.filter!.range.c1 && col <= sheet.filter!.range.c2;
    const isFiltered = filter && sheet.filter!.columns.has(col - sheet.filter!.range.c1);
    return (
      <div key={col} role="gridcell" id={`${sheet.id}-${row}-${col}`} aria-colindex={col + 1} aria-label={`${cellName(row, col)}${painted.text ? `: ${painted.text}` : ""}`} className="bbmd-cell" data-merged={merged ? "" : undefined} data-link={link ? "" : undefined} data-filter={filter ? "" : undefined} style={css}>
        {bar ? <i aria-hidden className="bbmd-cell-bar" style={{ left: `${bar.from * 100}%`, width: `${(bar.to - bar.from) * 100}%`, background: bar.color }} /> : null}
        {icon ? <span className="bbmd-cell-icon">{icon}</span> : null}
        {text ? (
          <span className="bbmd-cell-text" style={look.rotation ? { transform: look.rotation === 255 ? undefined : `rotate(${-look.rotation}deg)`, ...(look.rotation === 255 ? { writingMode: "vertical-lr", textOrientation: "upright" } : {}) } : over ? { maxWidth: width + over - 8, flex: "none" } : undefined}>
            {cell?.rich && value === text ? <Rich xml={cell.rich} styles={styles} zoom={geometry.zoom} /> : shown}
          </span>
        ) : null}
        {note ? <i aria-hidden className="bbmd-cell-note" /> : null}
        {cell?.stale ? <i title="Markwright can't work out this formula. It shows the last result Excel had." className="bbmd-cell-stale" /> : null}
        {filter ? (
          <button type="button" tabIndex={-1} className="bbmd-cell-filter" aria-pressed={isFiltered} aria-label={`Filter column ${colName(col)}`} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => view.onFilter.current(col, event.currentTarget)}>
            <Icon name={isFiltered ? "filter" : "chevron"} />
          </button>
        ) : null}
      </div>
    );
  };
  const held: ReactNode[] = [];
  for (let col = 0; col < frozen.cols; col += 1) held.push(draw(col, 0, frozen.cols));
  const free: ReactNode[] = [];
  const first = Math.max(view.from, frozen.cols);
  // A long text, or a merged cell, can begin before what is on the screen.
  for (let col = first - 1; col >= Math.max(frozen.cols, first - 60); col -= 1) {
    if (isEmpty(cells[col]) && !mergeAt(sheet, row, col)) continue;
    const merged = mergeAt(sheet, row, col);
    if (merged ? merged.r1 === row && merged.c2 >= first && merged.c1 < first : typeof cells[col]!.v === "string") free.push(draw(merged?.c1 ?? col, 0, view.to + 1));
    break;
  }
  for (let col = first; col <= view.to; col += 1) free.push(draw(col, 0, view.to + 1));
  return (
    <div role="row" aria-rowindex={row + 1} className="bbmd-sheet-row" style={{ top: geometry.top(row), height, left: geometry.headWidth }}>
      <div className="bbmd-sheet-held" style={{ width: geometry.headWidth + geometry.left(frozen.cols), marginLeft: -geometry.headWidth }}>
        <div role="rowheader" className="bbmd-sheet-head" data-row={row} data-on={on || undefined} style={{ width: geometry.headWidth, height }}>
          {height > 8 ? row + 1 : null}
          <i data-size="row" data-index={row} />
        </div>
        <div className="bbmd-sheet-part" data-held={frozen.cols > 0 || undefined} style={{ left: geometry.headWidth, width: geometry.left(frozen.cols), height }}>
          {held}
          {frozen.cols ? <MarkLines marks={marks} from={0} to={frozen.cols - 1} geometry={geometry} offset={0} /> : null}
          {handle >= 0 && handle < frozen.cols ? <i className="bbmd-sheet-handle" data-handle style={{ left: geometry.left(handle + 1) - 4 }} /> : null}
        </div>
      </div>
      <div className="bbmd-sheet-part" style={{ left: 0, width: 0, height }}>
        {free}
        <MarkLines marks={marks} from={frozen.cols} to={geometry.cols - 1} geometry={geometry} offset={0} />
        {handle >= frozen.cols ? <i className="bbmd-sheet-handle" data-handle style={{ left: geometry.left(handle + 1) - 4 }} /> : null}
      </div>
    </div>
  );
});

/**
 * `####` when it is wider than its cell: a part of a number would be another number. A bit too wide it is drawn
 * smaller, because the font of the file may not be on this computer and the one in its place is wider.
 */
function Fitted({ text, width, value, onFit }: { text: string; width: number; value: number | null; onFit(): void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState<string | null>(text);
  useLayoutEffect(() => {
    const own = ref.current!;
    own.style.fontSize = "";
    own.textContent = text;
    // Digits are about as wide as each other, so one measure tells for every shorter text.
    const [room, each] = [width - 9, own.offsetWidth / text.length];
    const short = value === null ? null : generalIn(value, (one) => one.length * each <= room);
    const scale = room / own.offsetWidth;
    if (short === null && scale < 1 && scale >= 0.7) own.style.fontSize = `${scale * 0.95}em`; // small letters are a bit wider for their size
    const next = short ?? (scale >= 0.7 ? text : null);
    own.textContent = next ?? "#".repeat(Math.max(1, Math.floor(room / 9)));
    setShown(next);
  }, [text, width, value]);
  return <span ref={ref} className="bbmd-cell-number" title={shown === text ? undefined : shown === null ? `${text}\nDouble-click to make the column wide enough` : text} onDoubleClick={shown === null ? (event) => { event.stopPropagation(); onFit(); } : undefined} />;
}

/** Text with more than one look in one cell. */
function Rich({ xml, styles, zoom }: { xml: string; styles: Styles | null; zoom: number }) {
  const runs = useMemo(() => {
    const doc = new DOMParser().parseFromString(`<is xmlns:xml="http://www.w3.org/XML/1998/namespace">${xml.replace(/\s(?:xmlns(?::\w+)?|x14ac:\w+|mc:\w+)="[^"]*"/g, "")}</is>`, "application/xml");
    return Array.from(doc.documentElement.children).filter(({ localName }) => localName === "r" || localName === "t").map((run) => {
      const texts = run.localName === "t" ? [run] : Array.from(run.children).filter(({ localName }) => localName === "t");
      return { text: texts.map((one) => one.textContent).join(""), look: styles?.fontLook(Array.from(run.children).find(({ localName }) => localName === "rPr") ?? null) ?? {} };
    });
  }, [xml, styles]);
  return <>{runs.map(({ text, look }, i) => <span key={i} style={{ ...(look.bold === undefined ? {} : { fontWeight: look.bold ? 700 : 400 }), ...(look.italic ? { fontStyle: "italic" } : {}), ...(look.color ? { color: look.color } : {}), ...(look.size ? { fontSize: (look.size * 96 * zoom) / 72 } : {}), ...(look.underline || look.strike ? { textDecoration: `${look.underline ? "underline " : ""}${look.strike ? "line-through" : ""}` } : {}) }}>{text}</span>)}</>;
}

const EXTRA_ROWS = 8;
export const SheetGrid = forwardRef<GridHandle, GridProps>(function SheetGrid(props, ref) {
  const { sheet, geometry, marks, chosen } = props;
  const box = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState({ r0: 0, r1: 40, c0: 0, c1: 20 });
  const latest = useRef(props);
  latest.current = props;
  const onFilter = useRef(props.onFilter);
  onFilter.current = props.onFilter;
  const onFit = useRef(props.onFit);
  onFit.current = props.onFit;
  const { frozen } = sheet;
  const [frozenHeight, frozenWidth] = [geometry.top(frozen.rows), geometry.left(frozen.cols)];

  const look = () => {
    const element = box.current;
    if (!element) return;
    element.toggleAttribute("data-scrolled", element.scrollTop > 0 || element.scrollLeft > 0);
    const { geometry: g, sheet: s } = latest.current;
    const [top, left] = [element.scrollTop + g.top(s.frozen.rows), element.scrollLeft + g.left(s.frozen.cols)];
    // In steps, so that a little scrolling draws nothing.
    const next = {
      r0: Math.max(0, Math.floor(g.rowAt(top) / 4) * 4 - EXTRA_ROWS),
      r1: Math.min(g.rows - 1, Math.ceil(g.rowAt(top + (element.clientHeight || 600)) / 4) * 4 + EXTRA_ROWS),
      c0: Math.max(0, Math.floor(g.colAt(left) / 2) * 2 - 2),
      c1: Math.min(g.cols - 1, Math.ceil(g.colAt(left + (element.clientWidth || 900)) / 2) * 2 + 2),
    };
    setArea((old) => (old.r0 === next.r0 && old.r1 === next.r1 && old.c0 === next.c0 && old.c1 === next.c1 ? old : next));
    if (next.r1 >= g.rows - EXTRA_ROWS || next.c1 >= g.cols - 3) latest.current.onReach(next.r1, next.c1);
  };
  useLayoutEffect(look, [geometry, sheet.id, frozen]);
  useEffect(() => {
    const seen = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(look);
    seen?.observe(box.current!);
    return () => seen?.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const view = useMemo<View>(
    () => ({ book: props.book, sheet, styles: props.styles, rules: props.rules, geometry, dark: props.dark, from: area.c0, to: area.c1, onFilter, onFit }),
    // Not the cells: a row has its own, and only rules that colour cells look at others.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.styles, props.rules.on ? props.rules : null, geometry, props.dark, area.c0, area.c1, sheet.id, sheet.rows, sheet.cols, sheet.merges, sheet.tables, sheet.comments, sheet.links, sheet.filter, sheet.frozen],
  );

  useImperativeHandle(ref, () => ({
    element: box.current!,
    reveal: (row, col) => {
      const element = box.current!;
      const { geometry: g, sheet: s } = latest.current;
      const [holdY, holdX] = [g.top(s.frozen.rows), g.left(s.frozen.cols)];
      const [tall, wide] = [element.clientHeight - g.headHeight, element.clientWidth - g.headWidth];
      if (row >= s.frozen.rows && tall > 0) {
        const [top, bottom] = [g.top(row), g.top(row + 1)];
        if (top < element.scrollTop + holdY) element.scrollTop = top - holdY;
        else if (bottom > element.scrollTop + tall) element.scrollTop = Math.min(bottom - tall + 2, top - holdY);
      }
      if (col >= s.frozen.cols && wide > 0) {
        const [left, right] = [g.left(col), g.left(col + 1)];
        if (left < element.scrollLeft + holdX) element.scrollLeft = left - holdX;
        else if (right > element.scrollLeft + wide) element.scrollLeft = Math.min(right - wide + 2, left - holdX);
      }
      look();
    },
    rect: ({ r1, c1, r2, c2 }) => {
      const { geometry: g, sheet: s } = latest.current;
      const element = box.current!;
      const [dy, dx] = [r1 < s.frozen.rows ? 0 : element.scrollTop, c1 < s.frozen.cols ? 0 : element.scrollLeft];
      return { left: g.headWidth + g.left(c1) - dx, top: g.headHeight + g.top(r1) - dy, width: g.left(c2 + 1) - g.left(c1), height: g.top(r2 + 1) - g.top(r1) };
    },
    page: () => Math.max(1, latest.current.geometry.rowAt(box.current!.scrollTop + box.current!.clientHeight - latest.current.geometry.headHeight) - latest.current.geometry.rowAt(box.current!.scrollTop) - 1),
  }), []);

  /** What is at a place of the screen. */
  const placeAt = (x: number, y: number): Place => {
    const element = box.current!;
    const { geometry: g, sheet: s } = latest.current;
    const edge = element.getBoundingClientRect();
    const [px, py] = [x - edge.left - g.headWidth, y - edge.top - g.headHeight];
    const col = g.colAt(Math.max(0, px < g.left(s.frozen.cols) ? px : px + element.scrollLeft));
    const row = g.rowAt(Math.max(0, py < g.top(s.frozen.rows) ? py : py + element.scrollTop));
    return { kind: px < 0 && py < 0 ? "all" : py < 0 ? "col" : px < 0 ? "row" : "cell", row, col };
  };

  const [line, setLine] = useState<{ axis: "row" | "col"; at: number } | null>(null);
  const drag = useRef<{ stop(): void } | null>(null);
  useEffect(() => () => drag.current?.stop(), []);
  /** Follows the pointer until it is let go, and scrolls when it is over the edge. */
  const follow = (event: ReactPointerEvent, move: (x: number, y: number, event: PointerEvent) => void, end: (x: number, y: number) => void, scrolls = true) => {
    const element = box.current!;
    let [x, y] = [event.clientX, event.clientY];
    let last: PointerEvent | null = null;
    let frame = 0;
    const tick = () => {
      frame = 0;
      const edge = element.getBoundingClientRect();
      const { headWidth, headHeight } = latest.current.geometry;
      const by = (at: number, low: number, high: number) => (at < low ? Math.max(-60, at - low) : at > high ? Math.min(60, at - high) : 0);
      const [dx, dy] = [by(x, edge.left + headWidth, edge.right - 16), by(y, edge.top + headHeight, edge.bottom - 16)];
      if (!dx && !dy) return;
      element.scrollBy(dx / 3, dy / 3);
      if (last) move(x, y, last);
      frame = requestAnimationFrame(tick);
    };
    const onMove = (now: PointerEvent) => {
      [x, y, last] = [now.clientX, now.clientY, now];
      move(x, y, now);
      if (scrolls && !frame) frame = requestAnimationFrame(tick);
    };
    const stop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      cancelAnimationFrame(frame);
      drag.current = null;
    };
    const onUp = () => {
      stop();
      end(x, y);
    };
    drag.current?.stop();
    drag.current = { stop };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const [filling, setFilling] = useState<Range | null>(null);
  const onPointerDown = (event: ReactPointerEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-own]")) return;
    const size = target.dataset.size as "row" | "col" | undefined;
    if (event.button !== 0) {
      if (event.button === 2) props.onPress(placeAt(event.clientX, event.clientY), event, "down");
      return;
    }
    event.preventDefault();
    if (size) {
      const index = Number(target.dataset.index);
      const start = size === "col" ? geometry.width(index) : geometry.height(index);
      const from = size === "col" ? event.clientX : event.clientY;
      const edge = box.current!.getBoundingClientRect();
      let now = start;
      follow(event, (x, y) => {
        now = Math.max(0, start + (size === "col" ? x : y) - from);
        setLine({ axis: size, at: size === "col" ? x - edge.left + box.current!.scrollLeft : y - edge.top + box.current!.scrollTop });
      }, () => {
        setLine(null);
        if (now !== start) props.onResize(size, index, now / geometry.zoom);
      }, false);
      return;
    }
    if ("handle" in target.dataset) {
      const from = chosen[chosen.length - 1]!;
      let [to, copy]: [Range | null, boolean] = [null, false];
      follow(event, (x, y, now) => {
        const { row, col } = placeAt(x, y);
        const [down, right] = [row > from.r2 ? row - from.r2 : row < from.r1 ? row - from.r1 : 0, col > from.c2 ? col - from.c2 : col < from.c1 ? col - from.c1 : 0];
        copy = now.altKey || now.metaKey || now.ctrlKey;
        to = !down && !right ? null : Math.abs(down) >= Math.abs(right) ? { ...from, r1: Math.min(from.r1, row), r2: Math.max(from.r2, row) } : { ...from, c1: Math.min(from.c1, col), c2: Math.max(from.c2, col) };
        setFilling(to);
      }, () => {
        setFilling(null);
        if (to) latest.current.onFill(to, copy);
      });
      return;
    }
    const start = placeAt(event.clientX, event.clientY);
    props.onPress(start, event, "down");
    let last = start;
    follow(event, (x, y, now) => {
      const place = placeAt(x, y);
      if (place.row === last.row && place.col === last.col) return;
      last = place;
      latest.current.onPress({ ...place, kind: start.kind }, now as unknown as ReactPointerEvent, "move");
    }, () => latest.current.onPress({ ...last, kind: start.kind }, event, "up"));
  };

  // What is held at the edge isn't where it is in the sheet, once that is scrolled.
  const active = marks.find(({ kind }) => kind === "active")?.range;
  const isHeld = (range: Range) => (range.r1 < frozen.rows && (box.current?.scrollTop ?? 0) > 0) || (range.c1 < frozen.cols && (box.current?.scrollLeft ?? 0) > 0);
  const frameAt: Frame | null = active && !isHeld(active) ? { left: geometry.headWidth + geometry.left(active.c1) - 1, top: geometry.headHeight + geometry.top(active.r1) - 1, width: geometry.left(active.c2 + 1) - geometry.left(active.c1) + 1, height: geometry.top(active.r2 + 1) - geometry.top(active.r1) + 1 } : null;
  const flying = useFlyingFrame(box, frameAt, geometry);
  const shownSheet = useRef(sheet.id);
  useLayoutEffect(() => {
    if (shownSheet.current === sheet.id) return;
    shownSheet.current = sheet.id;
    box.current!.firstElementChild!.animate?.([{ opacity: 0.2 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
  }, [sheet.id]);

  const all = filling ? [...marks, { range: filling, kind: "fill" as const }] : marks;
  const main = chosen[chosen.length - 1];
  const rowsOn = (row: number) => chosen.some(({ r1, r2 }) => row >= r1 && row <= r2);
  const row = (index: number) => (
    <RowView key={index} row={index} data={rowAt(sheet, index)} below={props.styles ? rowAt(sheet, index + 1) : undefined} view={view} marks={marksIn(all, index)} on={rowsOn(index)} handle={props.fillHandle && main && chosen.length === 1 && index === Math.min(main.r2, geometry.rows - 1) && main.r2 < 1_048_575 && main.c2 < 16_383 ? main.c2 : -1} />
  );
  const shown: ReactNode[] = [];
  const seen = { r1: Math.max(area.r0, frozen.rows), r2: area.r1, c1: area.c0, c2: area.c1 };
  for (const merged of sheet.merges) if (merged.r1 < seen.r1 && merged.r1 >= frozen.rows && meets(merged, seen)) if (!shown.some((one) => (one as { key: string }).key === String(merged.r1))) shown.push(row(merged.r1));
  for (let index = seen.r1; index <= Math.min(area.r1, geometry.rows - 1); index += 1) if (geometry.height(index)) shown.push(row(index));
  const held: ReactNode[] = [];
  for (let index = 0; index < frozen.rows; index += 1) if (geometry.height(index)) held.push(row(index));
  const head = (col: number, offset: number) => geometry.width(col) ? (
    <div key={col} role="columnheader" aria-colindex={col + 1} className="bbmd-sheet-head" data-col={col} data-on={chosen.some(({ c1, c2 }) => col >= c1 && col <= c2) || undefined} style={{ left: geometry.left(col) + offset, width: geometry.width(col), height: geometry.headHeight }}>
      {colName(col)}
      <i data-size="col" data-index={col} />
    </div>
  ) : null;
  const heads: ReactNode[] = [];
  for (let col = Math.max(area.c0, frozen.cols); col <= area.c1; col += 1) heads.push(head(col, geometry.headWidth));

  return (
    <div
      ref={box}
      role="grid"
      aria-label={props.label}
      aria-rowcount={geometry.rows}
      aria-colcount={geometry.cols}
      aria-multiselectable
      className="bbmd-sheet"
      data-lines={sheet.gridlines || undefined}
      onScroll={() => {
        look();
        props.onScroll();
      }}
      onPointerDown={onPointerDown}
      onDoubleClick={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest("[data-own], button")) return;
        if (target.dataset.size) props.onResize(target.dataset.size as "row" | "col", Number(target.dataset.index), null);
        else if ("handle" in target.dataset) props.onOpen({ kind: "all", row: -1, col: -1 });
        else props.onOpen(placeAt(event.clientX, event.clientY));
      }}
      onContextMenu={(event) => {
        if ((event.target as HTMLElement).closest("[data-own]")) return;
        event.preventDefault();
        props.onMenu(placeAt(event.clientX, event.clientY), event.clientX, event.clientY);
      }}
    >
      <div className="bbmd-sheet-space" style={{ width: geometry.headWidth + geometry.left(geometry.cols), height: geometry.headHeight + geometry.top(geometry.rows) }}>
        <div className="bbmd-sheet-top" data-held={frozen.rows > 0 || undefined} style={{ height: geometry.headHeight + frozenHeight }}>
          <div role="row" className="bbmd-sheet-heads" style={{ height: geometry.headHeight }}>
            <div className="bbmd-sheet-corner" style={{ width: geometry.headWidth + frozenWidth, height: geometry.headHeight }}>
              <div role="columnheader" aria-label="Choose all" className="bbmd-sheet-head" style={{ left: 0, width: geometry.headWidth, height: geometry.headHeight }} />
              {Array.from({ length: frozen.cols }, (_, col) => head(col, geometry.headWidth))}
            </div>
            {heads}
          </div>
          <div className="bbmd-sheet-rows" style={{ top: geometry.headHeight, width: geometry.headWidth + geometry.left(geometry.cols) }}>{held}</div>
        </div>
        <div className="bbmd-sheet-rows" style={{ top: geometry.headHeight, width: geometry.headWidth + geometry.left(geometry.cols) }}>{shown}</div>
        {props.children}
        <i ref={flying} aria-hidden className="bbmd-sheet-flying" />
        {line ? <i aria-hidden className="bbmd-sheet-line" data-axis={line.axis} style={line.axis === "col" ? { left: line.at } : { top: line.at }} /> : null}
      </div>
    </div>
  );
});
export type { Cell };
