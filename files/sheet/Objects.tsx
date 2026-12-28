// The charts and pictures over the cells.
import { memo, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Chart, readChart, type ChartData } from "../office/chart";
import { imageType, toBase64 } from "../office/package";
import type { Doc } from "./open";
import { cellsOf, rowAt, type Anchor, type Book, type Drawing, type Scalar, type Sheet } from "./model";
import { parseRange } from "./refs";
import type { Geometry } from "./SheetGrid";
import { CHART_COLORS, chartDoc, followed } from "./xlsx";

const MOST_POINTS = 20_000;
function valuesAt(book: Book, own: Sheet, formula: string): Scalar[] | null {
  const cut = formula.lastIndexOf("!");
  const name = cut < 0 ? own.name : formula.slice(0, cut).replace(/^'|'$/g, "").replaceAll("''", "'");
  const sheet = book.sheets.find((one) => one.name.toLowerCase() === name.toLowerCase());
  const range = parseRange(formula.slice(cut + 1));
  if (!sheet || !range) return null;
  const values: Scalar[] = [];
  for (let row = range.r1; row <= Math.min(range.r2, Math.max(sheet.rowCount - 1, range.r1)) && values.length < MOST_POINTS; row += 1) {
    if (sheet.rows.get(row)?.hidden) continue;
    const cells = cellsOf(rowAt(sheet, row));
    for (let col = range.c1; col <= range.c2; col += 1) values.push(cells[col]?.v ?? null);
  }
  return values;
}
/** With what the cells have now, in place of what the file kept of them. */
function live(data: ChartData, book: Book, own: Sheet): ChartData {
  const numbers = (ref: string | null | undefined, old: (number | null)[]) => (ref ? (valuesAt(book, own, followed(ref, own.name, book.log))?.map((value) => (typeof value === "number" ? value : null)) ?? old) : old);
  return {
    ...data,
    series: data.series.map((one) => ({
      ...one,
      values: numbers(one.valuesRef, one.values),
      ...(one.xRef ? { x: numbers(one.xRef, one.x ?? []) } : {}),
      name: one.nameRef ? (valuesAt(book, own, followed(one.nameRef, own.name, book.log))?.map((value) => value ?? "").join(" ") || one.name) : one.name,
      // Dates and such have a look that only the file knows, so its texts stay as long as there are as many.
      categories: one.categoriesRef ? (valuesAt(book, own, followed(one.categoriesRef, own.name, book.log))?.map((value, i) => (typeof value === "number" && one.categories[i] !== undefined ? one.categories[i]! : String(value ?? ""))) ?? one.categories) : one.categories,
    })),
  };
}

const ChartView = memo(function ChartView({ doc, book, sheet, drawing, width, height, dark }: { doc: Doc; book: Book; sheet: Sheet; drawing: Drawing; width: number; height: number; dark: boolean }) {
  const kept = useMemo(() => {
    try {
      if (drawing.chart) return readChart(chartDoc(drawing.chart, book), (element) => doc.styles?.color(element) ?? null);
      return drawing.path && doc.file ? readChart(doc.file.xml(drawing.path), (element) => colorIn(doc, element)) : null;
    } catch {
      return null;
    }
  }, [doc, drawing.chart, drawing.path, drawing.chart ? book : null]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!kept || kept.kind === "other") return <span className="bbmd-object-word">{drawing.name || "Chart"}: this kind of chart is kept, but not shown</span>;
  const theme = doc.styles?.theme.slice(4, 10) ?? [];
  return <Chart data={drawing.chart ? kept : live(kept, book, sheet)} width={width} height={height} palette={drawing.chart || theme.length < 6 ? CHART_COLORS : theme} textColor={dark ? "#c9c9c9" : "#595959"} />;
});
const SCHEME: Record<string, number> = { lt1: 0, bg1: 0, dk1: 1, tx1: 1, lt2: 2, bg2: 2, dk2: 3, tx2: 3, accent1: 4, accent2: 5, accent3: 6, accent4: 7, accent5: 8, accent6: 9, hlink: 10, folHlink: 11 };
function colorIn(doc: Doc, element: Element): string | null {
  const color = element.firstElementChild;
  const value = color?.getAttribute("val");
  if (!color || !value) return null;
  const base = color.localName === "srgbClr" ? `#${value.toLowerCase()}` : color.localName === "schemeClr" ? (doc.styles?.theme[SCHEME[value] ?? -1] ?? null) : null;
  if (!base || !/^#[0-9a-f]{6}$/i.test(base)) return base;
  const part = (name: string) => Number(Array.from(color.children).find(({ localName }) => localName === name)?.getAttribute("val") ?? NaN) / 100_000;
  const [mod, off] = [part("lumMod"), part("lumOff")];
  if (Number.isNaN(mod) && Number.isNaN(off)) return base;
  return `#${[1, 3, 5].map((at) => Math.round(Math.min(255, parseInt(base.slice(at, at + 2), 16) * (Number.isNaN(mod) ? 1 : mod) + 255 * (Number.isNaN(off) ? 0 : off))).toString(16).padStart(2, "0")).join("")}`;
}

function Picture({ doc, drawing }: { doc: Doc; drawing: Drawing }) {
  const url = useMemo(() => {
    const bytes = drawing.path && doc.file?.bytes(drawing.path);
    const type = bytes ? imageType(drawing.path!) : null;
    return bytes && type ? `data:${type};base64,${toBase64(bytes)}` : null;
  }, [doc, drawing.path]);
  return url ? <img src={url} alt={drawing.name} draggable={false} /> : <span className="bbmd-object-word">{drawing.name || "A picture"} (not shown)</span>;
}

export function Objects(props: { doc: Doc; book: Book; sheet: Sheet; geometry: Geometry; dark: boolean; chosen: number | null; locked: boolean; onChoose(id: number | null): void; onPlace(id: number, anchor: Anchor): void; onOpen(id: number, at: Element): void; onMenu(id: number, x: number, y: number): void; onKey(event: React.KeyboardEvent): void }) {
  const { sheet, geometry } = props;
  const { zoom } = geometry;
  const [move, setMove] = useState<{ id: number; x: number; y: number; width: number; height: number } | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const placeOf = ({ anchor }: Drawing) => ({ x: geometry.left(anchor.col) + anchor.dx * zoom, y: geometry.top(anchor.row) + anchor.dy * zoom, width: anchor.width * zoom, height: anchor.height * zoom });
  const onDown = (event: ReactPointerEvent, drawing: Drawing) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    props.onChoose(drawing.id);
    if (props.locked) return;
    const grip = (event.target as HTMLElement).dataset.grip;
    const from = placeOf(drawing);
    let now = from;
    const onMove = (next: PointerEvent) => {
      const [dx, dy] = [next.clientX - event.clientX, next.clientY - event.clientY];
      if (now === from && Math.abs(dx) + Math.abs(dy) < 3) return;
      if (!grip) now = { ...from, x: Math.max(0, from.x + dx), y: Math.max(0, from.y + dy) };
      else {
        const [left, top] = [grip.includes("w"), grip.includes("n")];
        const width = Math.max(24, from.width + (left ? -dx : grip.includes("e") ? dx : 0));
        let height = Math.max(24, from.height + (top ? -dy : grip.includes("s") ? dy : 0));
        // Pictures keep their shape at the corners.
        if (drawing.kind === "image" && grip.length === 2 && !next.shiftKey) height = (width * from.height) / from.width;
        now = { width, height, x: left ? from.x + from.width - width : from.x, y: top ? from.y + from.height - height : from.y };
      }
      setMove({ id: drawing.id, ...now });
    };
    const end = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", end);
      stop.current = null;
      setMove(null);
    };
    const onUp = () => {
      end();
      if (now === from) return;
      const [row, col] = [geometry.rowAt(now.y), geometry.colAt(now.x)];
      props.onPlace(drawing.id, { row, col, dx: (now.x - geometry.left(col)) / zoom, dy: (now.y - geometry.top(row)) / zoom, width: Math.round(now.width / zoom), height: Math.round(now.height / zoom) });
    };
    stop.current = end;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", end);
  };
  return (
    <>
      {sheet.drawings.map((drawing) => {
        const place = move?.id === drawing.id ? move : placeOf(drawing);
        const isChosen = props.chosen === drawing.id;
        return (
          <div key={drawing.id} data-own tabIndex={0} role="group" aria-label={`${drawing.kind === "chart" ? "Chart" : "Picture"}${drawing.name ? `: ${drawing.name}` : ""}`} data-chosen={isChosen || undefined} data-kind={drawing.kind} className="bbmd-object" style={{ left: geometry.headWidth + place.x, top: geometry.headHeight + place.y, width: place.width, height: place.height }}
            onPointerDown={(event) => onDown(event, drawing)}
            onFocus={() => props.onChoose(drawing.id)}
            onKeyDown={props.onKey}
            onDoubleClick={(event) => props.onOpen(drawing.id, event.currentTarget)}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              props.onChoose(drawing.id);
              props.onMenu(drawing.id, event.clientX, event.clientY);
            }}>
            {drawing.kind === "chart" ? <ChartView doc={props.doc} book={props.book} sheet={sheet} drawing={drawing} width={place.width} height={place.height} dark={props.dark} /> : drawing.kind === "image" ? <Picture doc={props.doc} drawing={drawing} /> : <span className="bbmd-object-word">{drawing.name || "A shape"}</span>}
            {isChosen && !props.locked ? ["nw", "n", "ne", "e", "se", "s", "sw", "w"].map((grip) => <i key={grip} data-grip={grip} />) : null}
          </div>
        );
      })}
    </>
  );
}
