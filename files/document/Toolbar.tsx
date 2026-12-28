// The tools of a document. What is rare is in a menu, so the bar has room in a narrow panel.
import { memo, useMemo, useState, type ReactNode } from "react";
import { NodeSelection } from "@tiptap/pm/state";
import { redo, redoDepth, undo, undoDepth } from "@tiptap/pm/history";
import { deleteColumn, deleteRow, deleteTable, mergeCells, splitCell } from "@tiptap/pm/tables";
import { Tool } from "../../editor/Tool";
import { Bar, Divider, NumberTool } from "../kit/bar";
import { ColorDrop, Colors, Drop, type At, type Entry } from "../kit/popup";
import { changeCase, clearFormatting, grow, indent, insertBreak, insertImages, insertLine, insertTable, insertText, setCells, setParagraphs, setRun, setStyle, setTable, toggleChecks, toggleEdge, toggleHead, toggleList, type Doc, type Shown } from "./commands";
import type { Copied, Side } from "./DocumentEditor";
import { toggleRun, type Ask } from "./keys";
import { PARA, RUN, type ParaProps, type RunProps } from "./props";
import { fontStack } from "./styles";

const FONTS = ["Aptos", "Arial", "Calibri", "Cambria", "Courier New", "Georgia", "Helvetica", "Times New Roman", "Trebuchet MS", "Verdana"];
const SIGNS = "– — … • · ° ′ ″ § ¶ † ‡ © ® ™ € £ ¥ ¢ × ÷ ± ≈ ≠ ≤ ≥ ∞ √ ∑ π µ Ω α β γ δ λ → ← ↑ ↓ ↔ ⇒ ✓ ✗ ★ ☆ ♥ ½ ¼ ¾ ⅓ ¹ ² ³ “ ” ‘ ’ « » ¿ ¡ Ä Ö Ü ß à á â ã å æ ç è é ê ë ì í î ï ñ ò ó ô õ ø ù ú û ý ÿ".split(" ");
/** The first in the list of styles, also when the file hides them. */
const COMMON = ["Normal", "Title", "Subtitle", "Heading 1", "Heading 2", "Heading 3", "Heading 4", "Heading 5", "Heading 6", "Quote"];
const SPACINGS = [["1", "Single"], ["1.15", "1.15"], ["1.5", "1.5"], ["2", "Double"]] as const;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const command = (doc: Doc, run: (state: Doc["view"]["state"], dispatch: Doc["view"]["dispatch"]) => boolean) => () => {
  run(doc.view.state, doc.view.dispatch);
  doc.view.focus();
};

interface Props {
  doc: Doc;
  shown: Shown;
  /** A new number after the document changed. */
  version: number;
  zoom: number | null;
  scale: number;
  onZoom(zoom: number | null): void;
  white: boolean;
  onWhite(white: boolean): void;
  side: Side;
  onSide(side: Side): void;
  painting: { copied: Copied; stays: boolean } | null;
  onPaint(painting: { copied: Copied; stays: boolean } | null): void;
  onAsk(what: Ask, at?: At): void;
  onAlt(): void;
  onChat(ask: boolean): void;
  onNotice(text: string): void;
}

export const Toolbar = memo(function Toolbar(props: Props) {
  const { doc, shown } = props;
  const { file, view } = doc;
  const { run, para } = shown;
  const { styles } = file;
  const own = useMemo(() => styles.theme.palette, [styles]);
  const picture = view.state.selection instanceof NodeSelection && view.state.selection.node.type.name === "image";
  const list = useMemo(() => {
    const all = [...styles.all.values()].filter((style) => style.type === "paragraph" && (style.shown || COMMON.includes(style.name) || style.id === shown.style || style === styles.normal));
    return all.sort((a, b) => (COMMON.indexOf(a.name) + 1 || 99) - (COMMON.indexOf(b.name) + 1 || 99) || a.order - b.order || a.name.localeCompare(b.name));
  }, [styles, shown.style]);
  const fonts = useMemo(() => [...new Set([...file.fonts, styles.look(null).run.font ?? "", ...FONTS, run.font ?? ""])].filter(Boolean).sort((a, b) => a.localeCompare(b)), [file, styles, run.font]);
  const files = (accept: string, then: (files: File[]) => void) => {
    const input = document.createElement("input");
    Object.assign(input, { type: "file", accept, multiple: true });
    input.onchange = () => then(Array.from(input.files ?? []));
    input.click();
  };
  const align = (["left", "center", "right", "justify"] as const).find((one) => one === para.align) ?? "left";
  const alignTo = (value: string) => () => setParagraphs(doc, () => ({ align: value }));

  const more: Entry[] = [
    { label: "Strikethrough", icon: "strike", keys: "⌘⇧X", on: !!run.strike, run: () => toggleRun(doc, "strike") },
    { label: "Superscript", icon: "sup", keys: "⌘.", on: run.v === "superscript", run: () => toggleRun(doc, "superscript") },
    { label: "Subscript", icon: "sub", keys: "⌘,", on: run.v === "subscript", run: () => toggleRun(doc, "subscript") },
    { label: "Small capitals", on: !!run.small, run: () => setRun(doc, { small: run.small ? null : true }) },
    "-",
    { label: "Change case", icon: "text", disabled: shown.empty, items: [
      { label: "UPPER CASE", run: () => changeCase(doc, "upper") },
      { label: "lower case", run: () => changeCase(doc, "lower") },
      { label: "Title Case", run: () => changeCase(doc, "title") },
      { label: "Sentence case", run: () => changeCase(doc, "sentence") },
    ] },
    { label: "Clear formatting", icon: "eraser", keys: "⌘\\", run: () => clearFormatting(doc) },
  ];
  const insert: Entry[] = [
    { label: "Picture…", icon: "image", run: () => files("image/png,image/jpeg,image/gif", (chosen) => void insertImages(doc, chosen).then((problem) => problem && props.onNotice(problem))) },
    { label: "Link…", icon: "link", keys: "⌘K", run: () => props.onAsk("link") },
    { label: "Comment…", icon: "comment", keys: "⌘⌥M", disabled: shown.empty, run: () => props.onAsk("comment") },
    { label: "Footnote…", icon: "footnote", keys: "⌘⌥F", run: () => props.onAsk("note") },
    "-",
    { label: "Page break", icon: "page-break", keys: "⌘Enter", run: () => insertBreak(doc, "pageBreak") },
    { label: "Horizontal line", icon: "divider", run: () => insertLine(doc) },
    { label: "Date", icon: "template-weekly-status", run: () => insertText(doc, new Date().toLocaleDateString(undefined, { dateStyle: "long" })) },
    "-",
    { label: "Header", icon: "header", run: () => toggleEdge(doc, "header") },
    { label: "Footer", icon: "header", run: () => toggleEdge(doc, "footer") },
  ];

  return (
    <Bar
      label="Document tools"
      end={
        <>
          <Tool icon="chat" title="Quote in chat" disabled={shown.empty} run={() => props.onChat(false)} />
          <Tool icon="ask" title="Ask agent about this" disabled={shown.empty} run={() => props.onChat(true)} />
          <Divider />
          <Tool icon="search" title="Find and replace (⌘F)" run={() => props.onAsk("find")} />
          <Tool icon="outline" title="Outline" active={props.side === "outline"} run={() => props.onSide(props.side === "outline" ? null : "outline")} />
          <Tool icon="comment" title="Comments and changes" active={props.side === "comments"} run={() => props.onSide(props.side === "comments" ? null : "comments")} />
          <Drop title="Zoom" text={props.zoom === null ? "Fit" : `${Math.round(props.zoom * 100)}%`} items={[
            { label: "Fit the panel", on: props.zoom === null, run: () => props.onZoom(null) },
            ...ZOOMS.map((zoom): Entry => ({ label: `${zoom * 100}%`, on: props.zoom === zoom, run: () => props.onZoom(zoom) })),
            "-",
            { label: "White page, also in dark mode", on: props.white, run: () => props.onWhite(!props.white) },
            { label: "Print, or save as PDF…", icon: "print", keys: "⌘P", run: () => props.onAsk("print") },
          ]} />
        </>
      }
    >
      <Tool icon="undo" title="Undo (⌘Z)" disabled={!undoDepth(view.state)} run={command(doc, undo)} />
      <Tool icon="redo" title="Redo (⌘⇧Z)" disabled={!redoDepth(view.state)} run={command(doc, redo)} />
      <Tool icon="paint" title="Copy this formatting to the text you select next. Press twice to go on" active={props.painting !== null} run={() => {
        if (props.painting) return props.onPaint(props.painting.stays ? null : { ...props.painting, stays: true });
        props.onPaint({ copied: copyLook(doc), stays: false });
      }} />
      <Divider />
      <select aria-label="Style of the paragraph" data-tip="Style of the paragraph" className="bbmd-picker bbmd-doc-styles" value={shown.styles > 1 ? "" : (shown.style ?? "")} onChange={(event) => setStyle(doc, event.target.value)}>
        {shown.styles > 1 ? <option value="" hidden>Mixed</option> : null}
        {list.map((style) => {
          const look = styles.look(style.id).run;
          return <option key={style.id} value={style.id} style={{ fontFamily: fontStack(look.font ?? ""), fontSize: Math.max(11, Math.min(20, (look.size ?? 11) * 1.05)), fontWeight: look.b ? 700 : 400, fontStyle: look.i ? "italic" : undefined }}>{style.name}</option>;
        })}
      </select>
      <select aria-label="Font" data-tip="Font" className="bbmd-picker bbmd-doc-fonts" value={run.font ?? ""} onChange={(event) => setRun(doc, { font: event.target.value })}>
        {run.font === null ? <option value="" hidden> </option> : null}
        {fonts.map((font) => <option key={font} value={font} style={{ fontFamily: fontStack(font) }}>{font}</option>)}
      </select>
      <NumberTool label="Size of the text" value={run.size} min={1} max={400} onChange={(size) => setRun(doc, { size: Math.round(size * 2) / 2 })} />
      <Divider />
      <Tool icon="bold" title="Bold (⌘B)" active={!!run.b} run={() => toggleRun(doc, "b")} />
      <Tool icon="italic" title="Italic (⌘I)" active={!!run.i} run={() => toggleRun(doc, "i")} />
      <Tool icon="underline" title="Underline (⌘U)" active={!!run.u && run.u !== "none"} run={() => toggleRun(doc, "u")} />
      <ColorDrop icon="text-color" title="Colour of the text" value={run.color === "auto" ? null : run.color} none="Automatic" own={own} onPick={(color) => setRun(doc, { color: color?.toLowerCase() ?? (styles.look(shown.style).run.color === "auto" ? null : "auto") })} />
      <ColorDrop icon="highlight" title="Highlight" value={run.hl} none="None" own={HIGHLIGHT} onPick={(color) => setRun(doc, { hl: color?.toLowerCase() ?? null })} />
      <Drop icon="more" title="More for the text" items={more} />
      <Divider />
      <Drop icon={align} title="Alignment" items={[
        { label: "Left", icon: "left", keys: "⌘⇧L", on: align === "left", run: alignTo("left") },
        { label: "Centre", icon: "center", keys: "⌘⇧E", on: align === "center", run: alignTo("center") },
        { label: "Right", icon: "right", keys: "⌘⇧R", on: align === "right", run: alignTo("right") },
        { label: "Justify", icon: "justify", keys: "⌘⇧J", on: align === "justify", run: alignTo("justify") },
      ]} />
      <Tool icon="bullet" title="List (⌘⇧8)" active={shown.list?.kind === "bullet"} run={() => toggleList(doc, "bullet")} />
      <Tool icon="numbered" title="Numbered list (⌘⇧7)" active={shown.list?.kind === "number"} run={() => toggleList(doc, "number")} />
      <Tool icon="checklist" title="Checklist (⌘⇧9)" run={() => toggleChecks(doc)} />
      <Tool icon="indent-out" title="Less indent (⌘[)" run={() => indent(doc, -1)} />
      <Tool icon="indent-in" title="More indent (⌘])" run={() => indent(doc, 1)} />
      <Drop icon="line-spacing" title="Spacing and indents">{() => <Spacing doc={doc} para={para} />}</Drop>
      <Divider />
      <Drop icon="table" title="Insert a table">{(close) => <SizeGrid onPick={(rows, columns) => { close(); insertTable(doc, rows, columns); }} />}</Drop>
      <Drop icon="omega" title="Special characters">{(close) => (
        <div className="bbmd-doc-signs" role="group" aria-label="Special characters">
          {SIGNS.map((sign, i) => <button key={sign} type="button" data-first={i === 0 || undefined} aria-label={sign} onClick={() => { close(); insertText(doc, sign); }}>{sign}</button>)}
        </div>
      )}</Drop>
      <Drop icon="plus" title="Insert" text="Insert" items={insert} />
      {shown.table ? <><Divider /><TableTools doc={doc} own={own} /></> : null}
      {picture ? <><Divider /><Drop icon="image" title="Picture" text="Picture" items={[
        { label: "Description…", icon: "text", run: props.onAlt },
        "-",
        { label: "Left", icon: "left", on: align === "left", run: alignTo("left") },
        { label: "Centre", icon: "center", on: align === "center", run: alignTo("center") },
        { label: "Right", icon: "right", on: align === "right", run: alignTo("right") },
        "-",
        { label: "As wide as the text", icon: "full", run: () => fullWidth(doc) },
        { label: "Delete", icon: "delete", danger: true, run: () => { view.dispatch(view.state.tr.deleteSelection()); view.focus(); } },
      ]} /></> : null}
    </Bar>
  );
}, (a, b) => (Object.keys(a) as (keyof Props)[]).every((key) => key.startsWith("on") || a[key] === b[key]));

const HIGHLIGHT = [["#ffff00", "Yellow"], ["#00ff00", "Green"], ["#00ffff", "Turquoise"], ["#ff00ff", "Pink"], ["#fff2cc", "Light yellow"], ["#d9ead3", "Light green"], ["#cfe2f3", "Light blue"], ["#f4cccc", "Light red"], ["#d9d2e9", "Light purple"], ["#c0c0c0", "Grey"]].map(([value, label]) => ({ value: value!, label: label! }));

function copyLook(doc: Doc): Copied {
  const { state } = doc.view;
  const { $from } = state.selection;
  const mark = (state.selection.empty ? $from.marks() : ($from.nodeAfter?.marks ?? $from.marks())).find(({ type }) => type.name === "run");
  const only = <T extends object>(from: object, keys: T): T => Object.fromEntries(Object.keys(keys).filter((key) => key !== "was" && key !== "mark").map((key) => [key, (from as Record<string, unknown>)[key]])) as T;
  return { run: mark ? only<RunProps>(mark.attrs, RUN) : null, para: only<ParaProps>($from.parent.isTextblock ? $from.parent.attrs : PARA, PARA) };
}
function fullWidth({ view }: Doc) {
  const { selection, tr } = view.state;
  if (!(selection instanceof NodeSelection)) return;
  const { attrs } = selection.node;
  const cell = view.nodeDOM(selection.from)?.parentElement?.closest("p");
  const width = Math.round(cell ? cell.clientWidth - parseFloat(getComputedStyle(cell).paddingLeft) - parseFloat(getComputedStyle(cell).paddingRight) : attrs.w);
  tr.setNodeMarkup(selection.from, null, { ...attrs, w: width, h: Math.max(1, Math.round((attrs.h * width) / attrs.w)) });
  view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, selection.from)));
  view.focus();
}

function Spacing({ doc, para }: { doc: Doc; para: ParaProps }) {
  // It stays open, so the numbers are its own from here on.
  const [now, setNow] = useState(para);
  const set = (change: Partial<ParaProps>) => {
    setNow({ ...now, ...change });
    setParagraphs(doc, () => change);
  };
  const row = (label: string, tool: ReactNode) => <div className="bbmd-doc-row"><span>{label}</span>{tool}</div>;
  const points = (label: string, key: "before" | "after" | "left" | "right" | "first", min = 0) => row(label, <NumberTool label={`${label}, in points`} value={now[key] ?? 0} min={min} max={1000} step={6} onChange={(value) => set({ [key]: value })} />);
  return (
    <div className="bbmd-doc-spacing">
      <div role="group" aria-label="Space between lines" className="bbmd-doc-choices">
        {SPACINGS.map(([line, label], i) => <button key={line} type="button" className="bbmd-tool" data-first={i === 0 || undefined} aria-pressed={now.line === line} onClick={() => set({ line })}>{label}</button>)}
      </div>
      {points("Space above", "before")}
      {points("Space below", "after")}
      {points("Indent at the left", "left")}
      {points("Indent at the right", "right")}
      {points("First line", "first", -500)}
      <p>In points: 72 are an inch. A first line below 0 hangs out.</p>
    </div>
  );
}

const [ROWS, COLUMNS] = [8, 10];
function SizeGrid({ onPick }: { onPick(rows: number, columns: number): void }) {
  const [size, setSize] = useState({ rows: 1, columns: 1 });
  return (
    <div className="bbmd-doc-sizes" role="grid" aria-label="Size of the table" tabIndex={0} data-first onKeyDown={(event) => {
      const by = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] }[event.key];
      if (event.key === "Enter" || event.key === " ") onPick(size.rows, size.columns);
      else if (by) setSize((old) => ({ rows: Math.min(ROWS, Math.max(1, old.rows + by[0]!)), columns: Math.min(COLUMNS, Math.max(1, old.columns + by[1]!)) }));
      else return;
      event.preventDefault();
    }}>
      <div onPointerDown={(event) => event.preventDefault()} onClick={() => onPick(size.rows, size.columns)}>
        {Array.from({ length: ROWS * COLUMNS }, (_, i) => {
          const [row, column] = [Math.floor(i / COLUMNS) + 1, (i % COLUMNS) + 1];
          return <i key={i} data-on={(row <= size.rows && column <= size.columns) || undefined} onPointerEnter={() => setSize({ rows: row, columns: column })} />;
        })}
      </div>
      <span aria-live="polite">{size.columns} × {size.rows}</span>
    </div>
  );
}

export function tableItems(doc: Doc): Entry[] {
  const { state } = doc.view;
  const head = (() => {
    const { $from } = state.selection;
    for (let depth = $from.depth; depth > 0; depth -= 1) if ($from.node(depth).type.name === "table") return $from.node(depth);
    return null;
  })();
  return [
    { label: "Row above", icon: "row-above", run: () => grow(doc, "above") },
    { label: "Row below", icon: "row-below", run: () => grow(doc, "below") },
    { label: "Column to the left", icon: "column-left", run: () => grow(doc, "left") },
    { label: "Column to the right", icon: "column-right", run: () => grow(doc, "right") },
    "-",
    { label: "Merge the cells", icon: "merge", disabled: !mergeCells(state), run: command(doc, mergeCells) },
    { label: "Split the cell", icon: "table", disabled: !splitCell(state), run: command(doc, splitCell) },
    { label: "Header row, on each page", icon: "header", on: !!head?.firstChild!.attrs.head, run: () => toggleHead(doc) },
    "-",
    { label: "Text at the top, middle or bottom", icon: "align-middle", items: [{ label: "Top", icon: "align-top", run: () => setCells(doc, { valign: null }) }, { label: "Middle", icon: "align-middle", run: () => setCells(doc, { valign: "center" }) }, { label: "Bottom", icon: "align-bottom", run: () => setCells(doc, { valign: "bottom" }) }] },
    { label: "Lines", icon: "table", items: [{ label: "All lines", run: () => setTable(doc, { border: "all" }) }, { label: "No lines", run: () => setTable(doc, { border: "none" }) }] },
    { label: "Place of the table", icon: "center", items: [{ label: "Left", run: () => setTable(doc, { align: null }) }, { label: "Centre", run: () => setTable(doc, { align: "center" }) }, { label: "Right", run: () => setTable(doc, { align: "right" }) }] },
    "-",
    { label: "Delete the row", icon: "delete-row", danger: true, run: command(doc, deleteRow) },
    { label: "Delete the column", icon: "delete-column", danger: true, run: command(doc, deleteColumn) },
    { label: "Delete the table", icon: "delete", danger: true, run: command(doc, deleteTable) },
  ];
}
function TableTools({ doc, own }: { doc: Doc; own: { value: string; label: string }[] }) {
  return (
    <>
      <Drop icon="table" title="Table" text="Table" items={tableItems(doc)} />
      <Drop icon="fill" title="Colour of the cells">{(close) => <Colors value={null} none="No colour" own={own} onPick={(fill) => { close(); setCells(doc, { fill: fill?.toLowerCase() ?? null }); }} />}</Drop>
    </>
  );
}
