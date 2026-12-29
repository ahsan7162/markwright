// Sheets: Excel, CSV and TSV files. The book is a value that is never changed in place (model.ts), what people do with
// it is in edit.ts, and this file is the window: the keys, the tools, and what is typed.
import { areNumbers, isText, useKept } from "../../opener/place";
import { ruleOf, type Query } from "../../editor/query";
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ClipboardEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { useGlide } from "../../editor/glide";
import { Icon } from "../../editor/icons";
import { Tool } from "../../editor/Tool";
import type { Writer } from "../../opener/document-session";
import type { Part as SourcePart, Syntax } from "../../opener/source-lines";
import type { EditorProps } from "../editor";
import { extensionOf } from "../kinds";
import { Bar, Divider, FindReplace, NumberTool } from "../kit/bar";
import { mergeLines } from "../kit/merge";
import { useMoreTools } from "../kit/finder";
import { ColorDrop, Drop, Menu, Popup, type At, type Entry } from "../kit/popup";
import { Figure } from "../kit/figure";
import { SourcePane } from "../kit/SourcePane";
import { ColumnStats } from "../kit/stats";
import { Undo } from "../kit/undo";
import { allows, choicesFor, validationAt } from "./checks";
import { delimiterOf, scalarText } from "./csv";
import { ChartDialog, FilterPopup, FormatDialog, guessChart, LinkDialog, RulesDialog, SortDialog, ValidationDialog } from "./dialogs";
import * as edits from "./edit";
import type { BorderPlace, Clip, PasteHow, SortKey } from "./edit";
import { formatNumber, moreDecimals } from "./format";
import { cellAt, cellsOf, eachCell, filteredIn, isEmpty, keyOf, mergeAt, newId, rowAt, sheetOf, styleAt, widthOf, type Book, type Cell, type FilterRule, type Row, type RowInfo, type Sheet } from "./model";
import { Objects } from "./Objects";
import { docText, openDoc, toText, type Doc } from "./open";
import { fitColumn, fitRow, isDark, Rules } from "./paint";
import { cellName, colName, covers, has, isOne, MAX_COLS, MAX_ROWS, moveFormula, parseRange, quoteSheet, rangeName, selectionName, union, type Range } from "./refs";
import { Geometry, SheetGrid, type GridHandle, type Mark, type Place } from "./SheetGrid";
import { PLAIN, type LookChange } from "./styles";
import { callAt, isFormula, offersAt, partsOf, placeFor, turnFixed } from "./typing";

export { toText };
const isCsv = (path: string) => /^(csv|tsv)$/.test(extensionOf(path));
export const views = (path: string) => (isCsv(path) ? [{ value: "table", label: "Table" }, { value: "source", label: "Source" }] : []);

interface State {
  doc: Doc;
  book: Book;
  /** The sheet that is shown. */
  sheet: number;
  /** What is chosen, the last one last. */
  ranges: readonly Range[];
  row: number;
  col: number;
  /** The other end of the last range. */
  head: readonly [number, number];
}
interface Typing {
  sheet: number;
  row: number;
  col: number;
  text: string;
  /** Arrows leave the cell, unless it was opened to change what is there. */
  mode: "enter" | "edit";
  where: "cell" | "bar";
  /** The reference that a click or an arrow puts in. */
  pick: { from: number; to: number; row: number; col: number; head: readonly [number, number] } | null;
}
type Open =
  | { kind: "menu"; at: At; items: Entry[]; label: string }
  | { kind: "filter"; at: Element; col: number }
  | { kind: "stats"; at: At; col: number; range: Range; head: boolean }
  | { kind: "sort"; range: Range; hasHead: boolean }
  | { kind: "rules" | "validation" | "format" | "link" }
  | { kind: "note"; at: At; row: number; col: number }
  | { kind: "chart"; id: number | null };

const PART_COLORS = ["#1a73e8", "#e8710a", "#9334e6", "#188038", "#d01884", "#007b83"];
const FONTS = ["Aptos", "Arial", "Calibri", "Cambria", "Courier New", "Georgia", "Helvetica", "Tahoma", "Times New Roman", "Trebuchet MS", "Verdana"];
const isZooms = (value: unknown): value is Record<string, number> => typeof value === "object" && value !== null && areNumbers(Object.values(value));
const SEPARATORS = [[",", "Comma"], [";", "Semicolon"], ["\t", "Tab"], ["|", "Bar"]] as const;
const NUMBER_FORMATS: readonly (readonly [string, string])[] = [["General", "Automatic"], ["@", "Plain text"], ["#,##0.00", "Number"], ["0%", "Percent"], ["0.00E+00", "Scientific"], ["$#,##0.00", "Money"], ["$#,##0", "Money, rounded"], ["yyyy-mm-dd", "Date"], ["d mmm yyyy", "Date in words"], ["h:mm AM/PM", "Time"], ["yyyy-mm-dd hh:mm", "Date and time"], ["[h]:mm:ss", "Duration"]];
const CHOICE = "bbmd-cell-choice";
const at = (row: number, col: number): Range => ({ r1: row, c1: col, r2: row, c2: col });
const said = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
/** The keys as this computer has them. */
const MAC = typeof navigator !== "undefined" && /Mac|iP(hone|ad)/.test(navigator.platform);
/** The last cells copied here, to paste them with their looks and formulas. */
let clip: (Clip & { doc: Doc }) | null = null;

/** Quotes and what is between them, and a colour for every second field, so that columns can be told apart. */
const csvSyntax = (delimiter: string): Syntax => ({
  stateAfter: (line, state) => ((line.match(/"/g)?.length ?? 0) % 2 ? (state ? "" : "q") : state),
  partsOf: (line, state) => {
    const parts: SourcePart[] = [];
    let [quoted, field, from] = [state === "q", 0, 0];
    const push = (to: number) => to > from && parts.push([line.slice(from, to), quoted || line[from] === '"' ? "tag" : field % 2 ? "link" : ""]);
    for (let i = 0; i < line.length; i += 1) {
      if (line[i] === '"') quoted = !quoted;
      else if (line[i] === delimiter && !quoted) {
        push(i);
        parts.push([delimiter, "meta"]);
        from = i + 1;
        field += 1;
      }
    }
    push(line.length);
    return parts;
  },
});

export function Editor(props: EditorProps) {
  const [shown, setShown] = useState<{ view: string; text: string; id: number; delimiter?: string }>(() => ({ view: props.view, text: props.text, id: 0, delimiter: props.place.was("delimiter", isText) }));
  // The other view goes on with what this one has.
  if (shown.view !== props.view) setShown({ ...shown, view: props.view, text: props.writer.current?.getText() ?? props.text, id: shown.id + 1 });
  const extension = extensionOf(props.file.absPath);
  const syntax = useMemo(() => csvSyntax(shown.delimiter ?? (isCsv(props.file.absPath) ? delimiterOf(props.text, extension) : ",")), [props.file.absPath, props.text, extension, shown.delimiter]);
  if (props.view === "source") return <SourcePane key={shown.id} text={shown.text} label="Source" syntax={syntax} writer={props.writer} onDirty={props.onDirty} onChat={props.onChat} place={props.place} />;
  return <SheetWindow key={shown.id} {...props} text={shown.text} delimiter={shown.delimiter} onDelimiter={(delimiter) => {
    props.place.keep({ delimiter });
    setShown({ ...shown, delimiter, text: props.writer.current?.getText() ?? props.text, id: shown.id + 1 });
  }} />;
}

function SheetWindow(props: EditorProps & { text: string; delimiter?: string; onDelimiter(delimiter: string): void }) {
  const extension = extensionOf(props.file.absPath);
  const navigate = useBbNavigate();
  const [, draw] = useReducer((count: number) => count + 1, 0);
  const [start] = useState((): State => {
    const doc = openDoc(props.text, extension, props.delimiter);
    const own = doc.opened.sheets.find(({ name, hidden }) => name === props.place.was("sheet", isText) && !hidden);
    const [row = 0, col = 0, r1 = row, c1 = col, r2 = row, c2 = col] = props.place.was("cells", areNumbers) ?? [];
    const good = own || doc.opened.sheets.length === 1;
    return good ? { doc, book: doc.opened, sheet: own?.id ?? doc.first, ranges: [{ r1, c1, r2, c2 }], row, col, head: [r2, c2] } : { doc, book: doc.opened, sheet: doc.first, ranges: [at(0, 0)], row: 0, col: 0, head: [0, 0] };
  });
  const state = useRef(start);
  const history = useRef(new Undo<State>());
  const typing = useRef<Typing | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [chosenObject, setChosenObject] = useState<number | null>(null);
  const [painter, setPainter] = useState<Clip | null>(null);
  const [copied, setCopied] = useState<{ sheet: number; range: Range } | null>(null);
  const [zooms, setZooms] = useKept(props.place, "zooms", isZooms, {});
  const [reached, setReached] = useState({ rows: 0, cols: 0 });
  const [finding, setFinding] = useState({ open: false, focus: 0 });
  const [found, setFound] = useState<{ query: Query; all: { row: number; col: number }[]; at: number }>({ query: { text: "", matchCase: false }, all: [], at: 0 });
  const [offer, setOffer] = useState(0);
  const [offersClosed, setOffersClosed] = useState(false);
  const [naming, setNaming] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const grid = useRef<GridHandle>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const over = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  const toShow = useRef(false);
  const tabFrom = useRef<number | null>(null);
  const [dark, setDark] = useState(isDark);
  useEffect(() => {
    const seen = new MutationObserver(() => setDark(isDark()));
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
    return () => seen.disconnect();
  }, []);

  const now = state.current;
  const { doc, book } = now;
  const { styles, calc } = doc;
  const sheet = sheetOf(book, now.sheet);
  const filtered = useMemo(() => filteredIn(sheet), [sheet]);
  const main = now.ranges[now.ranges.length - 1]!;
  const active = cellAt(sheet, now.row, now.col);
  const look = styles?.look(styleAt(sheet, now.row, now.col)) ?? PLAIN;
  const locked = sheet.protected === true;
  const zoom = zooms[sheet.name] ?? sheet.zoom;
  const typed = typing.current;

  // ---- The state. ----

  const show = (next: Partial<State>, reveal = true) => {
    state.current = { ...state.current, ...next };
    toShow.current ||= reveal;
    draw();
  };
  const settle = (before: State, after: Book): Book => {
    const { doc: own } = before;
    let result = own.calc.update(before.book, after);
    own.at = result;
    if (own.calc.wantsLibrary) void withLibrary(own);
    if (own.calc.circular) toast.warning("A formula goes round in a circle: it needs its own result.");
    return result;
  };
  const withLibrary = async (own: Doc) => {
    try {
      const library = await import("@formulajs/formulajs");
      own.calc.setLibrary(library as unknown as Record<string, unknown>);
      const before = state.current;
      if (before.doc !== own) return;
      const worked = own.calc.all(before.book);
      own.at = worked;
      if (before.book === own.opened) own.opened = worked;
      show({ book: worked }, false);
    } catch {
      toast.error("Some functions couldn't be loaded, so their cells keep the last result.");
    }
  };
  useEffect(() => {
    if (start.doc.calc.wantsLibrary) void withLibrary(start.doc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Every edit comes through here. False: it wasn't done, and the user knows why. */
  const run = (change: (book: Book, sheet: number) => Book, select: Partial<State> = {}, key = ""): boolean => {
    const before = state.current;
    if (sheetOf(before.book, before.sheet).protected) {
      toast.error("This sheet is protected, so it can only be read.");
      return false;
    }
    try {
      const changed = change(before.book, before.sheet);
      if (changed === before.book) {
        if (Object.keys(select).length) show(select);
        return true;
      }
      const after = settle(before, changed);
      history.current.push(before, key);
      state.current = { ...before, ...select, book: after };
      if (!after.sheets.some(({ id }) => id === state.current.sheet)) state.current.sheet = after.sheets.find(({ hidden }) => !hidden)!.id;
      toShow.current ||= Object.keys(select).length > 0;
      setCopied(null);
      draw();
      props.onDirty();
      return true;
    } catch (cause) {
      toast.error(said(cause));
      return false;
    }
  };
  const step = (which: "undo" | "redo") => {
    if (typing.current) return leave();
    const before = state.current;
    const next = history.current[which](before);
    if (!next) return;
    if (next.doc === before.doc) next.doc.calc.follow(before.book, next.book);
    else next.doc.calc.follow(next.doc.at, next.book);
    next.doc.at = next.book;
    setChosenObject(null);
    setCopied(null);
    show(next);
    props.onDirty();
    focus();
  };

  const focus = () => field.current?.focus({ preventScroll: true });
  const { writer } = props;
  const api = useRef<Writer>(null!);
  api.current = {
    getText: () => docText(state.current.doc, state.current.book),
    ...(doc.file ? { textForSave: async () => ({ text: await state.current.doc.file!.writeLater(state.current.book, state.current.doc.opened), proven: true }) } : {}),
    undo: () => step("undo"),
    command: (command) => void (command === "find" && openFind()),
    goTo: (where) => goTo(where),
    applyExternal: (text) => {
      const before = state.current;
      if (text === docText(before.doc, before.book)) return true;
      try {
        const next = openDoc(text, extension);
        const name = sheetOf(before.book, before.sheet).name;
        typing.current = null;
        history.current.push(before);
        setChosenObject(null);
        show({ doc: next, book: next.opened, sheet: next.opened.sheets.find((one) => one.name === name && !one.hidden)?.id ?? next.first }, false);
        if (next.calc.wantsLibrary) void withLibrary(next);
        return true;
      } catch {
        return false;
      }
    },
    merge: (base, theirs) => {
      const { doc: own, book: mine } = state.current;
      if (own.file) return "can't";
      const merged = mergeLines(base, docText(own, mine), theirs);
      return merged !== null && api.current.applyExternal(merged) ? "merged" : "can't";
    },
    saved: () => {},
  };
  useEffect(() => {
    writer.current = {
      getText: () => api.current.getText(),
      ...(start.doc.file ? { textForSave: () => api.current.textForSave!() } : {}),
      undo: () => api.current.undo!(),
      command: (command) => api.current.command!(command),
      goTo: (where) => api.current.goTo!(where),
      applyExternal: (text, how) => api.current.applyExternal(text, how),
      merge: (base, theirs) => api.current.merge!(base, theirs),
      saved: (text) => api.current.saved(text),
    };
    return () => void (writer.current = null);
  }, [writer, start]);

  // ---- What is drawn. ----

  const heights = useRef({ of: new WeakMap<Row, number | null>(), cols: sheet.cols, last: new Map<number, RowInfo>() as ReadonlyMap<number, RowInfo>, from: sheet.rows, extra: "" });
  /** Rows with text on more lines, or large text, are as high as it needs. The file doesn't always say how high. */
  const seen = useMemo((): Sheet => {
    if (!styles || sheet.rowCount > 2000) return sheet;
    const own = heights.current;
    if (own.cols !== sheet.cols) Object.assign(own, { of: new WeakMap(), cols: sheet.cols });
    const fitted: [number, number][] = [];
    for (let row = 0; row < sheet.rowCount; row += 1) {
      const data = rowAt(sheet, row);
      const info = sheet.rows.get(row);
      if (!data || info?.height !== undefined || info?.hidden) continue;
      let height = own.of.get(data);
      if (height === undefined) own.of.set(data, (height = fitRow(sheet, row, styles, (col) => widthOf(sheet, col), book.date1904, cellsOf(data))));
      if (height !== null) fitted.push([row, height]);
    }
    const extra = `${sheet.id}:${fitted.join()}`;
    if (own.extra !== extra || own.from !== sheet.rows) {
      const rows = new Map(sheet.rows);
      for (const [row, height] of fitted) rows.set(row, { ...rows.get(row), height });
      Object.assign(own, { extra, from: sheet.rows, last: rows });
    }
    return fitted.length ? { ...sheet, rows: own.last } : sheet;
  }, [sheet, styles, book.date1904]);
  const size = { rows: Math.min(MAX_ROWS, Math.max(100, sheet.rowCount + 30, reached.rows, main.r2 < MAX_ROWS - 1 ? main.r2 + 10 : 0)), cols: Math.min(MAX_COLS, Math.max(26, sheet.colCount + 4, reached.cols, main.c2 < MAX_COLS - 1 ? main.c2 + 3 : 0)) };
  const geometry = useMemo(() => new Geometry(seen, size.rows, size.cols, zoom), [seen.rows, seen.cols, seen.defaultHeight, seen.defaultWidth, sheet.id, size.rows, size.cols, zoom]); // eslint-disable-line react-hooks/exhaustive-deps
  const rules = useMemo(() => new Rules(book, sheet, styles, calc), [book, sheet, styles, calc]);

  const parts = typed && isFormula(typed.text) ? partsOf(typed.text) : [];
  const marks: Mark[] = [];
  if (!typed || typed.sheet === sheet.id) marks.push(...now.ranges.map((range): Mark => ({ range, kind: "chosen" })), { range: edits.withMerges(sheet, at(now.row, now.col)), kind: "active" });
  if (copied?.sheet === sheet.id) marks.push({ range: copied.range, kind: "copied" });
  parts.forEach((part, i) => {
    if ((part.sheet ?? sheetOf(book, typed!.sheet).name).toLowerCase() === sheet.name.toLowerCase()) marks.push({ range: part.range, kind: "part", color: PART_COLORS[i % PART_COLORS.length] });
  });
  if (finding.open) for (const { row, col } of found.all.slice(0, 500)) marks.push({ range: at(row, col), kind: "found" });

  /** The field of the cell goes where the cell is. */
  const placeField = () => {
    const [handle, box, input] = [grid.current, over.current, field.current];
    if (!handle || !box || !input) return;
    const { headWidth, headHeight } = geometry;
    const own = typing.current && typing.current.sheet === state.current.sheet ? typing.current : state.current;
    const place = handle.rect(edits.withMerges(sheetOf(state.current.book, state.current.sheet), at(own.row, own.col)));
    Object.assign(box.style, { left: `${headWidth}px`, top: `${headHeight}px` });
    const isOpen = typing.current?.sheet === state.current.sheet;
    const room = [handle.element.clientWidth - headWidth, handle.element.clientHeight - headHeight] as const;
    // Out of sight the browser would scroll to it.
    const [x, y] = isOpen ? [place.left - headWidth, place.top - headHeight] : [Math.min(Math.max(0, place.left - headWidth), room[0] - 10), Math.min(Math.max(0, place.top - headHeight), room[1] - 10)];
    Object.assign(input.style, { left: `${x}px`, top: `${y}px`, minWidth: `${isOpen ? place.width + 1 : 1}px`, minHeight: `${isOpen ? place.height + 1 : 1}px`, maxWidth: `${isOpen ? Math.max(place.width + 1, room[0] - x - 8) : 1}px`, maxHeight: `${isOpen ? Math.max(place.height + 1, room[1] - y - 8) : 1}px` });
    const card = box.querySelector<HTMLElement>(".bbmd-cell-card");
    if (card) Object.assign(card.style, { left: `${Math.max(4, Math.min(place.left - headWidth, room[0] - card.offsetWidth - 8))}px`, top: `${place.top + place.height - headHeight + 5}px` });
    const arrow = box.querySelector<HTMLElement>(`.${CHOICE}`);
    if (arrow) Object.assign(arrow.style, { left: `${place.left + place.width - headWidth}px`, top: `${place.top - headHeight}px`, height: `${Math.min(place.height, 26)}px` });
  };
  useLayoutEffect(() => {
    if (toShow.current) {
      toShow.current = false;
      const { row, col, head, ranges } = state.current;
      const last = ranges[ranges.length - 1]!;
      const pick = typing.current?.pick;
      const [r, c] = pick ? pick.head : isOne(last) ? [row, col] : head;
      // Of a whole row or column the other direction stays where it is.
      grid.current?.reveal(last.r2 >= MAX_ROWS - 1 && !pick ? geometry.rowAt(grid.current.element.scrollTop + geometry.top(sheet.frozen.rows)) : r, last.c2 >= MAX_COLS - 1 && !pick ? geometry.colAt(grid.current.element.scrollLeft + geometry.left(sheet.frozen.cols)) : c);
    }
    placeField();
    if (caret.current !== null && typing.current) {
      const input = typing.current.where === "bar" ? bar.current! : field.current!;
      if (document.activeElement !== input) input.focus({ preventScroll: true });
      input.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
  });
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(placeField);
    observer.observe(grid.current!.element);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Choosing. ----

  const choose = (row: number, col: number, how: "one" | "extend" | "add" = "one", whole: Place["kind"] = "cell") => {
    const { ranges, row: r, col: c } = state.current;
    const own = sheetOf(state.current.book, state.current.sheet);
    row = Math.max(0, Math.min(MAX_ROWS - 1, row));
    col = Math.max(0, Math.min(MAX_COLS - 1, col));
    const span = (from: Range, to: Range): Range => {
      const all = union(from, to);
      return edits.withMerges(own, whole === "row" ? { ...all, c1: 0, c2: MAX_COLS - 1 } : whole === "col" ? { ...all, r1: 0, r2: MAX_ROWS - 1 } : whole === "all" ? { r1: 0, c1: 0, r2: MAX_ROWS - 1, c2: MAX_COLS - 1 } : all);
    };
    setChosenObject(null);
    if (how === "extend") show({ ranges: [...ranges.slice(0, -1), span(at(r, c), at(row, col))], head: [row, col] });
    else {
      const first = mergeAt(own, row, col);
      const [ar, ac] = whole === "row" ? [row, 0] : whole === "col" ? [0, col] : whole === "all" ? [0, 0] : first ? [first.r1, first.c1] : [row, col];
      show({ ranges: [...(how === "add" ? ranges : []), span(at(row, col), at(row, col))], row: ar, col: ac, head: [row, col] });
    }
  };
  /** One step from a place, over rows and columns that are hidden. */
  const next = (own: Sheet, row: number, col: number, down: number, right: number): [number, number] => {
    const merged = mergeAt(own, row, col);
    if (merged) [row, col] = [down > 0 ? merged.r2 : merged.r1, right > 0 ? merged.c2 : merged.c1];
    do [row, col] = [row + down, col + right];
    while ((down && own.rows.get(row)?.hidden) || (right && own.cols.get(col)?.hidden));
    return row < 0 || col < 0 || row >= MAX_ROWS || col >= MAX_COLS ? (merged ? [merged.r1, merged.c1] : [Math.max(0, row - down), Math.max(0, col - right)]) : [row, col];
  };
  /** To the end of the cells that are together, or to the next ones. */
  const edge = (own: Sheet, row: number, col: number, down: number, right: number): [number, number] => {
    const full = (r: number, c: number) => !isEmpty(cellAt(own, r, c));
    const [lastRow, lastCol] = [Math.max(own.rowCount - 1, row), Math.max(own.colCount - 1, col)];
    const inside = (r: number, c: number) => r >= 0 && c >= 0 && r <= lastRow && c <= lastCol;
    let [r, c] = [row + down, col + right];
    if (!inside(r, c)) return [row, col];
    if (full(row, col) && full(r, c)) {
      while (inside(r + down, c + right) && full(r + down, c + right)) [r, c] = [r + down, c + right];
      return [r, c];
    }
    while (inside(r, c) && !full(r, c)) [r, c] = [r + down, c + right];
    return inside(r, c) ? [r, c] : [Math.max(0, Math.min(r, lastRow)), Math.max(0, Math.min(c, lastCol))];
  };
  const go = (down: number, right: number, how: "one" | "extend" = "one", far = false) => {
    const { row, col, head, ranges } = state.current;
    const own = sheetOf(state.current.book, state.current.sheet);
    const last = ranges[ranges.length - 1]!;
    const [r, c] = how === "extend" ? head : [row, col];
    const [nr, nc] = far ? edge(own, r, c, down, right) : next(own, r, c, down, right);
    if (how === "extend") {
      const all = { ...union(at(row, col), at(nr, nc)) };
      if (last.r2 >= MAX_ROWS - 1 && last.r1 === 0) Object.assign(all, { r1: 0, r2: MAX_ROWS - 1 });
      if (last.c2 >= MAX_COLS - 1 && last.c1 === 0) Object.assign(all, { c1: 0, c2: MAX_COLS - 1 });
      show({ ranges: [...ranges.slice(0, -1), edits.withMerges(own, all)], head: [nr, nc] });
    } else choose(nr, nc);
  };
  /** Enter and Tab go round in what is chosen, or on from here. */
  const onward = (down: number, right: number) => {
    const { row, col, ranges } = state.current;
    const own = sheetOf(state.current.book, state.current.sheet);
    const last = ranges[ranges.length - 1]!;
    const first = mergeAt(own, last.r1, last.c1);
    if (isOne(last) || (first && covers(first, last))) {
      if (right) tabFrom.current ??= col;
      const [r, c] = next(own, row, col, down, right);
      choose(r, down && tabFrom.current !== null ? tabFrom.current : c);
      if (down) tabFrom.current = null;
      return;
    }
    let [r, c] = [row, col];
    const [r2, c2] = [Math.min(last.r2, Math.max(last.r1, own.rowCount - 1)), Math.min(last.c2, Math.max(last.c1, own.colCount - 1))];
    for (let i = 0; i < 10_000; i += 1) {
      [r, c] = [r + down, c + right];
      if (r > r2) [r, c] = [last.r1, c === c2 ? last.c1 : c + 1];
      else if (r < last.r1) [r, c] = [r2, c === last.c1 ? c2 : c - 1];
      if (c > c2) [c, r] = [last.c1, r === r2 ? last.r1 : r + 1];
      else if (c < last.c1) [c, r] = [c2, r === last.r1 ? r2 : r - 1];
      const merged = mergeAt(own, r, c);
      if (!own.rows.get(r)?.hidden && !own.cols.get(c)?.hidden && (!merged || (merged.r1 === r && merged.c1 === c))) break;
    }
    show({ row: r, col: c });
  };
  const showSheet = (id: number) => {
    if (typing.current && !isFormula(typing.current.text) && !commit()) return;
    if (state.current.sheet === id) return;
    setReached({ rows: 0, cols: 0 });
    setFound((old) => ({ ...old, all: [], at: 0 }));
    setChosenObject(null);
    places.current.set(state.current.sheet, { ranges: state.current.ranges, row: state.current.row, col: state.current.col, head: state.current.head, scroll: [grid.current!.element.scrollLeft, grid.current!.element.scrollTop] });
    const known = places.current.get(id);
    show({ sheet: id, ...(known ? { ranges: known.ranges, row: known.row, col: known.col, head: known.head } : { ranges: [at(0, 0)], row: 0, col: 0, head: [0, 0] as const }) }, false);
    scrollTo.current = known?.scroll ?? [0, 0];
  };
  const places = useRef(new Map<number, Pick<State, "ranges" | "row" | "col" | "head"> & { scroll: [number, number] }>());
  const scrollTo = useRef<readonly number[] | null>(props.place.was("scroll", areNumbers) ?? null);
  useLayoutEffect(() => {
    if (scrollTo.current) grid.current!.element.scrollTo(scrollTo.current[0]!, scrollTo.current[1]!);
    scrollTo.current = null;
  }, [sheet.id]);

  useEffect(() => props.place.keep({ sheet: sheet.name, cells: [now.row, now.col, main.r1, main.c1, main.r2, main.c2] }), [props.place, sheet.name, now.row, now.col, main]);

  // ---- Typing. ----

  const type = (text: string | null, mode: Typing["mode"], where: Typing["where"] = "cell") => {
    const { row, col } = state.current;
    const own = sheetOf(state.current.book, state.current.sheet);
    if (own.protected) return void toast.error("This sheet is protected, so it can only be read.");
    const full = text ?? edits.editable(cellAt(own, row, col), styles, book.date1904);
    typing.current = { sheet: own.id, row, col, text: full, mode, where, pick: null };
    caret.current = full.length;
    setOffersClosed(false);
    setCopied(null);
    grid.current?.reveal(row, col);
    draw();
  };
  const leave = () => {
    const own = typing.current;
    typing.current = null;
    if (own && state.current.sheet !== own.sheet) show({ sheet: own.sheet, ranges: [at(own.row, own.col)], row: own.row, col: own.col, head: [own.row, own.col] });
    if (bar.current && document.activeElement === bar.current) focus();
    draw();
  };
  /** Puts what was typed in the cell. False: it can't be, and the user can go on with it. */
  const commit = (all = false): boolean => {
    const own = typing.current;
    if (!own) return true;
    const before = state.current;
    const on = sheetOf(before.book, own.sheet);
    if (!all && own.text === edits.editable(cellAt(on, own.row, own.col), styles, before.book.date1904)) {
      leave();
      return true;
    }
    let cell: Cell | undefined;
    try {
      cell = edits.typedCell(before.book, on, own.row, own.col, own.text, styles);
      const validation = validationAt(on, own.row, own.col);
      if (validation && cell && cell.f === undefined && !allows(calc, before.book, on, validation, own.row, own.col, cell.v)) {
        const words = validation.error || "This cell can't have that value.";
        if (validation.style === "stop") throw new Error(words);
        toast.warning(words);
      }
    } catch (cause) {
      toast.error(said(cause));
      return false;
    }
    typing.current = null;
    const here = before.sheet === own.sheet ? {} : { sheet: own.sheet, ranges: [at(own.row, own.col)], row: own.row, col: own.col, head: [own.row, own.col] as const };
    state.current = { ...before, ...here };
    const done = run((from, id) => {
      const cells: edits.Put[] = [];
      if (all) for (const range of before.ranges) {
        if (edits.sizeOf(range) > 200_000) throw new Error("That is too many cells at once.");
        for (let row = range.r1; row <= range.r2; row += 1) if (!filtered?.(row)) for (let col = range.c1; col <= range.c2; col += 1) cells.push([row, col, cell && { ...cell, s: styleAt(on, row, col) || cell.s, ...(cell.f === undefined ? {} : { f: moveFormula(cell.f, row - own.row, col - own.col), v: null }) }]);
      } else cells.push([own.row, own.col, cell]);
      const put = edits.put(from, id, cells);
      // A row that Excel made as high as its text needed does the same here.
      const info = on.rows.get(own.row);
      return styles && info?.height !== undefined && !info.custom && !info.hidden && styles.look(cell?.s ?? 0).wrap ? edits.setLines(put, id, "row", own.row, own.row, { height: undefined }) : put;
    });
    if (!done) typing.current = own;
    draw();
    return done;
  };
  const setTyped = (text: string, place: number | null, pick: Typing["pick"] = null) => {
    if (!typing.current) return;
    typing.current = { ...typing.current, text, pick };
    if (place !== null) caret.current = place;
    setOffer(0);
    setOffersClosed(false);
    draw();
  };
  const input = () => (typing.current?.where === "bar" ? bar.current! : field.current!);
  /** Puts a reference to these cells in the formula. False: there is no place for one. */
  const pickCells = (row: number, col: number, extend: boolean, whole: Place["kind"] = "cell"): boolean => {
    const own = typing.current;
    if (!own) return false;
    const place = own.pick ?? placeFor(own.text, input().selectionStart);
    if (!place) return false;
    const from = extend && own.pick ? own.pick : { row, col };
    let range = edits.withMerges(sheet, union(at(from.row, from.col), at(row, col)));
    if (whole === "col") range = { ...range, r1: 0, r2: MAX_ROWS - 1 };
    if (whole === "row") range = { ...range, c1: 0, c2: MAX_COLS - 1 };
    const name = `${state.current.sheet === own.sheet ? "" : `${quoteSheet(sheet.name)}!`}${selectionName(range, MAX_ROWS, MAX_COLS)}`;
    toShow.current = true;
    setTyped(own.text.slice(0, place.from) + name + own.text.slice(place.to), place.from + name.length, { from: place.from, to: place.from + name.length, row: from.row, col: from.col, head: [row, col] });
    return true;
  };

  const names = useMemo(() => [...book.names.filter(({ hidden }) => !hidden).map(({ name }) => name), ...book.sheets.flatMap(({ tables }) => tables.map(({ name }) => name))], [book.names, book.sheets]);
  const place = typed ? (caret.current ?? (input()?.selectionStart ?? typed.text.length)) : 0;
  const offers = typed && !offersClosed && !typed.pick ? offersAt(typed.text, Math.min(place, typed.text.length), names) : null;
  const call = typed && !offers ? callAt(typed.text, place) : null;
  const take = (index: number) => {
    const own = offers!.names[index]!;
    const words = own.isFunction ? `${own.name}(` : own.name;
    setTyped(typed!.text.slice(0, offers!.from) + words + typed!.text.slice(place), offers!.from + words.length);
  };

  // ---- What the keys and tools do. ----

  const ranges = now.ranges;
  const setLook = (change: LookChange, key = "") => styles && run((from, id) => edits.setLook(from, id, state.current.ranges, styles, change), {}, key);
  const toggle = (what: "bold" | "italic" | "underline" | "strike" | "wrap") => setLook({ [what]: !look[what] });
  const setFormat = (format: string) => setLook({ format });
  const addLines = (axis: "row" | "col", after: boolean) => {
    const [from, to] = axis === "row" ? [main.r1, main.r2] : [main.c1, main.c2];
    const by = Math.min(to - from + 1, 1000);
    const place = after ? to + 1 : from;
    run((old, id) => edits.shift(old, id, axis, place, by), axis === "row" ? { ranges: [{ r1: place, r2: place + by - 1, c1: 0, c2: MAX_COLS - 1 }], row: place, head: [place, 0] } : { ranges: [{ c1: place, c2: place + by - 1, r1: 0, r2: MAX_ROWS - 1 }], col: place, head: [0, place] });
  };
  const dropLines = (axis: "row" | "col") => {
    const lines = ranges.map(({ r1, r2, c1, c2 }) => (axis === "row" ? ([r1, Math.min(r2, Math.max(r1, sheet.rowCount - 1))] as const) : ([c1, Math.min(c2, Math.max(c1, sheet.colCount - 1))] as const))).sort((a, b) => b[0] - a[0]);
    let kept = 0;
    const done = run((old, id) => {
      let [book2, last] = [old, Infinity];
      for (const [from, end] of lines) {
        const to = Math.min(end, last - 1);
        if (from < last && axis === "row") {
          const dropped = edits.dropRows(book2, id, from, to);
          book2 = dropped.book;
          kept += dropped.kept;
        } else if (from < last) book2 = edits.shift(book2, id, axis, from, -(to - from + 1));
        last = from;
      }
      return book2;
    }, { ranges: [at(now.row, now.col)], head: [now.row, now.col] });
    if (done && kept) toast(`${kept.toLocaleString()} rows that the filter hides were kept.`);
  };
  const setLines = (axis: "row" | "col", info: Parameters<typeof edits.setLines>[5]) => run((old, id) => ranges.reduce((book2, range) => edits.setLines(book2, id, axis, axis === "row" ? range.r1 : range.c1, axis === "row" ? range.r2 : range.c2, info), old));
  const showHidden = (axis: "row" | "col") => void run((old, id) => edits.setLines(old, id, axis, Math.max(0, (axis === "row" ? main.r1 : main.c1) - 1), (axis === "row" ? main.r2 : main.c2) + 1, { hidden: undefined }));
  const fit = (axis: "row" | "col", lines: readonly [number, number][]) => run((old, id) => {
    const own = sheetOf(old, id);
    return lines.reduce((book2, [from, to]) => {
      for (let line = from; line <= Math.min(to, axis === "row" ? own.rowCount - 1 : own.colCount - 1); line += 1) book2 = edits.setLines(book2, id, axis, line, line, axis === "row" ? { height: undefined, custom: undefined } : { width: fitColumn(own, line, styles, (cell) => edits.shown(cell, styles, old.date1904)) });
      return book2;
    }, old);
  });
  const freeze = (rows: number, cols: number) => run((old, id) => edits.change(old, id, { frozen: { rows, cols } }));
  /** What is chosen, or all cells around it when it is one. */
  const area = (): Range => (isOne(main) || mergeAt(sheet, main.r1, main.c1) ? edits.around(sheet, now.row, now.col) : { ...main, r2: Math.min(main.r2, Math.max(main.r1, sheet.rowCount - 1)), c2: Math.min(main.c2, Math.max(main.c1, sheet.colCount - 1)) });
  const hasHead = (range: Range) => {
    if (range.r2 === range.r1) return false;
    for (let col = range.c1; col <= range.c2; col += 1) if (typeof cellAt(sheet, range.r1, col)?.v !== "string") return false;
    for (let col = range.c1; col <= range.c2; col += 1) if (typeof cellAt(sheet, range.r1 + 1, col)?.v !== "string") return true;
    return styles !== null && styles.look(cellAt(sheet, range.r1, range.c1)?.s ?? 0).bold && !styles.look(cellAt(sheet, range.r1 + 1, range.c1)?.s ?? 0).bold;
  };
  const sortBy = (range: Range, keys: readonly SortKey[], head: boolean) => run((old, id) => {
    const own = sheetOf(old, id);
    const sorted = edits.sort(old, id, head ? { ...range, r1: range.r1 + 1 } : range, keys);
    // The rows that a filter hides are others now.
    return own.filter?.columns.size ? edits.setFilter(sorted, id, own.filter, styles) : sorted;
  });
  /** Rows stay together: of one column, or a part of one, the cells beside it are sorted along. */
  const sortArea = (): Range => {
    const range = area();
    if (range.c1 !== range.c2) return range;
    const { filter } = sheet;
    if (filter && now.col >= filter.range.c1 && now.col <= filter.range.c2 && range.r1 <= filter.range.r2) return { ...filter.range, r2: Math.min(filter.range.r2, sheet.rowCount - 1) };
    if (doc.file === null && main.r2 >= MAX_ROWS - 1) return { r1: 0, c1: 0, r2: Math.max(0, sheet.rowCount - 1), c2: Math.max(0, sheet.colCount - 1) };
    let row = range.r1;
    while (row < range.r2 && isEmpty(cellAt(sheet, row, now.col))) row += 1;
    const whole = edits.around(sheet, row, now.col);
    return main.r2 >= MAX_ROWS - 1 ? whole : { ...range, c1: whole.c1, c2: whole.c2 };
  };
  const quickSort = (down: boolean) => {
    const range = sortArea();
    sortBy(range, [{ col: now.col, down }], sheet.filter?.range.r1 === range.r1 || sheet.frozen.rows === range.r1 + 1 || hasHead(range));
  };
  const filterBy = (range: Range, col: number, rule: FilterRule | null) => run((old, id) => {
    const filter = sheetOf(old, id).filter ?? { range, columns: new Map() };
    const columns = new Map(filter.columns);
    if (rule) columns.set(col - filter.range.c1, rule);
    else columns.delete(col - filter.range.c1);
    return edits.setFilter(old, id, { ...filter, columns }, styles);
  });
  const showStats = () => {
    const { col } = state.current;
    const range = sortArea();
    const head = sheet.filter?.range.r1 === range.r1 || sheet.frozen.rows === range.r1 + 1 || hasHead(range);
    const box = grid.current!.element.getBoundingClientRect();
    const rect = grid.current!.rect(at(range.r1, col));
    setOpen({ kind: "stats", at: { x: box.left + Math.max(0, rect.left), y: box.top + Math.max(0, rect.top) + rect.height + 4 }, col, range, head });
  };
  const toggleFilter = () => run((old, id) => {
    const own = sheetOf(old, id);
    if (own.filter) return edits.setFilter(old, id, null, styles);
    const range = area();
    if (range.r1 === range.r2) throw new Error("Choose the cells to filter, with their titles in the first row.");
    return edits.setFilter(old, id, { range, columns: new Map() }, styles);
  });
  const total = (name: string) => {
    if (typing.current || locked) return;
    if (!isOne(main) && !mergeAt(sheet, main.r1, main.c1)) {
      // Below each column that is chosen.
      const range = area();
      const free = Array.from({ length: range.c2 - range.c1 + 1 }, (_, i) => isEmpty(cellAt(sheet, range.r2, range.c1 + i))).every(Boolean);
      const row = free ? range.r2 : range.r2 + 1;
      const last = free ? range.r2 - 1 : range.r2;
      // Of what the filter shows, as Excel does it.
      const sum = sheet.filter?.columns.size ? `SUBTOTAL(${{ SUM: 9, AVERAGE: 1, COUNT: 2, MAX: 4, MIN: 5 }[name]},` : `${name}(`;
      run((old, id) => edits.put(old, id, Array.from({ length: range.c2 - range.c1 + 1 }, (_, i): edits.Put => [row, range.c1 + i, { v: null, f: `${sum}${rangeName({ r1: range.r1, r2: last, c1: range.c1 + i, c2: range.c1 + i })})`, s: styleAt(sheet, last, range.c1 + i) }])), { ranges: [{ r1: row, r2: row, c1: range.c1, c2: range.c2 }], row, col: range.c1, head: [row, range.c2] });
      return;
    }
    const isNumber = (row: number, col: number) => row >= 0 && col >= 0 && typeof cellAt(sheet, row, col)?.v === "number";
    let range: Range | null = null;
    if (isNumber(now.row - 1, now.col)) {
      let top = now.row - 1;
      while (isNumber(top - 1, now.col)) top -= 1;
      range = { r1: top, r2: now.row - 1, c1: now.col, c2: now.col };
    } else if (isNumber(now.row, now.col - 1)) {
      let left = now.col - 1;
      while (isNumber(now.row, left - 1)) left -= 1;
      range = { r1: now.row, r2: now.row, c1: left, c2: now.col - 1 };
    }
    const text = `=${name}(${range ? rangeName(range) : ""})`;
    type(text, "enter");
    caret.current = text.length - 1;
    if (range) typing.current = { ...typing.current!, pick: { from: name.length + 2, to: text.length - 1, row: range.r1, col: range.c1, head: [range.r2, range.c2] } };
  };

  const clipOf = (cut: boolean): (Clip & { doc: Doc }) | null => {
    if (ranges.length > 1) {
      toast.error("Copy one group of cells at a time.");
      return null;
    }
    return { doc, book, sheet: sheet.id, range: main, cut, text: edits.rangeText(book, sheet.id, main, styles) };
  };
  const htmlOf = ({ range }: Clip): string | null => {
    const cells = { r1: range.r1, c1: range.c1, r2: Math.min(range.r2, Math.max(range.r1, sheet.rowCount - 1)), c2: Math.min(range.c2, Math.max(range.c1, sheet.colCount - 1)) };
    if (edits.sizeOf(cells) > 20_000) return null;
    const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;").replaceAll("\n", "<br>");
    let html = "<table>";
    for (let row = cells.r1; row <= cells.r2; row += 1) {
      if (sheet.rows.get(row)?.hidden) continue;
      html += "<tr>";
      for (let col = cells.c1; col <= cells.c2; col += 1) {
        const merged = mergeAt(sheet, row, col);
        if (merged && (merged.r1 !== row || merged.c1 !== col)) continue;
        const own2 = styles?.look(styleAt(sheet, row, col)) ?? PLAIN;
        const css = [own2.bold && "font-weight:700", own2.italic && "font-style:italic", own2.underline && "text-decoration:underline", own2.color && `color:${own2.color}`, own2.fill && `background:${own2.fill}`, own2.align && `text-align:${own2.align}`].filter(Boolean).join(";");
        html += `<td${merged ? ` rowspan="${merged.r2 - merged.r1 + 1}" colspan="${merged.c2 - merged.c1 + 1}"` : ""}${css ? ` style="${css}"` : ""}>${escape(edits.shown(cellAt(sheet, row, col), styles, book.date1904))}</td>`;
      }
      html += "</tr>";
    }
    return `${html}</table>`;
  };
  const onCopy = (event: ClipboardEvent, cut: boolean) => {
    if (typing.current) return;
    event.preventDefault();
    const own = clipOf(cut);
    if (!own) return;
    event.clipboardData.setData("text/plain", own.text);
    const html = htmlOf(own);
    if (html) event.clipboardData.setData("text/html", html);
    clip = own;
    setCopied({ sheet: sheet.id, range: main });
  };
  const copyByMenu = async (cut: boolean) => {
    const own = clipOf(cut);
    if (!own) return;
    clip = own;
    setCopied({ sheet: sheet.id, range: main });
    focus();
    try {
      const html = htmlOf(own);
      if (html && typeof ClipboardItem !== "undefined") await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([own.text], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) })]);
      else await navigator.clipboard.writeText(own.text);
    } catch {
      // It can still be pasted here.
    }
  };
  const pasteHere = (text: string, how: PasteHow) => {
    const own = clip && clip.doc === doc && clip.text.replace(/\r\n?/g, "\n") === text.replace(/\r\n?/g, "\n") && (!clip.cut || clip.book === book) ? clip : null;
    let range = main;
    const done = run((old, id) => {
      const result = own ? edits.paste(old, id, main, own, own.cut ? "all" : how, styles) : edits.pasteText(old, id, main, how === "turned" ? edits.turned(edits.readTabs(text)) : edits.readTabs(text), styles);
      range = result.range;
      return result.book;
    });
    if (!done) return;
    if (own?.cut) clip = null;
    else if (own) setCopied({ sheet: own.sheet, range: own.range });
    show({ ranges: [range], row: range.r1, col: range.c1, head: [range.r2, range.c2] });
  };
  const pasteByMenu = async (how: PasteHow) => {
    focus();
    let text = clip?.text ?? "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      if (!clip) return void toast.error(`Press ${MAC ? "⌘" : "Ctrl+"}V to paste here.`);
    }
    if (text) pasteHere(text, how);
  };
  const clear = (what: "text" | "looks" | "all") => run((old, id) => edits.clear(old, id, state.current.ranges, what));

  const onChat = (ask: boolean) => props.onChat(`${doc.file ? `${quoteSheet(sheet.name)}!` : ""}${selectionName(main, MAX_ROWS, MAX_COLS)}`, edits.rangeText(book, sheet.id, main, styles), ask);

  // ---- Finding. ----

  const openFind = () => setFinding(({ focus: count }) => ({ open: true, focus: count + 1 }));
  /** What is in a cell to look through: what it shows, and its formula. */
  const wordsIn = (cell: Cell | undefined) => `${edits.shown(cell, styles, book.date1904)}${cell?.f === undefined ? "" : `\n=${cell.f}`}`;
  const search = (query: Query) => {
    const all: { row: number; col: number }[] = [];
    const rule = ruleOf(query);
    if (rule) eachCell(sheet, { r1: 0, c1: 0, r2: sheet.rowCount, c2: sheet.colCount }, (cell, row, col) => {
      if (filtered?.(row)) return;
      if (wordsIn(cell).search(rule) >= 0) all.push({ row, col });
    });
    return all;
  };
  const find = (query: Query) => {
    const all = search(query);
    const from = keyOf(state.current.row, state.current.col);
    const first = Math.max(0, all.findIndex(({ row, col }) => keyOf(row, col) >= from));
    setFound({ query, all, at: first });
    if (all.length) choose(all[first]!.row, all[first]!.col);
  };
  const goFound = (by: number) => {
    if (!found.all.length) return;
    const place = (found.at + by + found.all.length) % found.all.length;
    setFound({ ...found, at: place });
    choose(found.all[place]!.row, found.all[place]!.col);
  };
  const replaced = (cells: readonly { row: number; col: number }[], words: string) => {
    const rule = ruleOf(found.query)!;
    run((old, id) => {
      const own = sheetOf(old, id);
      return edits.put(old, id, cells.flatMap(({ row, col }): edits.Put[] => {
        const cell = cellAt(own, row, col);
        if (cell?.up) return [];
        const text = edits.editable(cell, styles, old.date1904);
        const next2 = found.query.pattern ? text.replace(rule, words) : text.replace(rule, () => words);
        return next2 === text ? [] : [[row, col, edits.typedCell(old, own, row, col, next2, styles)]];
      }));
    });
  };
  const replace = (words: string, all: boolean) => {
    if (!found.all.length) return;
    replaced(all ? found.all : [found.all[found.at]!], words);
    const left = sheetOf(state.current.book, state.current.sheet);
    const rule = ruleOf(found.query)!;
    const rest = found.all.filter(({ row, col }) => wordsIn(cellAt(left, row, col)).search(rule) >= 0);
    const place = Math.min(found.at, Math.max(0, rest.length - 1));
    setFound({ ...found, all: rest, at: place });
    if (!all && rest.length) choose(rest[place]!.row, rest[place]!.col);
  };

  // ---- The pointer. ----

  const onPress = (spot: Place, event: ReactPointerEvent, step2: "down" | "move" | "up") => {
    if (step2 === "up") {
      if (painter && styles) {
        const to = state.current.ranges[state.current.ranges.length - 1]!;
        run((old, id) => edits.paste(old, id, isOne(to) ? { ...to, r2: to.r1 + painter.range.r2 - painter.range.r1, c2: to.c1 + painter.range.c2 - painter.range.c1 } : to, painter, "looks", styles).book);
        setPainter(null);
      }
      return;
    }
    if (typing.current) {
      if (step2 === "move" || event.button === 0) if (pickCells(spot.row, spot.col, step2 === "move" || event.shiftKey, spot.kind)) return;
      if (step2 === "move" || !commit()) return;
    }
    if (step2 === "down") {
      tabFrom.current = null;
      focus();
      if (event.button === 2 && state.current.ranges.some((range) => has(range, spot.kind === "col" ? range.r1 : spot.row, spot.kind === "row" ? range.c1 : spot.col) && (spot.kind === "cell" || (spot.kind === "row" ? range.c2 >= MAX_COLS - 1 : range.r2 >= MAX_ROWS - 1)))) return;
      choose(spot.row, spot.col, event.shiftKey ? "extend" : (event.metaKey || event.ctrlKey) && event.button === 0 ? "add" : "one", spot.kind);
    } else {
      toShow.current = false;
      choose(spot.row, spot.col, "extend", spot.kind);
      toShow.current = false; // the grid scrolls itself
    }
  };
  const onFill = (to: Range, copy: boolean) => run((old, id) => edits.fill(old, id, main, to, styles, copy), { ranges: [to], head: [to.r2, to.c2] });
  const menuFor = (spot: Place): Entry[] => {
    const many = (axis: "row" | "col") => (axis === "row" ? main.r2 - main.r1 + 1 : main.c2 - main.c1 + 1);
    const words = (axis: "row" | "col") => (many(axis) > 1 && many(axis) <= 1000 ? `${many(axis)} ${axis === "row" ? "rows" : "columns"}` : axis === "row" ? "row" : "column");
    const lines = (axis: "row" | "col"): Entry[] => [
      { label: `Insert ${words(axis)} ${axis === "row" ? "above" : "at the left"}`, keys: axis === "row" || spot.kind === "col" ? "⌘⌥=" : undefined, icon: axis === "row" ? "row-above" : "column-left", disabled: locked, run: () => addLines(axis, false) },
      { label: `Insert ${words(axis)} ${axis === "row" ? "below" : "at the right"}`, icon: axis === "row" ? "row-below" : "column-right", disabled: locked, run: () => addLines(axis, true) },
      { label: `Delete ${words(axis)}`, keys: axis === "row" || spot.kind === "col" ? "⌘⌥−" : undefined, icon: axis === "row" ? "delete-row" : "delete-column", danger: true, disabled: locked, run: () => dropLines(axis) },
    ];
    const hidden = (axis: "row" | "col") => {
      const map = axis === "row" ? sheet.rows : sheet.cols;
      const [from, to] = axis === "row" ? [main.r1, main.r2] : [main.c1, main.c2];
      return [...map].some(([line, info]) => info.hidden && line >= from - 1 && line <= to + 1);
    };
    const looks = (axis: "row" | "col"): Entry[] => [
      "-",
      { label: axis === "row" ? "As high as its text" : "As wide as its text", run: () => fit(axis, ranges.map((range) => (axis === "row" ? [range.r1, range.r2] : [range.c1, range.c2]))) },
      { label: `Hide ${words(axis)}`, keys: axis === "row" ? "⌘⌥9" : "⌘⌥0", run: () => setLines(axis, { hidden: true }) },
      hidden(axis) && { label: "Show what is hidden", keys: axis === "row" ? "⌘⇧9" : "⌘⇧0", run: () => showHidden(axis) },
      { label: axis === "row" ? `Freeze down to row ${main.r2 + 1}` : `Freeze up to column ${colName(main.c2)}`, icon: "freeze", disabled: many(axis) > 50 || (axis === "row" ? main.r2 : main.c2) > 60, run: () => freeze(axis === "row" ? main.r2 + 1 : sheet.frozen.rows, axis === "col" ? main.c2 + 1 : sheet.frozen.cols) },
    ];
    const key = keyOf(now.row, now.col);
    return [
      { label: "Cut", icon: "cut", keys: "⌘X", disabled: locked, run: () => void copyByMenu(true) },
      { label: "Copy", icon: "copy", keys: "⌘C", run: () => void copyByMenu(false) },
      { label: "Paste", icon: "paste", keys: "⌘V", disabled: locked, run: () => void pasteByMenu("all") },
      { label: "Paste only", disabled: locked, items: [
        { label: "Values", keys: "⌘⇧V", run: () => void pasteByMenu("values") },
        { label: "Formulas", run: () => void pasteByMenu("formulas") },
        styles && { label: "Looks", run: () => void pasteByMenu("looks") },
        { label: "Rows as columns", run: () => void pasteByMenu("turned") },
      ] },
      "-",
      ...(spot.kind === "row" ? [...lines("row"), ...looks("row")] : spot.kind === "col" ? [...lines("col"), "-" as const, { label: "Sort sheet A to Z", icon: "sort-down" as const, run: () => quickSort(false) }, { label: "Sort sheet Z to A", icon: "sort-up" as const, run: () => quickSort(true) }, ...looks("col")] : [
        ...lines("row"), ...lines("col"),
        "-" as const,
        ...(styles ? [
          { label: sheet.links.has(key) ? "Change the link" : "Insert a link", icon: "link" as const, keys: "⌘K", disabled: locked, run: () => setOpen({ kind: "link" }) },
          { label: sheet.comments.has(key) ? "Show the comment" : "Add a comment", icon: "note" as const, keys: "⇧F2", run: () => openNote() },
          { label: "Limit what it can have", icon: "checklist" as const, disabled: locked, run: () => setOpen({ kind: "validation" }) },
        ] : []),
        "-" as const,
        { label: "Clear", disabled: locked, items: [{ label: "Text", keys: "⌫", run: () => void clear("text") }, styles && { label: "Looks", run: () => void clear("looks") }, styles && { label: "Both", run: () => void clear("all") }] },
      ]),
      "-",
      ...(spot.kind === "row" ? [] : [{ label: "What is in this column", icon: "sum" as const, run: () => void setTimeout(showStats) }]),
      { label: "Quote in the chat", icon: "chat", run: () => void onChat(false) },
      { label: "Ask the agent about it", icon: "ask", run: () => void onChat(true) },
    ];
  };
  useMoreTools(() => (typing.current ? [] : (["cell", "row", "col"] as const).flatMap((kind) => menuFor({ kind, row: now.row, col: now.col } as Place))));
  const openNote = (row = now.row, col = now.col) => {
    const box = grid.current!.element.getBoundingClientRect();
    const rect = grid.current!.rect(at(row, col));
    setOpen({ kind: "note", at: { x: box.left + rect.left + rect.width + 6, y: box.top + rect.top }, row, col });
  };

  // ---- The keyboard. ----

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const mod = MAC ? event.metaKey || (event.ctrlKey && !["d", "k", "a", "e"].includes(event.key)) : event.ctrlKey;
    const { shiftKey: shift, altKey: alt, key } = event;
    const letter = key.toLowerCase();
    const done = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    const arrow = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[key] as [number, number] | undefined;
    const own = typing.current;
    if (own) {
      if (offers && !mod && !alt) {
        if (key === "ArrowDown" || key === "ArrowUp") return done(), setOffer((offer + (key === "ArrowDown" ? 1 : -1) + offers.names.length) % offers.names.length);
        if (key === "Tab" || (key === "Enter" && !shift)) return done(), take(offer);
        if (key === "Escape") return done(), setOffersClosed(true);
      }
      if (key === "Escape") return done(), leave(), focus();
      if (key === "Enter" && alt) {
        const [from, to] = [input().selectionStart, input().selectionEnd];
        return done(), setTyped(`${own.text.slice(0, from)}\n${own.text.slice(to)}`, from + 1);
      }
      if (key === "Enter") {
        done();
        if (commit(mod)) focus(), mod || onward(shift ? -1 : 1, 0);
        return;
      }
      if (key === "Tab") {
        done();
        if (commit()) focus(), onward(0, shift ? -1 : 1);
        return;
      }
      if (key === "F2") return done(), void ((typing.current = { ...own, mode: own.mode === "edit" ? "enter" : "edit", pick: null }), draw());
      if (key === "F4" || (mod && letter === "t")) {
        const turned = turnFixed(own.text, input().selectionStart);
        if (turned) done(), setTyped(turned.text, turned.caret);
        return;
      }
      if (arrow && own.mode === "enter" && !alt) {
        if (isFormula(own.text) && (own.pick || placeFor(own.text, input().selectionStart))) {
          const [row, col] = own.pick ? (shift ? own.pick.head : [own.pick.row, own.pick.col]) : [state.current.row, state.current.col];
          const [r, c] = mod ? edge(sheet, row, col, arrow[0], arrow[1]) : next(sheet, row, col, arrow[0], arrow[1]);
          done();
          pickCells(r, c, shift);
          return;
        }
        if (isFormula(own.text) || mod || shift) return void event.stopPropagation();
        done();
        if (commit()) go(arrow[0], arrow[1]);
        return;
      }
      // The keys of the app don't count while a cell is changed, but saving does.
      if (!(mod && letter === "s")) event.stopPropagation();
      return;
    }
    if (chosenObject !== null && (key === "Delete" || key === "Backspace" || key === "Escape")) {
      done();
      if (key !== "Escape") dropObject(chosenObject);
      setChosenObject(null);
      return focus();
    }
    if (arrow && !alt) return done(), go(arrow[0], arrow[1], shift ? "extend" : "one", mod);
    if (alt && !mod && !shift && (key === "ArrowDown" || key === "ArrowUp")) {
      const { filter } = sheet;
      const button = key === "ArrowDown" && filter && now.row === filter.range.r1 ? root.current?.querySelector(`[aria-label="Filter column ${colName(now.col)}"]`) : null;
      return done(), button ? setOpen({ kind: "filter", at: button, col: now.col }) : turnSheet(key === "ArrowDown" ? 1 : -1);
    }
    if (key === "F11" && shift && doc.file && !locked) {
      done();
      let added = sheet.id;
      if (run((old, id) => {
        const result = edits.addSheet(old, id);
        added = result.id;
        return result.book;
      })) showSheet(added);
      return;
    }
    const digit = /^Digit(\d)$/.exec(event.code)?.[1];
    // Rows, unless whole columns are chosen.
    const axis = main.r2 >= MAX_ROWS - 1 ? "col" : "row";
    if (mod && alt && !shift && !locked && (event.code === "Equal" || event.code === "Minus")) return done(), event.code === "Equal" ? addLines(axis, false) : dropLines(axis);
    if (mod && alt && !shift && !locked && (digit === "9" || digit === "0")) return done(), void setLines(digit === "9" ? "row" : "col", { hidden: true });
    if (mod && shift && !alt && !locked && (digit === "9" || digit === "0")) return done(), showHidden(digit === "9" ? "row" : "col");
    if (mod && !alt && !shift && digit === "1" && styles && !locked) return done(), setOpen({ kind: "format" });
    const quick = { 1: "#,##0.00", 2: "h:mm AM/PM", 3: "yyyy-mm-dd", 4: "$#,##0.00", 5: "0%", 6: "0.00E+00" }[digit ?? ""];
    if (mod && shift && !alt && quick && styles && !locked) return done(), void setFormat(quick);
    const page = grid.current?.page() ?? 20;
    const simple: Record<string, () => void> = {
      Enter: () => onward(shift ? -1 : 1, 0),
      Tab: () => onward(0, shift ? -1 : 1),
      F2: () => (shift ? openNote() : type(null, "edit")),
      Backspace: () => void clear("text"),
      Delete: () => void clear("text"),
      Home: () => choose(mod ? sheet.frozen.rows : now.head[0], mod ? sheet.frozen.cols : 0, shift ? "extend" : "one"),
      End: () => choose(mod ? Math.max(0, sheet.rowCount - 1) : now.head[0], Math.max(0, sheet.colCount - 1), shift ? "extend" : "one"),
      PageDown: () => (mod ? turnSheet(1) : choose(Math.min(now.head[0] + page, MAX_ROWS - 1), now.head[1], shift ? "extend" : "one")),
      PageUp: () => (mod ? turnSheet(-1) : choose(Math.max(0, now.head[0] - page), now.head[1], shift ? "extend" : "one")),
      Escape: () => {
        setCopied(null);
        setPainter(null);
      },
      ContextMenu: () => openMenu(),
    };
    if (simple[key]) return done(), simple[key]!();
    if (key === "F10" && shift) return done(), openMenu();
    if (key === " " && (mod || event.ctrlKey)) return done(), choose(now.head[0], now.head[1], "extend", "col");
    if (key === " " && shift) return done(), choose(now.head[0], now.head[1], "extend", "row");
    if (alt && !mod && (key === "=" || event.code === "Equal")) return done(), total("SUM");
    if (!mod) return;
    const chords: Record<string, () => void> = {
      z: () => step(shift ? "redo" : "undo"),
      y: () => step("redo"),
      b: () => void toggle("bold"),
      i: () => void toggle("italic"),
      u: () => void toggle("underline"),
      a: () => chooseAll(),
      f: openFind,
      h: openFind,
      k: () => styles && setOpen({ kind: "link" }),
      d: () => main.r2 > main.r1 && void run((old, id) => edits.fill(old, id, { ...main, r2: main.r1 }, main, styles, true)),
      r: () => main.c2 > main.c1 && void run((old, id) => edits.fill(old, id, { ...main, c2: main.c1 }, main, styles, true)),
      l: () => shift && void toggleFilter(),
      ";": () => type(new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10), "enter"),
      ":": () => type(new Date().toTimeString().slice(0, 5), "enter"),
      "\\": () => void clear("looks"),
    };
    // ⌘X, ⌘C and ⌘V come as events of their own.
    if (letter === "v" && shift) {
      onlyValues.current = true;
      return;
    }
    if (letter === "l" && !shift) return;
    if (chords[letter]) done(), chords[letter]!();
    else if ((key === "+" || key === "=") && shift && (main.c2 >= MAX_COLS - 1 || main.r2 >= MAX_ROWS - 1)) done(), addLines(main.c2 >= MAX_COLS - 1 ? "row" : "col", false);
    else if (key === "-" && (main.c2 >= MAX_COLS - 1 || main.r2 >= MAX_ROWS - 1)) done(), dropLines(main.c2 >= MAX_COLS - 1 ? "row" : "col");
  };
  const onlyValues = useRef(false);
  const openMenu = () => {
    const box = grid.current!.element.getBoundingClientRect();
    const rect = grid.current!.rect(at(now.row, now.col));
    setOpen({ kind: "menu", at: { x: box.left + rect.left + 10, y: box.top + rect.top + rect.height }, items: menuFor({ kind: main.c2 >= MAX_COLS - 1 ? "row" : main.r2 >= MAX_ROWS - 1 ? "col" : "cell", row: now.row, col: now.col }), label: "Cells" });
  };
  /** First the cells around this one, then the whole sheet. */
  const chooseAll = () => {
    const own = edits.around(sheet, now.row, now.col);
    const all = { r1: 0, c1: 0, r2: MAX_ROWS - 1, c2: MAX_COLS - 1 };
    show({ ranges: [isOne(own) || covers(main, own) ? all : own] }, false);
  };
  const visible = book.sheets.filter(({ hidden }) => !hidden);
  const turnSheet = (by: number) => showSheet(visible[(visible.findIndex(({ id }) => id === sheet.id) + by + visible.length) % visible.length]!.id);

  // ---- Charts and pictures. ----

  const dropObject = (id: number) => run((old, on) => edits.change(old, on, { drawings: sheetOf(old, on).drawings.filter((one) => one.id !== id) }));
  const addChart = () => {
    const range = area();
    if (isOne(range)) return void toast.error("Choose the cells that the chart shows first.");
    setOpen({ kind: "chart", id: null });
  };

  // ---- The bars. ----

  const isWide = main.c2 > main.c1 || main.r2 > main.r1;
  const isMerged = sheet.merges.some((one) => covers(main, one));
  const merge = (how: "all" | "rows" | "none") => run((old, id) => {
    if (how !== "rows") return edits.merge(old, id, main, how === "all");
    let next2 = old;
    for (let row = main.r1; row <= Math.min(main.r2, main.r1 + 1000); row += 1) next2 = edits.merge(next2, id, { ...main, r1: row, r2: row }, true);
    return next2;
  });
  const [side, setSide] = useState<{ style: string; color: string | null }>({ style: "thin", color: "#000000" });
  const border = (place2: BorderPlace) => styles && run((old, id) => edits.setBorders(old, id, state.current.ranges, styles, place2, side));
  const value = typeof active?.v === "number" ? active.v : null;
  const own = styles?.theme.slice(0, 10).map((color, i) => ({ value: color, label: `Theme colour ${i + 1}` }));
  const dates = NUMBER_FORMATS.find(([format]) => format === look.format)?.[1] ?? "Custom";
  const barText = typed ? typed.text : edits.editable(active, styles, book.date1904);
  const key = keyOf(now.row, now.col);
  const [note, link, validation] = [sheet.comments.get(key), sheet.links.get(key), validationAt(sheet, now.row, now.col)];
  const isSpilled = active?.up !== undefined;

  const goTo = (text: string): boolean => {
    const name = text.trim();
    const known = book.names.find((one) => one.name.toLowerCase() === name.toLowerCase() && (one.sheet === null || one.sheet === sheet.id));
    const table = book.sheets.flatMap((one) => one.tables.map((own2) => ({ on: one, own: own2 }))).find((one) => one.own.name.toLowerCase() === name.toLowerCase());
    const target = known?.formula ?? (table ? `${quoteSheet(table.on.name)}!${rangeName(table.own.range)}` : name);
    const cut = target.lastIndexOf("!");
    const range = parseRange(target.slice(cut + 1));
    const on = cut < 0 ? sheet : book.sheets.find((one) => one.name.toLowerCase() === target.slice(0, cut).replace(/^'|'$/g, "").replaceAll("''", "'").toLowerCase());
    if (range && on && !on.hidden) {
      if (on.id !== sheet.id) showSheet(on.id);
      scrollTo.current = null;
      show({ ranges: [edits.withMerges(on, range)], row: range.r1, col: range.c1, head: [range.r1, range.c1] });
      return true;
    }
    if (!styles || !/^[A-Za-z_\\][\w.\\]*$/.test(name)) {
      toast.error(styles ? "That is no cell and no name. A new name has letters, digits and _ only." : "That is no cell.");
      return false;
    }
    const absolute = rangeName(main).replace(/([A-Z]+)(\d+)/g, "$$$1$$$2");
    if (run((old) => ({ ...old, names: [...old.names, { name, formula: `${quoteSheet(sheet.name)}!${absolute}`, sheet: null, hidden: false }] }))) toast(`${rangeName(main)} is called ${name} now.`);
    return true;
  };

  const tools = (
    <Bar label="Sheet" end={<Tool icon="search" title="Find and replace (⌘F)" run={openFind} active={finding.open} />}>
      <Tool icon="undo" title="Undo (⌘Z)" run={() => step("undo")} disabled={!history.current.canUndo} />
      <Tool icon="redo" title="Redo (⌘⇧Z)" run={() => step("redo")} disabled={!history.current.canRedo} />
      {styles ? (
        <>
          <Tool icon="paint" title="Copy these looks to other cells" active={painter !== null} disabled={locked} run={() => setPainter(painter ? null : { book, sheet: sheet.id, range: main, cut: false, text: "" })} />
          <Divider />
          <Drop title="Number format" text={<span className="bbmd-sheet-format">{dates}</span>} disabled={locked} items={[...NUMBER_FORMATS.map(([format, label]) => ({ label, on: look.format === format, keys: value === null || format === "General" || format === "@" ? undefined : formatNumber(value, format, book.date1904).text.slice(0, 24), run: () => void setFormat(format) })), "-", { label: "A format of your own…", run: () => setOpen({ kind: "format" }) }]} />
          <Tool icon="money" title="As money" disabled={locked} run={() => setFormat("$#,##0.00")} />
          <Tool icon="percent" title="As percent" disabled={locked} run={() => setFormat("0%")} />
          <Tool icon="less-digits" title="Fewer decimals" disabled={locked} run={() => setFormat(moreDecimals(look.format, -1, value))} />
          <Tool icon="more-digits" title="More decimals" disabled={locked} run={() => setFormat(moreDecimals(look.format, 1, value))} />
          <Divider />
          <select aria-label="Font" data-tip="Font" className="bbmd-picker bbmd-sheet-font" disabled={locked} value={look.font} onChange={(event) => { setLook({ font: event.target.value }); focus(); }}>{[...new Set([look.font, ...FONTS])].map((font) => <option key={font}>{font}</option>)}</select>
          <NumberTool label="Size of the text" value={look.size} min={4} max={200} disabled={locked} onChange={(size2) => void setLook({ size: size2 }, "size")} />
          <Divider />
          <Tool icon="bold" title="Bold (⌘B)" active={look.bold} disabled={locked} run={() => toggle("bold")} />
          <Tool icon="italic" title="Italic (⌘I)" active={look.italic} disabled={locked} run={() => toggle("italic")} />
          <Tool icon="underline" title="Underline (⌘U)" active={look.underline} disabled={locked} run={() => toggle("underline")} />
          <Tool icon="strike" title="Strikethrough" active={look.strike} disabled={locked} run={() => toggle("strike")} />
          <ColorDrop icon="text-color" title="Colour of the text" value={look.color} none="Automatic" own={own} disabled={locked} onPick={(color) => setLook({ color })} />
          <ColorDrop icon="fill" title="Colour of the cell" value={look.fill} none="None" own={own} disabled={locked} onPick={(fill) => setLook({ fill })} />
          <Drop icon="borders" title="Borders" disabled={locked}>
            {(close) => (
              <div className="bbmd-borders">
                <div role="group" aria-label="Where">{([["all", "All"], ["outer", "Around"], ["inner", "Inside"], ["none", "None"], ["top", "Top"], ["bottom", "Bottom"], ["left", "Left"], ["right", "Right"]] as const).map(([where, words]) => <button key={where} type="button" className="bbmd-popup-item" data-first={where === "all" || undefined} onClick={() => { border(where); close(); }}><i aria-hidden data-where={where} />{words}</button>)}</div>
                <label>Line<select className="bbmd-field" value={side.style} onChange={(event) => setSide({ ...side, style: event.target.value })}>{["thin", "medium", "thick", "dashed", "dotted", "double"].map((one) => <option key={one}>{one}</option>)}</select><input type="color" aria-label="Colour of the line" value={side.color ?? "#000000"} onChange={(event) => setSide({ ...side, color: event.target.value })} /></label>
              </div>
            )}
          </Drop>
          <Drop icon="merge" title="Merge cells" active={isMerged} disabled={locked} items={[{ label: "Merge all", disabled: !isWide, run: () => void merge("all") }, { label: "Merge each row", disabled: main.c2 === main.c1, run: () => void merge("rows") }, { label: "Unmerge", disabled: !isMerged, run: () => void merge("none") }]} />
          <Divider />
          <Drop icon={look.align === "center" ? "center" : look.align === "right" ? "right" : "left"} title="From left to right" disabled={locked} items={[{ label: "Left", icon: "left", on: look.align === "left", run: () => void setLook({ align: look.align === "left" ? null : "left" }) }, { label: "Middle", icon: "center", on: look.align === "center", run: () => void setLook({ align: look.align === "center" ? null : "center" }) }, { label: "Right", icon: "right", on: look.align === "right", run: () => void setLook({ align: look.align === "right" ? null : "right" }) }, "-", { label: "Further in", run: () => void setLook({ indent: Math.min(15, look.indent + 1), align: look.align ?? "left" }) }, { label: "Less far in", disabled: !look.indent, run: () => void setLook({ indent: Math.max(0, look.indent - 1) }) }]} />
          <Drop icon={look.valign === "top" ? "align-top" : look.valign === "middle" ? "align-middle" : "align-bottom"} title="From top to bottom" disabled={locked} items={(["top", "middle", "bottom"] as const).map((valign) => ({ label: valign === "top" ? "Top" : valign === "middle" ? "Middle" : "Bottom", icon: `align-${valign}` as const, on: look.valign === valign, run: () => void setLook({ valign }) }))} />
          <Tool icon="wrap" title="Wrap the text in the cell" active={look.wrap} disabled={locked} run={() => toggle("wrap")} />
          <Divider />
          <Tool icon="link" title="Link (⌘K)" active={link !== undefined} disabled={locked} run={() => setOpen({ kind: "link" })} />
          <Tool icon="note" title="Comment (⇧F2)" active={note !== undefined} run={() => openNote()} />
          <Tool icon="chart" title="Insert a chart" disabled={locked} run={addChart} />
        </>
      ) : null}
      <Divider />
      <Drop icon="sum" title="Totals" disabled={locked} items={[["SUM", "Sum"], ["AVERAGE", "Average"], ["COUNT", "Count"], ["MAX", "Largest"], ["MIN", "Smallest"]].map(([name, label], i) => ({ label: label!, keys: i ? undefined : "⌥=", run: () => total(name!) }))} />
      <Tool icon="filter" title="Filter (⌘⇧L)" active={sheet.filter !== null} disabled={locked} run={() => void toggleFilter()} />
      <Drop icon="sort-down" title="Sort" disabled={locked} items={[{ label: "A to Z", icon: "sort-down", run: () => void quickSort(false) }, { label: "Z to A", icon: "sort-up", run: () => void quickSort(true) }, { label: "By more than one column…", run: () => { const range = sortArea(); setOpen({ kind: "sort", range, hasHead: hasHead(range) }); } }]} />
      <Drop icon="freeze" title="Keep rows and columns in sight" active={sheet.frozen.rows + sheet.frozen.cols > 0} disabled={locked} items={[{ label: "First row", on: sheet.frozen.rows === 1, run: () => void freeze(sheet.frozen.rows === 1 ? 0 : 1, sheet.frozen.cols) }, { label: "First column", on: sheet.frozen.cols === 1, run: () => void freeze(sheet.frozen.rows, sheet.frozen.cols === 1 ? 0 : 1) }, { label: `Above and left of ${cellName(now.row, now.col)}`, disabled: (!now.row && !now.col) || now.row > 60 || now.col > 30, run: () => void freeze(now.row, now.col) }, "-", { label: "None", disabled: !(sheet.frozen.rows + sheet.frozen.cols), run: () => void freeze(0, 0) }]} />
      {styles ? (
        <Drop icon="more" title="More" items={[
          { label: "Colour cells by rules…", icon: "rules", disabled: locked, run: () => setOpen({ kind: "rules" }) },
          { label: "Limit what cells can have…", icon: "checklist", disabled: locked, run: () => setOpen({ kind: "validation" }) },
          { label: "Lines between cells", on: sheet.gridlines, disabled: locked, run: () => void run((old, id) => edits.change(old, id, { gridlines: !sheet.gridlines })) },
          "-",
          { label: "Names", items: book.names.filter(({ hidden }) => !hidden).slice(0, 60).map((name): Entry => ({ label: name.name, items: [{ label: `Go to ${name.formula.slice(0, 40)}`, run: () => void goTo(name.name) }, { label: "Delete this name", danger: true, icon: "delete", run: () => void run((old) => ({ ...old, names: old.names.filter((one) => one !== name) })) }] })), disabled: !book.names.some(({ hidden }) => !hidden) },
        ]} />
      ) : null}
      <Divider />
      <Tool icon="chat" title="Quote these cells in the chat" run={() => onChat(false)} />
      <Tool icon="ask" title="Ask the agent about these cells" run={() => onChat(true)} />
    </Bar>
  );

  const link2 = (url: string) => {
    if (url.startsWith("#")) return void goTo(url.slice(1));
    if (/^(https?:|mailto:)/i.test(url)) navigate.openUrl(url);
    else toast.error("Only addresses with http, https or mailto can be opened from here.");
  };
  const choices = validation?.type === "list" && !validation.hideList && !typed && !locked;
  const isShowing = !typed && isOne(edits.withMerges(sheet, at(now.row, now.col))) === isOne(main) && chosenObject === null && !open;
  const card = isShowing && (note || link || validation?.prompt) ? (
    <div className="bbmd-cell-card" onPointerDown={(event) => event.preventDefault()}>
      {validation?.prompt ? <p>{validation.promptTitle ? <strong>{validation.promptTitle}</strong> : null}{validation.prompt}</p> : null}
      {note ? <p>{note.author ? <strong>{note.author}</strong> : null}{note.text.slice(0, 600)}</p> : null}
      {link ? <button type="button" title={link.tip ?? link.url} onClick={() => link2(link.url)}><Icon name={link.url.startsWith("#") ? "goto" : "outside"} />{link.url}</button> : null}
    </div>
  ) : null;

  return (
    <div ref={root} className="bbmd-sheets" onKeyDown={(event) => {
      const target = event.target as HTMLElement;
      if (target === field.current || target === bar.current || target.closest(".bbmd-object")) onKeyDown(event);
    }}>
      {tools}
      <FindReplace open={finding.open} focus={finding.focus} found={{ total: found.all.length, at: found.at }} onFind={find} onGo={goFound} {...(locked ? {} : { onReplace: (words: string) => replace(words, false), onReplaceAll: (words: string) => replace(words, true) })} onClose={() => { setFinding({ ...finding, open: false }); focus(); }} />
      <div className="bbmd-formula-bar">
        <input key={`${sheet.id}:${selectionName(main, MAX_ROWS, MAX_COLS)}`} aria-label="Cell, or a name for what is chosen" title="Type a cell to go there, or a name for what is chosen" defaultValue={book.names.find((name) => name.formula.replaceAll("$", "") === `${quoteSheet(sheet.name)}!${rangeName(main)}`)?.name ?? selectionName(main, MAX_ROWS, MAX_COLS)} spellCheck={false} onFocus={(event) => event.target.select()} onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Enter" && goTo(event.currentTarget.value)) focus();
          if (event.key === "Escape") focus();
        }} />
        <span aria-hidden>fx</span>
        <textarea ref={bar} rows={1} aria-label="What the cell has" spellCheck={false} readOnly={locked || isSpilled} value={barText} data-spilled={isSpilled || undefined} onFocus={() => !typing.current && !locked && !isSpilled && type(null, "edit", "bar")} onPointerDown={() => {
          if (typing.current) typing.current = { ...typing.current, where: "bar", mode: "edit", pick: null };
        }} onChange={(event) => {
          if (!typing.current) return;
          typing.current = { ...typing.current, where: "bar" };
          setTyped(event.target.value, event.target.selectionStart);
        }} onSelect={() => typing.current && draw()} onBlur={(event) => away(event.relatedTarget)} />
      </div>
      <div className="bbmd-sheet-box" data-painting={painter ? "" : undefined}>
        <SheetGrid
          ref={grid} label={sheet.name} book={book} sheet={seen} styles={styles} rules={rules} geometry={geometry} dark={dark} marks={marks} chosen={ranges}
          fillHandle={!typed && !locked && chosenObject === null}
          onPress={onPress}
          onOpen={(spot) => {
            if (spot.row < 0) {
              // Down as far as the cells beside it go.
              const beside = main.c1 > 0 && !isEmpty(cellAt(sheet, main.r2, main.c1 - 1)) ? main.c1 - 1 : main.c2 + 1;
              const [last] = edge(sheet, main.r2, beside, 1, 0);
              if (last > main.r2 && !isEmpty(cellAt(sheet, main.r2, beside)) && !isEmpty(cellAt(sheet, main.r2 + 1, beside))) onFill({ ...main, r2: last }, false);
            } else if (spot.kind === "cell" && !typing.current) type(null, "edit");
          }}
          onMenu={(spot, x, y) => setOpen({ kind: "menu", at: { x, y }, items: menuFor(spot), label: "Cells" })}
          onResize={(axis, index, size2) => {
            const inside = ranges.find((range) => (axis === "col" ? index >= range.c1 && index <= range.c2 && range.r2 >= MAX_ROWS - 1 : index >= range.r1 && index <= range.r2 && range.c2 >= MAX_COLS - 1));
            const lines: [number, number] = inside ? (axis === "col" ? [inside.c1, inside.c2] : [inside.r1, inside.r2]) : [index, index];
            if (size2 === null) void fit(axis, [lines]);
            else void run((old, id) => edits.setLines(old, id, axis, lines[0], lines[1], axis === "col" ? { width: Math.round(size2), hidden: size2 < 3 || undefined } : { height: Math.round(size2), custom: true, hidden: size2 < 3 || undefined }));
          }}
          onFill={onFill}
          onFit={(col) => void fit("col", [[col, col]])}
          onFilter={(col, button) => setOpen({ kind: "filter", at: button, col })}
          onScroll={() => {
            placeField();
            const { scrollLeft, scrollTop } = grid.current!.element;
            props.place.keep({ scroll: [scrollLeft, scrollTop] });
          }}
          onReach={(row, col) => setReached((old) => ({ rows: row >= size.rows - 10 ? Math.min(MAX_ROWS, size.rows + 200) : old.rows, cols: col >= size.cols - 4 ? Math.min(MAX_COLS, size.cols + 20) : old.cols }))}
        >
          <Objects doc={doc} book={book} sheet={seen} geometry={geometry} dark={dark} chosen={chosenObject} locked={locked} onChoose={setChosenObject} onKey={() => {}} onPlace={(id, anchor) => void run((old, on) => edits.change(old, on, { drawings: sheetOf(old, on).drawings.map((one) => (one.id === id ? { ...one, anchor } : one)) }))}
            onOpen={(id) => {
              if (sheet.drawings.find((one) => one.id === id)?.chart && !locked) setOpen({ kind: "chart", id });
            }}
            onMenu={(id, x, y) => {
              const drawing = sheet.drawings.find((one) => one.id === id)!;
              const order = (front: boolean) => run((old, on) => edits.change(old, on, { drawings: front ? [...sheet.drawings.filter((one) => one !== drawing), drawing] : [drawing, ...sheet.drawings.filter((one) => one !== drawing)] }));
              setOpen({ kind: "menu", at: { x, y }, label: "Chart or picture", items: [drawing.chart !== undefined && { label: "Change the chart…", icon: "edit", disabled: locked, run: () => setOpen({ kind: "chart", id }) }, sheet.drawings.length > 1 && { label: "To the front", disabled: locked, run: () => void order(true) }, sheet.drawings.length > 1 && { label: "To the back", disabled: locked, run: () => void order(false) }, { label: "Delete", icon: "delete", danger: true, disabled: locked, run: () => void dropObject(id) }] });
            }} />
        </SheetGrid>
        <div ref={over} className="bbmd-sheet-over">
          <textarea
            ref={field} rows={1} spellCheck={false} autoComplete="off" aria-label={`${cellName(now.row, now.col)}${typed ? "" : active ? `: ${edits.shown(active, styles, book.date1904)}` : ", empty"}`} aria-activedescendant={`${sheet.id}-${now.row}-${now.col}`}
            className="bbmd-sheet-input" data-open={(typed && typed.sheet === sheet.id) || undefined}
            style={typed && styles ? { fontWeight: look.bold ? 700 : undefined, fontStyle: look.italic ? "italic" : undefined, fontSize: Math.round(look.size * (96 / 72) * zoom * 10) / 10 } : undefined}
            value={typed?.text ?? ""}
            onChange={(event) => {
              const { value: text, selectionStart } = event.target;
              if (!typing.current) type(text, "enter");
              else {
                typing.current = { ...typing.current, where: "cell" };
                setTyped(text, selectionStart);
              }
            }}
            onPointerDown={() => {
              if (typing.current) typing.current = { ...typing.current, where: "cell", mode: "edit", pick: null };
            }}
            onSelect={() => typing.current && draw()}
            onCopy={(event) => onCopy(event, false)}
            onCut={(event) => (locked ? event.preventDefault() : onCopy(event, true))}
            onPaste={(event) => {
              if (typing.current) return;
              event.preventDefault();
              const how = onlyValues.current ? "values" : "all";
              onlyValues.current = false;
              const text = event.clipboardData.getData("text/plain");
              if (text) pasteHere(text, how);
            }}
            onBlur={(event) => away(event.relatedTarget)}
          />
          {choices ? <button type="button" tabIndex={-1} className={CHOICE} aria-label="Choices" onPointerDown={(event) => event.preventDefault()} onClick={(event) => {
            const all = choicesFor(calc, book, sheet, validation!, now.row, now.col);
            setOpen({ kind: "menu", at: event.currentTarget, label: "Choices", items: all.slice(0, 500).map((choice) => ({ label: choice, on: edits.shown(active, styles, book.date1904) === choice, run: () => void run((old, id) => edits.put(old, id, [[now.row, now.col, edits.typedCell(old, sheetOf(old, id), now.row, now.col, choice, styles)]])) })) });
          }}><Icon name="chevron" /></button> : null}
          {card}
        </div>
        {offers || call ? (
          <Popup quiet at={typed!.where === "bar" ? bar.current! : field.current!} onClose={() => setOffersClosed(true)} label="Help for the formula" className="bbmd-offers">
            {offers ? (
              <div role="listbox" aria-label="Functions">{offers.names.map((one, i) => <button key={one.name} type="button" role="option" tabIndex={-1} aria-selected={i === offer} onPointerDown={(event) => event.preventDefault()} onClick={() => take(i)}><strong>{one.name}</strong><span>{one.does}</span></button>)}</div>
            ) : <p><strong>{call!.hint.name}</strong>({call!.hint.takes.split(", ").map((part, i, all) => <span key={i} data-at={i === Math.min(call!.at, all.length - 1) || undefined}>{i ? ", " : ""}{part}</span>)})<small>{call!.hint.does}</small></p>}
          </Popup>
        ) : null}
      </div>
      <SheetTabs {...{ book, sheet, visible, naming, setNaming, locked }} isBook={doc.file !== null} delimiter={doc.shape?.delimiter ?? ","} onDelimiter={props.onDelimiter} onShow={(id) => { showSheet(id); if (!typing.current) focus(); }} onRun={run} onMenu={(items, where) => setOpen({ kind: "menu", at: where, items, label: "Sheet" })}
        end={<><Totals book={book} sheet={sheet} ranges={ranges} show={(number) => (styles && value !== null ? formatNumber(number, look.format, book.date1904).text : number.toLocaleString(undefined, { maximumFractionDigits: 6 }))} />{locked ? <span className="bbmd-sheet-locked"><Icon name="lock" />Protected</span> : null}<span role="group" aria-label="Zoom" className="bbmd-zoom"><button type="button" aria-label="Smaller" onClick={() => setZooms({ ...zooms, [sheet.name]: Math.max(0.4, Math.round((zoom - 0.1) * 10) / 10) })}><Icon name="minus" /></button><button type="button" title="As it was" onClick={() => setZooms({ ...zooms, [sheet.name]: 1 })}>{Math.round(zoom * 100)}%</button><button type="button" aria-label="Larger" onClick={() => setZooms({ ...zooms, [sheet.name]: Math.min(3, Math.round((zoom + 0.1) * 10) / 10) })}><Icon name="plus" /></button></span></>} />
      {dialogs()}
    </div>
  );

  /** Typing ends when the user goes elsewhere in the app, but not for another window or a tool of this one. */
  function away(to: EventTarget | null) {
    if (!typing.current || !to || root.current?.contains(to as Node)) return;
    commit();
  }

  function dialogs(): ReactNode {
    if (!open) return null;
    const close = () => {
      setOpen(null);
      if (!typing.current) focus();
    };
    if (open.kind === "menu") return <Menu at={open.at} items={open.items} label={open.label} onClose={() => { setOpen(null); focus(); }} />;
    if (open.kind === "filter") return sheet.filter ? <FilterPopup key={open.col} at={open.at} sheet={sheet} col={open.col} styles={styles} date1904={book.date1904} onClose={close} onSort={(down) => void sortBy({ ...sheet.filter!.range, r2: Math.max(sheet.filter!.range.r2, sheet.filter!.range.r1) }, [{ col: open.col, down }], true)} onRule={(rule) => void filterBy(sheet.filter!.range, open.col, rule)} /> : null;
    if (open.kind === "stats") {
      const { range, col, head } = open;
      const first = range.r1 + (head ? 1 : 0);
      const format = styles?.look(styleAt(sheet, first, col)).format ?? "General";
      const show2 = (value: number) => (format === "General" || format === "@" ? Number(value.toPrecision(10)).toLocaleString() : formatNumber(value, format, book.date1904).text);
      // A filter of another place on the sheet can't have this column, too.
      const can = head && !locked && (!sheet.filter || (sheet.filter.range.r1 === range.r1 && col >= sheet.filter.range.c1 && col <= sheet.filter.range.c2));
      const cells = function* () {
        for (let row = first; row <= Math.min(range.r2, sheet.rowCount - 1); row += 1) {
          if (filtered?.(row)) continue;
          const cell = cellAt(sheet, row, col);
          yield { value: cell?.v ?? null, text: edits.shown(cell, styles, book.date1904) };
        }
      };
      const title = head ? edits.shown(cellAt(sheet, range.r1, col), styles, book.date1904) : "";
      const by = (rule: FilterRule) => {
        if (filterBy(range, col, rule)) close();
      };
      return (
        <Popup at={open.at} onClose={close} role="dialog" label={`What is in ${title || `column ${colName(col)}`}`}>
          <p className="bbmd-stats-title">{title || `Column ${colName(col)}`}</p>
          <ColumnStats cells={cells} show={show2} onValue={can ? (text) => by({ kind: "values", show: new Set([text]) }) : undefined} onBar={can ? (bar, last) => by({ kind: "test", tests: [{ op: ">=", value: String(bar.from) }, { op: last ? "<=" : "<", value: String(bar.to) }], and: true }) : undefined} />
        </Popup>
      );
    }
    if (open.kind === "sort") return <SortDialog sheet={sheet} range={open.range} hasHead={open.hasHead} onClose={close} onSort={(keys, head) => { if (sortBy(open.range, keys, head)) close(); }} />;
    if (open.kind === "note") return <NoteEditor at={open.at} note={sheet.comments.get(keyOf(open.row, open.col)) ?? null} locked={locked} onClose={close} onSet={(text) => void run((old, id) => {
      const comments = new Map(sheetOf(old, id).comments);
      const place2 = keyOf(open.row, open.col);
      if (text) comments.set(place2, { author: comments.get(place2)?.author ?? "", text });
      else comments.delete(place2);
      return edits.change(old, id, { comments });
    })} />;
    if (!styles) return null;
    if (open.kind === "rules") return <RulesDialog sheet={sheet} ranges={isOne(main) ? [area()] : ranges} styles={styles} onClose={close} onChange={(conditions) => void run((old, id) => edits.change(old, id, { conditions }))} />;
    if (open.kind === "validation") return <ValidationDialog ranges={validation && isOne(main) ? validation.ranges : ranges} old={validation ?? null} onClose={close} onSet={(next2) => {
      const target = next2?.ranges ?? (validation && isOne(main) ? validation.ranges : ranges);
      const done = run((old, id) => {
        // The other cells of an old one keep it.
        const others = sheetOf(old, id).validations.flatMap((one) => {
          const left = one.ranges.flatMap((range) => target.reduce<Range[]>((all, cut) => all.flatMap((part) => without(part, cut)), [range]));
          return left.length ? [{ ...one, ranges: left }] : [];
        });
        return edits.change(old, id, { validations: next2 ? [...others, next2] : others });
      });
      if (done) close();
    }} />;
    if (open.kind === "format") return <FormatDialog format={look.format} value={active?.v ?? null} date1904={book.date1904} onClose={close} onSet={(format) => { if (setFormat(format)) close(); }} />;
    if (open.kind === "link") return <LinkDialog url={link?.url ?? ""} text={edits.shown(active, styles, book.date1904)} isNew={!link} onClose={close} onSet={(url, text) => {
      const done = run((old, id) => {
        const links = new Map(sheetOf(old, id).links);
        const address = url && !/^(#|[a-z][a-z\d+.-]*:)/i.test(url) ? (url.includes("@") && !url.includes("/") ? `mailto:${url}` : `https://${url}`) : url;
        if (address) links.set(key, { url: address });
        else links.delete(key);
        const now2 = sheetOf(old, id);
        const s = styles.with(styleAt(now2, now.row, now.col), address ? { color: "#0563c1", underline: true } : { color: null, underline: false });
        const cell = cellAt(now2, now.row, now.col);
        const same = text === edits.shown(cell, styles, old.date1904) && cell && !isEmpty(cell);
        return edits.put(edits.change(old, id, { links }), id, [[now.row, now.col, same ? { ...cell, s, raw: undefined } : { v: text || address || null, s }]]);
      });
      if (done) close();
    }} />;
    if (open.kind === "chart") {
      const old = open.id === null ? null : (sheet.drawings.find((one) => one.id === open.id) ?? null);
      const range = area();
      return <ChartDialog isNew={!old} spec={old?.chart ?? guessChart(sheet, range)} onClose={close} onSet={(spec) => {
        // At the right of the cells it shows, or where there is room.
        const col = Math.min(spec.range.c2 + 2, MAX_COLS - 10);
        const id2 = old?.id ?? 1_000_000 + newId();
        const done = run((from, id) => {
          const { drawings } = sheetOf(from, id);
          return edits.change(from, id, { drawings: old ? drawings.map((one) => (one.id === old.id ? { ...one, chart: spec, name: spec.title } : one)) : [...drawings, { id: id2, kind: "chart", name: spec.title, path: null, chart: spec, anchor: { row: spec.range.r1, col, dx: 0, dy: 0, width: 480, height: 288 } }] });
        });
        if (done) {
          setOpen(null);
          setChosenObject(id2);
          if (!old) requestAnimationFrame(() => grid.current?.reveal(spec.range.r1 + 12, col + 6));
        }
      }} />;
    }
    return null;
  }
}

/** A range without a part of it, as up to four others. */
function without(range: Range, cut: Range): Range[] {
  if (cut.r1 > range.r2 || cut.r2 < range.r1 || cut.c1 > range.c2 || cut.c2 < range.c1) return [range];
  const [top, bottom] = [Math.max(range.r1, cut.r1), Math.min(range.r2, cut.r2)];
  return [
    { ...range, r2: cut.r1 - 1 }, { ...range, r1: cut.r2 + 1 },
    { r1: top, r2: bottom, c1: range.c1, c2: cut.c1 - 1 }, { r1: top, r2: bottom, c1: cut.c2 + 1, c2: range.c2 },
  ].filter(({ r1, c1, r2, c2 }) => r1 <= r2 && c1 <= c2);
}

function NoteEditor({ at: where, note, locked, onClose, onSet }: { at: At; note: { author: string; text: string; thread?: boolean } | null; locked: boolean; onClose(): void; onSet(text: string | null): void }) {
  const [text, setText] = useState(note?.text ?? "");
  const fixed = locked || note?.thread;
  return (
    <Popup at={where} onClose={() => { if (!fixed && text.trim() !== (note?.text ?? "")) onSet(text.trim() || null); onClose(); }} role="dialog" label="Comment" className="bbmd-note-editor">
      {note?.author ? <strong>{note.author}</strong> : null}
      <textarea autoFocus className="bbmd-field" rows={4} aria-label="Comment" placeholder="Comment" readOnly={fixed} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => {
        if (event.key !== "Escape") event.stopPropagation();
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          onSet(text.trim() || null);
          onClose();
        }
      }} />
      {note?.thread ? <small>This is a discussion. Only Excel can change it.</small> : fixed ? null : <footer>{note ? <button type="button" className="bbmd-tool bbmd-danger" onClick={() => { onSet(null); onClose(); }}>Delete</button> : <span />}<button type="button" className="bbmd-tool bbmd-main" onClick={() => { onSet(text.trim() || null); onClose(); }}>Save</button></footer>}
    </Popup>
  );
}

/** What is chosen, added up. A moment later, so that choosing stays quick. */
function Totals({ book, sheet, ranges, show }: { book: Book; sheet: Sheet; ranges: readonly Range[]; show(value: number): string }) {
  const [totals, setTotals] = useState<{ count: number; numbers: number; sum: number; min: number; max: number } | null>(null);
  useEffect(() => {
    const single = ranges.length === 1 && isOne(ranges[0]!);
    if (single) return setTotals(null);
    const timer = setTimeout(() => {
      let [count, numbers, sum, min, max] = [0, 0, 0, Infinity, -Infinity];
      const filtered = filteredIn(sheet);
      for (const range of ranges) eachCell(sheet, range, ({ v }, row) => {
        if (v === null || v === "" || filtered?.(row)) return;
        count += 1;
        if (typeof v !== "number") return;
        numbers += 1;
        sum += v;
        if (v < min) min = v;
        if (v > max) max = v;
      });
      setTotals({ count, numbers, sum: Number(sum.toPrecision(15)), min, max });
    }, 80);
    return () => clearTimeout(timer);
  }, [book, sheet, ranges]);
  if (!totals?.count) return null;
  return (
    <span className="bbmd-totals" aria-live="polite">
      {totals.numbers ? <><Figure name="Sum" value={show(totals.sum)} /><Figure name="Average" value={show(totals.sum / totals.numbers)} /><Figure wide name="Smallest" value={show(totals.min)} /><Figure wide name="Largest" value={show(totals.max)} /></> : null}
      <Figure name="Count" value={totals.count.toLocaleString()} />
    </span>
  );
}

function SheetTabs(props: { book: Book; sheet: Sheet; visible: readonly Sheet[]; isBook: boolean; delimiter: string; onDelimiter(delimiter: string): void; locked: boolean; naming: number | null; setNaming(id: number | null): void; onShow(id: number): void; onRun(change: (book: Book, sheet: number) => Book, select?: Partial<State>): boolean; onMenu(items: Entry[], at: At): void; end: ReactNode }) {
  const { book, sheet, visible, naming, setNaming } = props;
  const left = useMemo(() => {
    const [filter, filtered] = [sheet.filter, filteredIn(sheet)];
    if (!filter?.columns.size) return null;
    const [first, last] = [filter.range.r1 + 1, Math.min(filter.range.r2, sheet.rowCount - 1)];
    let shown = 0;
    for (let row = first; row <= last; row += 1) if (!filtered?.(row)) shown += 1;
    return `${shown.toLocaleString()} of ${Math.max(0, last - first + 1).toLocaleString()} rows`;
  }, [sheet]);
  const drag = useRef<{ id: number; x: number; moved: boolean } | null>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const mark = useGlide(tabs, '[aria-selected="true"]', [sheet.id, visible, naming]);
  const [drop, setDrop] = useState<number | null>(null);
  // Whether a sheet is protected says nothing about the book.
  const change = (work: (book: Book) => { book: Book; id: number } | Book) => {
    let id: number | null = null;
    if (props.onRun((old) => {
      const result = work(old);
      if (!("id" in result)) return result;
      id = result.id;
      return result.book;
    }) && id !== null) props.onShow(id);
  };
  const reorder = (id: number, before: number | null) => change((old) => {
    const own = old.sheets.find((one) => one.id === id)!;
    const others = old.sheets.filter((one) => one.id !== id);
    const place = before === null ? others.length : others.findIndex((one) => one.id === before);
    return { ...old, sheets: [...others.slice(0, place), own, ...others.slice(place)] };
  });
  const menu = (one: Sheet): Entry[] => {
    const place = visible.indexOf(one);
    return [
      { label: "Rename", icon: "edit", run: () => setNaming(one.id) },
      { label: "Duplicate", icon: "duplicate", run: () => change((old) => edits.copySheet(old, one.id)) },
      { label: "Move left", disabled: place === 0, run: () => reorder(one.id, visible[place - 1]!.id) },
      { label: "Move right", disabled: place === visible.length - 1, run: () => reorder(one.id, visible[place + 2]?.id ?? null) },
      { label: "Colour", items: [{ label: "None", on: one.color === null, run: () => change((old) => edits.change(old, one.id, { color: null })) }, ...([["Red", "#e5484d"], ["Orange", "#f59e0b"], ["Yellow", "#eab308"], ["Green", "#22a06b"], ["Blue", "#3b82f6"], ["Purple", "#8b5cf6"], ["Grey", "#8c8c8c"]] as const).map(([label, color]) => ({ label, on: one.color === color, run: () => change((old) => edits.change(old, one.id, { color })) }))] },
      { label: "Hide", disabled: visible.length < 2, run: () => change((old) => edits.change(old, one.id, { hidden: true })) },
      ...(book.sheets.length > visible.length ? [{ label: "Show", items: book.sheets.filter(({ hidden }) => hidden).map((other) => ({ label: other.name, run: () => change((old) => ({ book: edits.change(old, other.id, { hidden: false }), id: other.id })) })) }] : []),
      "-",
      { label: "Delete", icon: "delete", danger: true, disabled: visible.length < 2, run: () => change((old) => edits.dropSheet(old, one.id)) },
    ];
  };
  return (
    <footer className="bbmd-sheet-foot">
      {props.isBook ? (
        <>
          <button type="button" className="bbmd-tool bbmd-square" title="Add a sheet" aria-label="Add a sheet" disabled={props.locked} onClick={() => change((old) => edits.addSheet(old, sheet.id))}><Icon name="plus" /></button>
          <div ref={tabs} role="tablist" aria-label="Sheets" className="bbmd-sheet-tabs bbmd-glides">
            <span ref={mark} aria-hidden className="bbmd-mark" />
            {visible.map((one) => naming === one.id ? (
              <input key={one.id} autoFocus aria-label="Name of the sheet" defaultValue={one.name} maxLength={31} spellCheck={false} size={Math.max(4, one.name.length)} onFocus={(event) => event.target.select()} onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Enter") event.currentTarget.blur();
                if (event.key === "Escape") {
                  event.currentTarget.value = one.name;
                  event.currentTarget.blur();
                }
              }} onBlur={(event) => {
                const name = event.target.value.trim();
                setNaming(null);
                if (name && name !== one.name) change((old) => edits.nameSheet(old, one.id, name));
              }} />
            ) : (
              <button key={one.id} type="button" role="tab" aria-selected={one.id === sheet.id} data-drop={drop === one.id || undefined} data-id={one.id} style={one.color ? { "--tab": one.color } as React.CSSProperties : undefined}
                onMouseDown={(event) => event.preventDefault()}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  props.onShow(one.id);
                  drag.current = { id: one.id, x: event.clientX, moved: false };
                  event.currentTarget.setPointerCapture?.(event.pointerId);
                }}
                onPointerMove={(event) => {
                  const own = drag.current;
                  if (!own || (!own.moved && Math.abs(event.clientX - own.x) < 6)) return;
                  own.moved = true;
                  const over = (document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null)?.closest<HTMLElement>("[data-id]");
                  setDrop(over ? Number(over.dataset.id) : null);
                }}
                onPointerUp={() => {
                  const own = drag.current;
                  drag.current = null;
                  setDrop(null);
                  if (!own?.moved || drop === null || drop === own.id) return;
                  const [from, to] = [visible.findIndex(({ id }) => id === own.id), visible.findIndex(({ id }) => id === drop)];
                  reorder(own.id, to > from ? (visible[to + 1]?.id ?? null) : drop);
                }}
                onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && props.onShow(one.id)}
                onDoubleClick={() => setNaming(one.id)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  props.onShow(one.id);
                  props.onMenu(menu(one), { x: event.clientX, y: event.clientY });
                }}>
                {one.name}
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <Drop title="How the fields of a row are separated in the file" text={<span>{SEPARATORS.find(([mark]) => mark === props.delimiter)?.[1] ?? props.delimiter}</span>} items={SEPARATORS.map(([mark, label]) => ({ label, on: mark === props.delimiter, run: () => props.onDelimiter(mark) }))} />
          {left ? null : <span>{Math.max(0, sheet.rowCount).toLocaleString()} rows, {sheet.colCount} columns</span>}
        </>
      )}
      {left ? <span className="bbmd-sheet-left" role="status">{left}</span> : null}
      <span className="flex-1" />
      {props.end}
    </footer>
  );
}
