// The tools above the slide: a row for what can be put on it, and one for what is chosen.
import { useMemo, useState, type ReactNode } from "react";
import type { IconName } from "../../editor/icons";
import { Tool } from "../../editor/Tool";
import { Bar, Divider, NumberTool } from "../kit/bar";
import { ColorDrop, Colors, Drop, type Entry } from "../kit/popup";
import { presetGeometry, SHAPE_MENU } from "./geometry";
import { layoutOf } from "./ops";
import { backgroundOf, hexOf, themeColors, type Fill } from "./scene";
import { nvOf, shownOf, type World } from "./shapes";
import { lookOfShape } from "./SlideView";
import { LayoutDrop } from "./Strip";
import { cellAt, isCovered, rowsOf, tableOf } from "./table";
import { cellLooks, TABLE_STYLES } from "./table-look";
import { bodyLook, bodyOf, fontCss } from "./text";
import { NO_LOOK, setAlign, setBold, setBullet, setColor, setFont, setHighlight, setItalic, setLevel, setSize, setSpacing, setStrike, setUnderline, type TextState } from "./text-change";
import type { LineChange, Slides } from "./use-slides";
import { at, flag, num } from "./xml";

const CM = 9525 / 360000;
const FONTS = ["Aptos", "Arial", "Arial Black", "Calibri", "Cambria", "Candara", "Comic Sans MS", "Consolas", "Courier New", "Garamond", "Georgia", "Helvetica Neue", "Impact", "Segoe UI", "Tahoma", "Times New Roman", "Trebuchet MS", "Verdana"];
const HIGHLIGHTS = [["#ffff00", "Yellow"], ["#00ff00", "Green"], ["#00ffff", "Turquoise"], ["#ff00ff", "Pink"], ["#fff2cc", "Light yellow"], ["#d9ead3", "Light green"], ["#cfe2f3", "Light blue"], ["#f4cccc", "Light red"]].map(([value, label]) => ({ value: value!, label: label! }));
const LINES: [preset: string, label: string, arrow: boolean][] = [["line", "Line", false], ["straightConnector1", "Arrow", true], ["bentConnector3", "Bent connector", false], ["bentConnector3", "Bent arrow", true], ["curvedConnector3", "Curved connector", false], ["curvedConnector3", "Curved arrow", true]];
const DASH_NAMES: [string, string][] = [["solid", "Solid"], ["sysDot", "Dots"], ["dash", "Dashes"], ["lgDash", "Long dashes"], ["dashDot", "Dash and dot"], ["lgDashDotDot", "Dash and two dots"]];
const END_NAMES: [string, string][] = [["none", "None"], ["triangle", "Triangle"], ["arrow", "Open arrow"], ["stealth", "Sharp arrow"], ["diamond", "Diamond"], ["oval", "Dot"]];

export const chooseFiles = (accept: string, then: (file: File) => void) => {
  const input = Object.assign(document.createElement("input"), { type: "file", accept });
  input.onchange = () => input.files?.[0] && then(input.files[0]);
  input.click();
};
const solid = (fill: Fill | undefined) => (fill?.kind === "solid" ? hexOf(fill.color) : null);

export interface ToolsProps {
  s: Slides;
  onLink(): void;
  onFind(): void;
  onShow(): void;
}

export function Tools({ s, onLink, onFind, onShow }: ToolsProps) {
  const { deck, scene, slide } = s;
  const none = !scene;
  return (
    <div className="bbmd-slide-bars">
      <Bar
        label="Slide tools"
        end={
          <>
            <Tool icon="chat" title="Quote in chat" disabled={none} run={() => s.quote(false)} />
            <Tool icon="ask" title="Ask agent about this" disabled={none} run={() => s.quote(true)} />
            <Tool icon="search" title="Find and replace (⌘F)" run={onFind} />
            <button type="button" className="bbmd-tool bbmd-slide-show" disabled={none} data-tip="Present from this slide (⌘Enter)" onMouseDown={(event) => event.preventDefault()} onClick={onShow}><PlayIcon />Present</button>
          </>
        }
      >
        <Tool icon="undo" title="Undo (⌘Z)" disabled={!deck.canUndo} run={s.undo} />
        <Tool icon="redo" title="Redo (⌘⇧Z)" disabled={!deck.canRedo} run={s.redo} />
        <Divider />
        <Tool icon="plus" title="New slide (⌃M)" run={() => s.addSlide()} />
        <LayoutDrop s={s} title="New slide with a layout" text="Slide" now={null} onPick={(layout) => s.addSlide(layout)} />
        <Divider />
        <Tool icon="text-box" title="Text box" active={s.drawing?.kind === "text"} disabled={none} run={() => s.setDrawing(s.drawing?.kind === "text" ? null : { kind: "text" })} />
        <Drop icon="shapes" title="Shape" active={s.drawing?.kind === "shape"} disabled={none}>
          {(close) => (
            <div className="bbmd-slide-shapes">
              {SHAPE_MENU.map(([group, shapes]) => (
                <div key={group}>
                  <small>{group}</small>
                  <div role="group" aria-label={group}>
                    {shapes.map(([preset, label], i) => {
                      const { d, lines } = presetGeometry(preset, 20, 16);
                      return (
                        <button key={preset} type="button" title={label} aria-label={label} data-first={(group === "Basic" && i === 0) || undefined} onClick={() => { close(); s.setDrawing({ kind: "shape", preset, label }); }}>
                          <svg viewBox="-2 -2 24 20" aria-hidden><path d={d} fillRule="evenodd" />{lines ? <path d={lines} fill="none" /> : null}</svg>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Drop>
        <Drop icon="line" title="Line or connector" active={s.drawing?.kind === "line"} disabled={none} items={LINES.map(([preset, label, arrow]): Entry => ({ label, run: () => s.setDrawing({ kind: "line", preset, label, arrow }) }))} />
        <Tool icon="image" title="Picture: from a file, or paste or drop one" disabled={none} run={() => chooseFiles("image/*", (file) => void s.addPicture(file, file.name))} />
        <Drop icon="table" title="Table" disabled={none}>{(close) => <SizeGrid onPick={(rows, columns) => { close(); s.addTable(rows, columns); }} />}</Drop>
      </Bar>
      <Bar label="Tools for what is chosen">
        {none ? <span className="bbmd-slide-hint">This presentation has no slides yet.</span> : !s.handle && !s.selected.length ? <SlideTools s={s} layout={slide && layoutOf(deck, slide.path)} /> : <ChosenTools s={s} onLink={onLink} />}
      </Bar>
    </div>
  );
}
const PlayIcon = () => <svg viewBox="0 0 16 16" aria-hidden className="bbmd-icon"><path d="M4.5 2.75v10.5L13 8z" fill="currentColor" /></svg>;

function SizeGrid({ onPick }: { onPick(rows: number, columns: number): void }) {
  const [[rows, columns], setSize] = useState<[number, number]>([1, 1]);
  return (
    <div className="bbmd-slide-sizes">
      <div role="grid" aria-label="Size of the table" onKeyDown={(event) => {
        const by = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[event.key];
        if (!by) return;
        event.preventDefault();
        const [y, x] = [Math.min(8, Math.max(1, rows + by[0]!)), Math.min(8, Math.max(1, columns + by[1]!))];
        setSize([y, x]);
        (event.currentTarget.children[(y - 1) * 8 + x - 1] as HTMLElement).focus();
      }}>
        {Array.from({ length: 64 }, (_, i) => {
          const [y, x] = [Math.floor(i / 8) + 1, (i % 8) + 1];
          return <button key={i} type="button" data-first={i === 0 || undefined} tabIndex={y === rows && x === columns ? 0 : -1} aria-label={`${y} by ${x}`} data-on={(y <= rows && x <= columns) || undefined} onPointerEnter={() => setSize([y, x])} onClick={() => onPick(y, x)} />;
        })}
      </div>
      <small>{rows} × {columns}</small>
    </div>
  );
}

function SlideTools({ s, layout }: { s: Slides; layout: string | null }) {
  const scene = s.scene!;
  const many = s.chosen.length > 1;
  return (
    <>
      <LayoutDrop s={s} title="Layout of the slide" icon="layout" text="Layout" now={layout} onPick={s.setLayout} />
      <ColorDrop icon="fill" title="Background" value={solid(backgroundOf(scene))} none="That of the layout" own={themeColors(scene)} onPick={s.setBackground} />
      <Divider />
      <Tool icon="duplicate" title={many ? "Duplicate the slides" : "Duplicate the slide"} run={s.duplicateSlides} />
      <Tool icon="hidden" title={many ? "Hide the slides, or show them again" : "Hide the slide when presenting"} active={s.deck.isHidden(s.slide!.path)} run={() => void s.hideSlides()} />
      <Tool icon="delete" title={many ? "Delete the slides" : "Delete the slide"} danger run={s.removeSlides} />
      <span className="bbmd-slide-hint">{many ? `${s.chosen.length} slides chosen` : "Press something on the slide to change it"}</span>
    </>
  );
}

function ChosenTools({ s, onLink }: { s: Slides; onLink(): void }) {
  const scene = s.scene!;
  const { selected, table } = s;
  const own = useMemo(() => themeColors(scene), [scene]);
  const one = selected[0] ?? null;
  const picture = selected.length === 1 && one?.kind === "picture";
  const paints = selected.some(({ kind }) => kind === "shape" || kind === "line" || kind === "picture" || kind === "group");
  const first = one && one.kind !== "table" && one.kind !== "chart" && one.kind !== "locked" && one.kind !== "group" ? lookOfShape(one.el, scene) : null;
  const cell = table && cellFill(s);
  const text = s.textState();
  return (
    <>
      {selected.length && !(s.handle && !s.editing) ? (
        <>
          {picture ? <Tool icon="image" title="Replace the picture" run={() => chooseFiles("image/*", (file) => void s.replacePicture(file, file.name))} /> : null}
          {table || (paints && one?.kind !== "line") ? <ColorDrop icon="fill" title={table ? "Fill of the cells" : "Fill"} value={table ? cell : solid(first?.fill)} none={table ? "That of the table" : "None"} own={own} onPick={s.setFill} /> : null}
          {paints ? <LineDrop s={s} own={own} line={first?.line ?? null} ends={selected.some(({ kind }) => kind === "line")} /> : null}
          {table ? <Drop icon="table" title="Table" text="Table" items={tableItems(s)} /> : null}
          <Tool icon="paint" title="Give this look to what you choose next. Or ⌘⌥C here and ⌘⌥V there" active={s.painting} run={() => s.paint(!s.painting)} />
          <Drop icon="layers" title="Arrange" items={arrangeItems(s)} />
          <Drop icon="measures" title="Size, place and description">{() => <Measures s={s} />}</Drop>
          <Divider />
        </>
      ) : null}
      {text ? <TextTools s={s} text={text} own={own} onLink={onLink} /> : <Tool icon="link" title="Link (⌘K)" disabled={!one || one.kind === "table"} run={onLink} />}
      <Divider />
      <Tool icon="delete" title="Delete (Delete)" danger disabled={!selected.length} run={s.remove} />
    </>
  );
}
function cellFill(s: Slides): string | null {
  const table = tableOf(shownOf(s.table!));
  const [y, x] = [s.cells?.top ?? 0, s.cells?.left ?? 0];
  const cell = cellAt(table, y, x);
  if (!cell || !table) return null;
  return solid(cellLooks(table, s.scene!, rowsOf(table).length, rowsOf(table)[0]!.children.length)(cell, y, x, num(cell, "rowSpan", 1), num(cell, "gridSpan", 1)).fill);
}

function LineDrop({ s, own, line, ends }: { s: Slides; own: ReturnType<typeof themeColors>; line: ReturnType<typeof lookOfShape>["line"]; ends: boolean }) {
  const color = line ? solid(line.fill) : null;
  const pick = (label: string, value: string, list: readonly (readonly [string, string])[], change: (value: string) => LineChange) => (
    <label className="bbmd-slide-row"><span>{label}</span>
      <select className="bbmd-picker" aria-label={label} value={list.some(([one]) => one === value) ? value : list[0]![0]} onChange={(event) => s.setLine(change(event.target.value))}>{list.map(([one, words]) => <option key={one} value={one}>{words}</option>)}</select>
    </label>
  );
  return (
    <Drop title="Outline" className="bbmd-color-drop" icon="outline-line" text={<span aria-hidden className="bbmd-color-bar" style={{ background: color ?? "transparent" }} />}>
      {() => (
        <div>
          <Colors value={color} none="None" own={own} onPick={(value) => s.setLine({ color: value })} />
          <div className="bbmd-slide-rows">
            <Row label="Width"><NumberTool label="Width of the line, in points" value={line ? Math.round((line.width / 96) * 72 * 100) / 100 : 0} min={0.25} max={100} step={0.5} onChange={(width) => s.setLine({ width })} /></Row>
            {pick("Dashes", line?.dash ?? "solid", DASH_NAMES, (dash) => ({ dash }))}
            {ends ? pick("Start", line?.head ?? "none", END_NAMES, (head) => ({ head })) : null}
            {ends ? pick("End", line?.tail ?? "none", END_NAMES, (tail) => ({ tail })) : null}
          </div>
        </div>
      )}
    </Drop>
  );
}
const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="bbmd-slide-row"><span>{label}</span>{children}</div>;

function Measures({ s }: { s: Slides }) {
  const scene = s.scene!;
  const one = s.selected.length === 1 ? s.selected[0]! : null;
  const world = one && s.worldOf(one.key);
  const look = one && (one.kind === "shape" || one.kind === "picture") ? lookOfShape(one.el, scene) : null;
  const picture = one?.kind === "picture" ? at(shownOf(one), "blipFill", "blip", "alphaModFix") : null;
  const opacity = one?.kind === "picture" ? num(picture, "amt", 100000) / 1000 : look?.fill.kind === "solid" ? look.fill.color[3] * 100 : null;
  const set = (change: Partial<World>) => one && world && s.move(new Map([[one.key, { ...world, ...change }]]), "", true);
  const place = (label: string, value: number, change: (px: number) => Partial<World>, min = -500) => <Row label={label}><NumberTool label={`${label}, in centimetres`} value={Math.round(value * CM * 100) / 100} min={min} max={500} step={0.1} onChange={(cm) => set(change(cm / CM))} /></Row>;
  if (!one || !world) return <p className="bbmd-slide-hint">Choose one shape to see its numbers.</p>;
  const { cx, cy, w, h } = world;
  return (
    <div className="bbmd-slide-rows bbmd-slide-measures">
      {place("Left", cx - w / 2, (x) => ({ cx: x + w / 2 }))}
      {place("Top", cy - h / 2, (y) => ({ cy: y + h / 2 }))}
      {place("Width", w, (next) => ({ w: next, cx: cx - w / 2 + next / 2 }), 0)}
      {place("Height", h, (next) => ({ h: next, cy: cy - h / 2 + next / 2 }), 0)}
      {one.kind === "table" || one.kind === "chart" ? null : <Row label="Turned"><NumberTool label="Turned, in degrees" value={Math.round(world.rot * 10) / 10} min={-360} max={360} step={15} onChange={(rot) => set({ rot: (rot + 360) % 360 })} /></Row>}
      {opacity === null ? null : <Row label="Opacity"><NumberTool label="Opacity, in percent" value={Math.round(opacity)} min={0} max={100} step={10} onChange={(value) => s.setOpacity(value / 100)} /></Row>}
      <label className="bbmd-slide-alt"><span>Description, for people who can't see it</span>
        <textarea rows={3} className="bbmd-field" defaultValue={nvOf(shownOf(one))?.getAttribute("descr") ?? ""} onKeyDown={(event) => event.key !== "Escape" && event.stopPropagation()} onBlur={(event) => s.setAlt(event.target.value)} />
      </label>
    </div>
  );
}

function TextTools({ s, text, own, onLink }: { s: Slides; text: TextState; own: ReturnType<typeof themeColors>; onLink(): void }) {
  const scene = s.scene!;
  const { major, minor } = scene.theme;
  const change = s.changeText;
  const fonts = useMemo(() => [...new Set([...FONTS, text.font ?? ""])].filter((font) => font && font !== major && font !== minor).sort((a, b) => a.localeCompare(b)), [text.font, major, minor]);
  const alignIcon: IconName = text.align ?? "left";
  const node = s.selected.find(({ kind }) => kind === "shape") ?? null;
  const body = node && bodyOf(shownOf(node));
  const anchor = s.table ? (cellAt(tableOf(shownOf(s.table)), s.cells?.top ?? 0, s.cells?.left ?? 0)?.lastElementChild?.getAttribute("anchor") ?? "t") : body ? bodyLook(shownOf(node!), scene).anchor : null;
  const align = (value: NonNullable<TextState["align"]>, label: string, key: string): Entry => ({ label, icon: value, keys: `⌘⇧${key}`, on: text.align === value, run: () => change(() => setAlign(value)) });
  return (
    <>
      <select aria-label="Font" data-tip="Font" className="bbmd-picker bbmd-slide-fonts" value={text.font === major ? "+mj-lt" : text.font === minor ? "+mn-lt" : (text.font ?? "")} onChange={(event) => { change(() => setFont(event.target.value)); s.handle?.focus(); }}>
        {text.font === null ? <option value="" hidden>Several</option> : null}
        {major !== minor ? <option value="+mj-lt" style={{ fontFamily: fontCss(major) }}>{major} (titles)</option> : null}
        <option value="+mn-lt" style={{ fontFamily: fontCss(minor) }}>{minor} (theme)</option>
        {fonts.map((font) => <option key={font} value={font} style={{ fontFamily: fontCss(font) }}>{font}</option>)}
      </select>
      <NumberTool label="Size of the text" value={text.size} min={1} max={400} onChange={(size) => change(() => setSize(Math.round(size * 10) / 10))} />
      <Tool icon="bold" title="Bold (⌘B)" active={text.bold} run={() => change(() => setBold(!text.bold))} />
      <Tool icon="italic" title="Italic (⌘I)" active={text.italic} run={() => change(() => setItalic(!text.italic))} />
      <Tool icon="underline" title="Underline (⌘U)" active={text.underline} run={() => change(() => setUnderline(!text.underline))} />
      <Tool icon="strike" title="Strikethrough (⌘⇧X)" active={text.strike} run={() => change(() => setStrike(!text.strike))} />
      <ColorDrop icon="text-color" title="Colour of the text" value={text.color} none="Automatic" own={own} onPick={(color) => change(() => setColor(color, scene))} />
      <ColorDrop icon="highlight" title="Highlight" value={text.highlight} none="None" own={HIGHLIGHTS} onPick={(color) => change(() => setHighlight(color))} />
      <Tool icon="link" title="Link (⌘K)" active={text.link !== null && text.link !== undefined} run={onLink} />
      <Divider />
      <Drop icon={alignIcon} title="Alignment" items={[
        align("left", "Left", "L"), align("center", "Centre", "E"), align("right", "Right", "R"), align("justify", "Justify", "J"),
        ...(anchor ? ["-" as const, ...([["t", "Top", "align-top"], ["ctr", "Middle", "align-middle"], ["b", "Bottom", "align-bottom"]] as const).map(([value, label, icon]): Entry => ({ label, icon, on: anchor === value, run: () => void s.anchorText(value) }))] : []),
      ]} />
      <Tool icon="bullet" title="List (⌘⇧8)" active={text.bullet === "char"} run={() => change((look) => setBullet(text.bullet === "char" ? "none" : "char", look))} />
      <Tool icon="numbered" title="Numbered list (⌘⇧7)" active={text.bullet === "auto"} run={() => change((look) => setBullet(text.bullet === "auto" ? "none" : "auto", look))} />
      <Tool icon="indent-out" title="Less indent (⇧Tab)" run={() => change(() => setLevel(-1))} />
      <Tool icon="indent-in" title="More indent (Tab)" run={() => change(() => setLevel(1))} />
      <Drop icon="line-spacing" title="Space between lines, and signs of lists" items={[
        ...[1, 1.15, 1.5, 2].map((lines): Entry => ({ label: lines === 1 ? "Single" : lines === 2 ? "Double" : String(lines), on: text.spacing === lines, run: () => change(() => setSpacing(lines)) })),
        "-",
        { label: "Signs", icon: "bullet", items: [["•", "Dot"], ["–", "Dash"], ["▪", "Square"], ["○", "Ring"], ["✓", "Tick"], ["➔", "Arrow"]].map(([sign, label]): Entry => ({ label: `${sign}  ${label}`, run: () => change((look) => setBullet("char", look, sign)) })) },
        { label: "Numbers", icon: "numbered", items: [["arabicPeriod", "1. 2. 3."], ["arabicParenR", "1) 2) 3)"], ["alphaLcPeriod", "a. b. c."], ["alphaUcPeriod", "A. B. C."], ["romanLcPeriod", "i. ii. iii."], ["romanUcPeriod", "I. II. III."]].map(([sign, label]): Entry => ({ label: label!, run: () => change((look) => setBullet("auto", look, sign)) })) },
        ...(body ? ["-" as const, { label: "When the text is too long", items: ([["none", "Let it go over the edge"], ["shrink", "Make the text smaller"], ["grow", "Make the shape larger"]] as const).map(([fit, label]): Entry => ({ label, on: bodyLook(shownOf(node!), scene).fit === fit, run: () => s.setFit(fit) })) }] : []),
      ]} />
      <Tool icon="eraser" title="Clear formatting (⌘\)" run={() => change(() => NO_LOOK)} />
    </>
  );
}

// Menus

export function arrangeItems(s: Slides): Entry[] {
  const { selected } = s;
  const many = selected.length > 1;
  const flip = (name: "flipH" | "flipV") => () => s.move(new Map(s.keys.map((key) => [key, { ...s.worldOf(key)!, [name]: !s.worldOf(key)![name] }])));
  return [
    { label: "Bring to front", keys: "⌘⇧]", run: () => s.order("front") },
    { label: "Bring forward", keys: "⌘]", run: () => s.order("forward") },
    { label: "Send backward", keys: "⌘[", run: () => s.order("backward") },
    { label: "Send to back", keys: "⌘⇧[", run: () => s.order("back") },
    "-",
    { label: many ? "Align" : "Align on the slide", items: [
      { label: "Left", icon: "left", run: () => s.align("left") },
      { label: "Centre", icon: "center", run: () => s.align("center") },
      { label: "Right", icon: "right", run: () => s.align("right") },
      "-",
      { label: "Top", icon: "align-top", run: () => s.align("top") },
      { label: "Middle", icon: "align-middle", run: () => s.align("middle") },
      { label: "Bottom", icon: "align-bottom", run: () => s.align("bottom") },
    ] },
    { label: "Same size as the first", disabled: !many || selected.some(({ kind }) => kind === "table" || kind === "line" || kind === "locked"), items: [
      { label: "Width", run: () => s.sameSize("w") },
      { label: "Height", run: () => s.sameSize("h") },
      { label: "Both", run: () => s.sameSize("both") },
    ] },
    { label: "Even spaces", disabled: selected.length < 3, items: [
      { label: "From left to right", run: () => s.distribute(false) },
      { label: "From top to bottom", run: () => s.distribute(true) },
    ] },
    { label: "Flip", disabled: selected.some(({ kind }) => kind === "table" || kind === "chart" || kind === "locked"), items: [{ label: "Left to right", run: flip("flipH") }, { label: "Top to bottom", run: flip("flipV") }] },
    "-",
    { label: "Group", keys: "⌘G", disabled: !s.canGroup, run: s.group },
    { label: "Ungroup", keys: "⌘⇧G", disabled: !selected.some(({ kind }) => kind === "group"), run: s.ungroup },
  ];
}
export function tableItems(s: Slides): Entry[] {
  const { tools, cells } = s;
  const table = tableOf(shownOf(s.table!));
  const tblPr = at(table, "tblPr");
  const cell = cells && cellAt(table, cells.top, cells.left);
  const several = cells !== null && (cells.bottom > cells.top || cells.right > cells.left);
  const merged = cell !== null && !isCovered(cell) && (num(cell, "rowSpan", 1) > 1 || num(cell, "gridSpan", 1) > 1);
  const has = (name: string, label: string): Entry => ({ label, on: flag(tblPr, name), run: () => tools.flag(name, !flag(tblPr, name)) });
  const style = at(tblPr, "tableStyleId")?.textContent ?? "";
  return [
    { label: "Row above", icon: "row-above", run: () => tools.row(false) },
    { label: "Row below", icon: "row-below", run: () => tools.row(true) },
    { label: "Column on the left", icon: "column-left", run: () => tools.column(false) },
    { label: "Column on the right", icon: "column-right", run: () => tools.column(true) },
    "-",
    { label: "Merge the cells", icon: "merge", disabled: !several || (merged && cellsAre(cells!, cell!)), run: tools.merge },
    { label: "Split the cell", icon: "borders", disabled: !merged, run: tools.split },
    "-",
    { label: "Look", icon: "paint", items: TABLE_STYLES.map(([id, label]): Entry => ({ label, on: style === id, run: () => tools.style(id) })) },
    { label: "Parts of the look", icon: "rules", items: [has("firstRow", "First row"), has("lastRow", "Last row"), has("bandRow", "Stripes"), has("firstCol", "First column"), has("lastCol", "Last column"), has("bandCol", "Striped columns")] },
    "-",
    { label: several && cells!.bottom > cells!.top ? "Delete the rows" : "Delete the row", icon: "delete-row", danger: true, disabled: !cells, run: tools.removeRows },
    { label: several && cells!.right > cells!.left ? "Delete the columns" : "Delete the column", icon: "delete-column", danger: true, disabled: !cells, run: tools.removeColumns },
  ];
}
/** One merged cell is all that is chosen. */
const cellsAre = (cells: NonNullable<Slides["cells"]>, cell: Element) => cells.bottom - cells.top + 1 === num(cell, "rowSpan", 1) && cells.right - cells.left + 1 === num(cell, "gridSpan", 1);
