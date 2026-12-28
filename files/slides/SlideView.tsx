// A slide as it looks, at its real size. The small pictures, the canvas and the show all use it, scaled.
import { memo, useId, useMemo, type CSSProperties, type ReactNode } from "react";
import { Chart, readChart } from "../office/chart";
import type { Deck } from "./deck";
import { geometryOf, type Geometry } from "./geometry";
import { promptOf } from "./ops";
import { ancestorsOf, backgroundOf, colorOf, css, DASHES, fillIn, fillOfStyle, kinOf, lineOf, NONE, placeholderOf, sceneOf, shadowOf, showsMaster, type Fill, type Line, type Scene } from "./scene";
import { nodesOf, nvOf, placesOf, shownOf, spPrOf, walk, type Node, type World } from "./shapes";
import { cellsOf, columnsOf, isCovered, rowsOf, tableOf } from "./table";
import { cellLooks } from "./table-look";
import { bodyLook, bodyOf, inlinesOf, levelOf, linkOf, lookOf, paragraphLook, paragraphsOf, paragraphStyle, plainText, runStyle, signsOf, textOfInline, type BodyLook, type TextLook } from "./text";
import { at, deep, num, rid } from "./xml";

/** `edit`: with the places that are still empty. */
export type Mode = "edit" | "show";

export const accents = (scene: Scene) => [1, 2, 3, 4, 5, 6].map((n) => scene.theme.colors[`accent${n}`]!);

// Text

/** The paragraphs of a text. `body` has them as `a:p`. */
export const Paragraphs = memo(function Paragraphs({ body, look, tighter = 0, number }: { body: Element; look: TextLook; tighter?: number; /** Of the slide, for its field. */ number?: number; /** Only to draw it again. */ revision?: number }) {
  const list = paragraphsOf(body);
  const signs = signsOf(list.map((p) => ({ level: levelOf(at(p, "pPr")), bullet: paragraphLook(at(p, "pPr"), look).bullet, empty: inlinesOf(p).length === 0 })));
  return list.map((p, i) => {
    const inlines = inlinesOf(p);
    const runs = inlines.length ? inlines.map((el) => at(el, "rPr")) : [at(p, "endParaRPr")];
    const last = inlines[inlines.length - 1];
    return (
      <p key={i} className="bbmd-slide-p" data-b={signs[i] || undefined} style={paragraphStyle(at(p, "pPr"), runs, look, tighter)}>
        {inlines.map((el, j) => {
          if (el.localName === "br") return <br key={j} />;
          const text = el.localName === "fld" && el.getAttribute("type") === "slidenum" && number ? String(number) : el.localName === "r" || el.localName === "fld" ? textOfInline(el) : textInside(el);
          return <span key={j} className="bbmd-slide-r" data-to={linkOf(at(el, "rPr"), look.scene) || undefined} style={runStyle(at(el, "rPr"), look)}>{text}</span>;
        })}
        {!last || last.localName === "br" ? <br /> : null}
      </p>
    );
  });
});
/** Of what isn't a run, such as a formula. */
export const textInside = (el: Element) => deep(el, "t").map((t) => t.textContent).join("");

export function boxStyle(look: BodyLook, area: NonNullable<Geometry["text"]>, flipV: boolean): CSSProperties {
  const [left, top, right, bottom] = area;
  const [w, h] = [Math.max(0, right - left), Math.max(0, bottom - top)];
  const sideways = look.vertical !== "";
  return {
    // A text on its side is laid out as if it wasn't, and then turned.
    left: sideways ? left + (w - h) / 2 : left,
    top: sideways ? top + (h - w) / 2 : top,
    width: sideways ? h : w,
    height: sideways ? w : h,
    transform: [sideways ? `rotate(${look.vertical === "vert" ? 90 : -90}deg)` : "", flipV ? "rotate(180deg)" : ""].filter(Boolean).join(" ") || undefined,
    padding: `${look.insets[1]}px ${look.insets[2]}px ${look.insets[3]}px ${look.insets[0]}px`,
    justifyContent: look.anchor === "ctr" ? "center" : look.anchor === "b" ? "flex-end" : "flex-start",
    alignItems: look.middle ? "center" : undefined,
  };
}
export const innerStyle = (look: BodyLook, first: Element | null, text: TextLook): CSSProperties => {
  const align = look.wrap ? undefined : paragraphLook(at(first, "pPr"), text).align;
  return {
    ["--fit" as string]: look.scale,
    ...(look.wrap ? (look.middle ? {} : { width: "100%" }) : { whiteSpace: "pre", alignSelf: align === "center" ? "center" : align === "right" ? "flex-end" : "flex-start" }),
    ...(look.columns > 1 ? { columnCount: look.columns, height: "100%" } : {}),
  };
};
function ShapeText({ shape, scene, area, flipV, mode, number }: { shape: Element; scene: Scene; area: NonNullable<Geometry["text"]>; flipV: boolean; mode: Mode; number?: number }) {
  const body = bodyOf(shape);
  if (!body) return null;
  const ph = placeholderOf(shape);
  const empty = plainText(body) === "" && !deep(body, "fld").length;
  if (empty && (!ph || mode === "show")) return null;
  const [look, text] = [bodyLook(shape, scene), lookOf(shape, scene)];
  const p = paragraphsOf(body)[0] ?? null;
  return (
    <div className="bbmd-slide-text" style={boxStyle(look, area, flipV)}>
      <div style={innerStyle(look, p, text)}>
        {empty ? (
          <p className="bbmd-slide-p bbmd-slide-prompt" style={{ ...paragraphStyle(at(p, "pPr"), [at(p, "endParaRPr")], text), textIndent: 0, paddingLeft: 0 }}>{promptOf(shape, scene.deck, scene.path)}</p>
        ) : (
          <Paragraphs body={body} look={text} tighter={look.tighter} number={number} />
        )}
      </div>
    </div>
  );
}

// Fills and lines

const ends: Record<string, string> = { triangle: "M0 0L10 5L0 10Z", stealth: "M0 0L10 5L0 10L3 5Z", diamond: "M0 5L5 0L10 5L5 10Z", oval: "M0 5A5 5 0 1 1 10 5A5 5 0 1 1 0 5Z" };
function Outline({ geometry, fill, line, w, h, flip }: { geometry: Geometry; fill: Fill; line: Line | null; w: number; h: number; flip?: string }) {
  const id = useId();
  const paint = (one: Fill, name: string): string => (one.kind === "solid" ? css(one.color) : one.kind === "gradient" ? `url(#${id}${name})` : "none");
  const stroke = line ? { stroke: paint(line.fill, "l"), strokeWidth: line.width, strokeDasharray: DASHES[line.dash]?.map((one) => one * line.width).join(" "), strokeLinejoin: "round" as const } : {};
  const end = (name: string, back: boolean) => {
    if (!line || !(name in ends) && name !== "arrow") return null;
    const open = name === "arrow";
    return (
      <marker id={`${id}${back ? "b" : "e"}`} viewBox="0 0 10 10" refX={name === "oval" || name === "diamond" ? 5 : 9} refY={5} markerWidth={Math.max(3, 9 / Math.max(1, line.width))} markerHeight={Math.max(3, 9 / Math.max(1, line.width))} orient={back ? "auto-start-reverse" : "auto"}>
        <path d={open ? "M1 0L9 5L1 10" : ends[name]} fill={open ? "none" : paint(line.fill, "l")} stroke={open ? paint(line.fill, "l") : "none"} strokeWidth={open ? 1.6 : 0} />
      </marker>
    );
  };
  const picture = fill.kind === "picture" ? fill : null;
  const open = geometry.open;
  return (
    <svg width={w} height={h} className="bbmd-slide-svg" style={{ transform: flip }} aria-hidden>
      <defs>
        {fill.kind === "gradient" ? <Gradient id={`${id}f`} fill={fill} w={w} h={h} /> : null}
        {line?.fill.kind === "gradient" ? <Gradient id={`${id}l`} fill={line.fill} w={w} h={h} /> : null}
        {picture ? <clipPath id={`${id}c`}><path d={geometry.d} clipRule="evenodd" /></clipPath> : null}
        {line && open ? <>{end(line.head, true)}{end(line.tail, false)}</> : null}
      </defs>
      {picture?.url ? <image href={picture.url} {...cropped(picture.crop, w, h)} preserveAspectRatio="none" clipPath={`url(#${id}c)`} opacity={picture.alpha} /> : null}
      {open || fill.kind === "none" ? <path d={geometry.d} fill="none" stroke="transparent" strokeWidth={Math.max(14, line?.width ?? 0)} className="bbmd-slide-grab" /> : null}
      <path d={geometry.d} fill={open ? "none" : paint(fill, "f")} fillRule="evenodd" {...stroke} markerStart={line && open && (line.head in ends || line.head === "arrow") ? `url(#${id}b)` : undefined} markerEnd={line && open && (line.tail in ends || line.tail === "arrow") ? `url(#${id}e)` : undefined} className={!open && fill.kind === "none" ? "bbmd-slide-hollow" : undefined} />
      {geometry.lines ? <path d={geometry.lines} fill="none" {...stroke} stroke={stroke.stroke ?? "rgb(0 0 0 / 0.25)"} /> : null}
    </svg>
  );
}
function Gradient({ id, fill, w, h }: { id: string; fill: Extract<Fill, { kind: "gradient" }>; w: number; h: number }) {
  const stops = fill.stops.map(({ at: place, color }, i) => <stop key={i} offset={place} stopColor={css([color[0], color[1], color[2], 1])} stopOpacity={color[3]} />);
  if (fill.angle === null) return <radialGradient id={id}>{stops}</radialGradient>;
  const angle = (fill.angle / 180) * Math.PI;
  const half = (Math.abs(w * Math.cos(angle)) + Math.abs(h * Math.sin(angle))) / 2;
  const [x, y] = [Math.cos(angle) * half, Math.sin(angle) * half];
  return <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={w / 2 - x} y1={h / 2 - y} x2={w / 2 + x} y2={h / 2 + y}>{stops}</linearGradient>;
}
/** Where all of a picture is when only a part of it shows in the box. */
export function cropped([left, top, right, bottom]: readonly number[], w: number, h: number): { x: number; y: number; width: number; height: number } {
  const [width, height] = [w / Math.max(0.001, 1 - left! - right!), h / Math.max(0.001, 1 - top! - bottom!)];
  return { x: -left! * width, y: -top! * height, width, height };
}
function backgroundStyle(fill: Fill): CSSProperties {
  if (fill.kind === "solid") return { background: css(fill.color) };
  if (fill.kind === "gradient") {
    const stops = fill.stops.map(({ at: place, color }) => `${css(color)} ${place * 100}%`).join(", ");
    return { background: fill.angle === null ? `radial-gradient(${stops})` : `linear-gradient(${fill.angle + 90}deg, ${stops})` };
  }
  return { background: fill.kind === "picture" && fill.url ? undefined : "#fff" };
}

// Each kind of shape

interface ContentProps {
  node: Node;
  w: number;
  h: number;
  flipH: boolean;
  flipV: boolean;
  mode: Mode;
  /** Its text is being edited, and drawn by the editor. For a table: the cell, such as `1,2`. */
  busy: string | null;
  number?: number;
}
const flipOf = (flipH: boolean, flipV: boolean) => (flipH || flipV ? `scale(${flipH ? -1 : 1}, ${flipV ? -1 : 1})` : undefined);

/** Its fill, outline and form, with what it gets from its layout and the theme. */
export function lookOfShape(el: Element, scene: Scene): { fill: Fill; line: Line | null; form: Element | null; shadow: ReturnType<typeof shadowOf> } {
  const up = ancestorsOf(el, scene);
  const list = [el, ...up].map(spPrOf);
  const style = at(el, "style");
  const paths = [scene.path, scene.layout, scene.master];
  let fill: Fill | null = null;
  list.forEach((spPr, i) => void (fill ??= fillIn(spPr, scene, null, paths[i] ?? scene.path)));
  if (at(list[0] ?? null, "grpFill")) {
    let group = el.parentElement;
    while (group && !fill) {
      fill = fillIn(at(group, "grpSpPr"), scene);
      group = group.parentElement;
    }
  }
  return {
    fill: fill ?? fillOfStyle(at(style, "fillRef"), scene) ?? NONE,
    line: lineOf(list.map((spPr) => at(spPr, "ln")), at(style, "lnRef"), scene),
    form: list.find((spPr) => at(spPr, "prstGeom") || at(spPr, "custGeom")) ?? null,
    shadow: shadowOf(list, at(style, "effectRef"), scene),
  };
}
const shadowStyle = (shadow: ReturnType<typeof shadowOf>): CSSProperties | undefined => (shadow ? { filter: `drop-shadow(${shadow.x.toFixed(1)}px ${shadow.y.toFixed(1)}px ${(shadow.blur / 2).toFixed(1)}px ${css(shadow.color)})` } : undefined);

/** Where the text of a shape goes in it. */
export function areaOf(geometry: Geometry, w: number, h: number, flipH: boolean): NonNullable<Geometry["text"]> {
  const [left, top, right, bottom] = geometry.text ?? [0, 0, w, h];
  return flipH ? [w - right, top, w - left, bottom] : [left, top, right, bottom];
}
function ShapeContent({ node, w, h, flipH, flipV, mode, busy, number }: ContentProps) {
  const el = shownOf(node);
  const { scene } = node;
  const look = useMemo(() => lookOfShape(el, scene), [el, scene]);
  const geometry = useMemo(() => geometryOf(look.form, w, h), [look, w, h]);
  const empty = mode === "edit" && placeholderOf(el) && plainText(bodyOf(el)) === "";
  return (
    <>
      <div style={shadowStyle(look.shadow)}><Outline geometry={geometry} fill={look.fill} line={look.line} w={w} h={h} flip={flipOf(flipH, flipV)} /></div>
      {empty && !busy ? <div className="bbmd-slide-empty" /> : null}
      {geometry.unknown && mode === "edit" ? <small className="bbmd-slide-label">{at(look.form, "prstGeom")?.getAttribute("prst")}</small> : null}
      {busy ? null : <ShapeText shape={el} scene={scene} area={areaOf(geometry, w, h, flipH)} flipV={flipV} mode={mode} number={number} />}
    </>
  );
}

function PictureContent({ node, w, h, flipH, flipV, mode }: ContentProps) {
  const el = shownOf(node);
  const { scene } = node;
  const fill = useMemo(() => fillIn(el, scene), [el, scene]);
  const look = useMemo(() => lookOfShape(el, scene), [el, scene]);
  const geometry = useMemo(() => geometryOf(look.form, w, h), [look, w, h]);
  const picture = fill?.kind === "picture" ? fill : null;
  const media = ["videoFile", "audioFile", "quickTimeFile"].find((name) => deep(at(el, "nvPicPr") ?? el, name).length);
  if (!picture?.url) return <Label text={picture?.path && mode === "edit" ? `Picture (${picture.path.split(".").pop()!.toUpperCase()}), which can't be shown here` : "Picture"} />;
  const { x, y, width, height } = cropped(picture.crop, w, h);
  const plain = (at(look.form, "prstGeom")?.getAttribute("prst") ?? "rect") === "rect" && !at(look.form, "custGeom");
  return (
    <div className="bbmd-slide-fill" style={{ ...shadowStyle(look.shadow), transform: flipOf(flipH, flipV) }}>
      {look.fill.kind === "none" ? null : <Outline geometry={geometry} fill={look.fill} line={null} w={w} h={h} />}
      <div className="bbmd-slide-fill" style={{ overflow: "hidden", clipPath: plain ? undefined : `path("${geometry.d}")` }}>
        <img src={picture.url} alt={nvOf(el)?.getAttribute("descr") ?? ""} draggable={false} decoding="async" style={{ position: "absolute", left: x, top: y, width, height, maxWidth: "none", opacity: picture.alpha }} />
      </div>
      {look.line ? <Outline geometry={geometry} fill={NONE} line={look.line} w={w} h={h} /> : null}
      {media ? <span className="bbmd-slide-play" aria-label={media === "audioFile" ? "Sound" : "Video"}><svg viewBox="0 0 16 16"><path d="M5 3l8 5-8 5z" fill="currentColor" /></svg></span> : null}
    </div>
  );
}

/** For cells: what the table's style says is before the defaults. */
export const cellLookOf = (cell: Element, scene: Scene, style: TextLook["style"]): TextLook => {
  const body = at(cell, "txBody");
  const list = at(body, "lstStyle");
  return { scene, near: list ? [list] : [], style, far: lookOf(cell, scene).far };
};
function TableContent({ node, w, h, busy }: ContentProps) {
  const { scene } = node;
  const table = tableOf(shownOf(node))!;
  const columns = columnsOf(table);
  const rows = rowsOf(table);
  const wide = columns.reduce((sum, col) => sum + num(col, "w"), 0) || 1;
  const high = rows.reduce((sum, row) => sum + num(row, "h"), 0) || 1;
  const taller = h / (high / 9525);
  const looks = cellLooks(table, scene, rows.length, columns.length);
  return (
    <table className="bbmd-slide-table" style={{ width: w }}>
      <colgroup>{columns.map((col, i) => <col key={i} style={{ width: `${(num(col, "w") / wide) * 100}%` }} />)}</colgroup>
      <tbody>
        {rows.map((row, y) => (
          <tr key={y} style={{ height: (num(row, "h") / 9525) * taller }}>
            {cellsOf(row).map((cell, x) => {
              if (isCovered(cell)) return null;
              const [down, across] = [num(cell, "rowSpan", 1), num(cell, "gridSpan", 1)];
              const look = looks(cell, y, x, down, across);
              const tcPr = at(cell, "tcPr");
              const inset = (name: string, otherwise: number) => num(tcPr, name, otherwise) / 9525;
              const anchor = tcPr?.getAttribute("anchor");
              const body = at(cell, "txBody");
              const [left, top, right, bottom] = look.borders;
              return (
                <td key={x} data-cell={`${y},${x}`} rowSpan={down} colSpan={across} style={{ ...(look.fill.kind === "none" ? {} : backgroundStyle(look.fill)), borderLeft: left ?? undefined, borderTop: top ?? undefined, borderRight: right ?? undefined, borderBottom: bottom ?? undefined, padding: `${inset("marT", 45720)}px ${inset("marR", 91440)}px ${inset("marB", 45720)}px ${inset("marL", 91440)}px`, verticalAlign: anchor === "ctr" ? "middle" : anchor === "b" ? "bottom" : "top" }}>
                  {body && busy !== `${y},${x}` ? <Paragraphs body={body} look={cellLookOf(cell, scene, { color: look.color, font: null, bold: look.bold, italic: look.italic })} /> : null}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ChartContent({ node, w, h }: ContentProps) {
  const { scene } = node;
  const { deck } = scene;
  const el = shownOf(node);
  const path = deck.relOf(scene.path, rid(at(el, "graphic", "graphicData", "chart")))?.target;
  const read = useMemo(() => {
    if (!path || !deck.has(path)) return null;
    try {
      return deck.memo("chart", path, () => {
        const doc = deck.xml(path);
        const words = colorOf(deep(at(doc.documentElement, "txPr") ?? doc.documentElement, "defRPr").map((one) => at(one, "solidFill")).find(Boolean) ?? null, scene);
        return { data: readChart(doc, (one) => { const color = colorOf(one, scene); return color ? css(color) : null; }), words: words && css(words) };
      });
    } catch {
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deck, path, scene]);
  if (!read) return <Label text="Chart" />;
  return <Chart data={read.data} width={w} height={h} palette={accents(scene)} textColor={read.words ?? (scene.theme.colors[scene.map.tx1!] ?? "#595959")} />;
}

const Label = ({ text }: { text: string }) => <div className="bbmd-slide-box"><span>{text}</span></div>;
/** What people call it. */
export function nameOfLocked(node: Node): string {
  const el = shownOf(node);
  const uri = at(el, "graphic", "graphicData")?.getAttribute("uri") ?? "";
  return uri.endsWith("/diagram") ? "SmartArt" : uri.endsWith("/ole") ? "Embedded object" : /chartex$/i.test(uri) ? "Chart" : deep(node.el, "contentPart").length ? "Drawing by hand" : node.el.localName === "AlternateContent" ? "Object of a newer PowerPoint" : "Object";
}
function LockedContent(props: ContentProps) {
  const { node } = props;
  const el = shownOf(node);
  if (node.nodes.length) return null; // its drawing has shapes of its own
  if (el.localName === "pic") return <PictureContent {...props} />;
  if (el.localName === "sp") return <ShapeContent {...props} busy={null} />;
  const picture = deep(el, "pic")[0];
  if (picture) return <PictureContent {...props} node={{ ...node, el: picture }} />;
  return <Label text={nameOfLocked(node)} />;
}
const CONTENT = { shape: ShapeContent, line: ShapeContent, picture: PictureContent, table: TableContent, chart: ChartContent, locked: LockedContent, group: () => null };
/** Drawn again only when it or its size changes, so moving a shape only moves its frame. */
const Content = memo(function Content(props: ContentProps) {
  const Kind = CONTENT[props.node.kind];
  return <Kind {...props} />;
});

function Shape({ node, world, mode, busy, number }: { node: Node; world: World; mode: Mode; busy: string | null; number?: number }) {
  const { cx, cy, w, h, rot, flipH, flipV } = world;
  // Of a drawing in SmartArt, the whole is what can be chosen.
  let owner = node;
  while (owner.parent?.kind === "locked") owner = owner.parent;
  return (
    <div data-k={owner.key} data-kind={node.kind} data-to={linkOf(nvOf(shownOf(node)), node.scene) || undefined} className="bbmd-slide-shape" style={{ width: w, height: h, transform: `translate(${cx - w / 2}px, ${cy - h / 2}px)${rot ? ` rotate(${rot}deg)` : ""}` }}>
      <Content node={node} w={w} h={h} flipH={flipH} flipV={flipV} mode={mode} busy={busy} number={number} />
    </div>
  );
}

const isPlace = (node: Node) => placeholderOf(shownOf(node)) !== null;
/** What the master and the layout draw behind every slide. */
const Behind = memo(function Behind({ scene, layout }: { scene: Scene; /** The layout itself is shown: its places, too. */ layout: boolean }) {
  const paths = [showsMaster(scene) ? scene.master : null, layout ? null : scene.layout].filter((path): path is string => path !== null && path !== scene.path);
  return <div className="bbmd-slide-behind">{paths.map((path) => {
    const nodes = nodesOf(sceneOf(scene.deck, path)).filter((node) => !isPlace(node));
    const places = placesOf(nodes);
    return [...walk(nodes)].filter(({ kind, hidden }) => kind !== "group" && !hidden).map((node) => <Shape key={`${path} ${node.key}`} node={node} world={places.get(node.key)!} mode="show" busy={null} />);
  })}</div>;
});

export interface SlideViewProps {
  deck: Deck;
  path: string;
  /** Of the deck, to know when to draw again. */
  revision: string;
  mode?: Mode;
  live?: ReadonlyMap<string, World>;
  busy?: { key: string; cell: string | null } | null;
  number?: number;
  children?: ReactNode;
}
export const revisionOf = (deck: Deck, path: string) => `${deck.revision(path)}/${deck.sharedRevision}`;

export const SlideView = memo(function SlideView({ deck, path, mode = "show", live, busy, number }: SlideViewProps) {
  const { width, height } = deck.size();
  const scene = sceneOf(deck, path);
  const isLayout = scene.root.localName === "sldLayout";
  const nodes = nodesOf(scene).filter((node) => !isLayout || !isPlace(node) || !["dt", "ftr", "sldNum"].includes(kinOf(placeholderOf(shownOf(node))!)));
  const places = placesOf(nodes, live);
  const background = useMemo(() => backgroundOf(scene), [scene]);
  const picture = background.kind === "picture" ? background : null;
  const [w, h] = [width / 9525, height / 9525];
  return (
    <div className="bbmd-slide" style={{ width: w, height: h, ...backgroundStyle(background) }}>
      {picture?.url ? <div className="bbmd-slide-back"><img src={picture.url} alt="" draggable={false} style={{ position: "absolute", maxWidth: "none", ...(({ x, y, ...size }) => ({ left: x, top: y, ...size }))(cropped(picture.crop, w, h)) }} /></div> : null}
      <Behind scene={scene} layout={isLayout} />
      {[...walk(nodes)].map((node) => (node.kind === "group" || node.hidden ? null : <Shape key={node.key} node={node} world={places.get(node.key)!} mode={mode} busy={busy?.key === node.key ? (busy.cell ?? "all") : null} number={number} />))}
    </div>
  );
});

/** The slide in `width` pixels. */
export function SmallSlide({ deck, path, revision, width, number, mode }: { deck: Deck; path: string; revision: string; width: number; number?: number; mode?: Mode }) {
  const size = deck.size();
  const scale = width / (size.width / 9525);
  return (
    <div aria-hidden inert className="bbmd-slide-small" style={{ width, height: (size.height / 9525) * scale }}>
      <div style={{ transform: `scale(${scale})`, transformOrigin: "0 0" }}><SlideView deck={deck} path={path} revision={revision} number={number} mode={mode} /></div>
    </div>
  );
}
