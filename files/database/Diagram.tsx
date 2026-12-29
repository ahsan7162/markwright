// The tables and their foreign keys as a picture: tables that others point to are at the left.
import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { ICONS } from "../../editor/icons";
import { Tool } from "../../editor/Tool";
import { Bar } from "../kit/bar";
import { iconOfColumn } from "../kit/column-icon";
import type { TableInfo } from "./contract";

const WIDE = 210;
const LINE = 20;
const HEAD = 28;
/** Columns that are listed in a box, those of keys first. */
const LISTED = 12;
/** More tables than this are no picture any more. */
const MOST = 250;

interface Box {
  name: string;
  x: number;
  y: number;
  height: number;
  columns: { name: string; type: string; key: boolean; link: boolean }[];
  more: number;
}
interface Line {
  from: string;
  to: string;
  path: string;
}

export function layoutOf(tables: Readonly<Record<string, TableInfo>>): { boxes: Box[]; lines: Line[]; width: number; height: number } {
  const names = Object.keys(tables).slice(0, MOST);
  const byLower = new Map(names.map((name) => [name.toLowerCase(), name]));
  const targets = new Map(names.map((name) => [name, [...new Set(tables[name]!.links.flatMap(({ table }) => byLower.get(table.toLowerCase()) ?? []))].filter((one) => one !== name)]));
  // How many tables have to be there before this one. Those that point at each other are cut where they are met again.
  const depths = new Map<string, number>();
  const depthOf = (name: string, above: ReadonlySet<string>): number => {
    const known = depths.get(name);
    if (known !== undefined) return known;
    const on = new Set(above).add(name);
    const depth = Math.max(-1, ...targets.get(name)!.filter((one) => !on.has(one)).map((one) => depthOf(one, on))) + 1;
    depths.set(name, depth);
    return depth;
  };
  names.forEach((name) => depthOf(name, new Set()));
  const linked = new Set([...targets].flatMap(([name, all]) => (all.length ? [name, ...all] : [])));
  const boxes = new Map<string, Box>();
  const columns: string[][] = [];
  for (const name of names) if (linked.has(name)) (columns[depths.get(name)!] ??= []).push(name);
  let [x, height] = [0, 0];
  const place = (name: string, left: number, top: number): number => {
    const all = tables[name]!.columns.map((column) => ({ name: column.name, type: column.type.toLowerCase(), key: column.key > 0, link: column.link !== undefined })).sort((a, b) => Number(b.key) * 2 + Number(b.link) - Number(a.key) * 2 - Number(a.link));
    const shown = all.slice(0, LISTED);
    const box: Box = { name, x: left, y: top, columns: shown, more: all.length - shown.length, height: HEAD + shown.length * LINE + (all.length > shown.length ? LINE : 0) + 6 };
    boxes.set(name, box);
    return top + box.height + 26;
  };
  for (const column of columns) {
    if (!column) continue;
    // Beside the tables they point to.
    const middle = (name: string) => {
      const to = targets.get(name)!.flatMap((one) => boxes.get(one) ?? []);
      return to.length ? to.reduce((sum, box) => sum + box.y + box.height / 2, 0) / to.length : Infinity;
    };
    let y = 0;
    for (const name of column.map((one) => [one, middle(one)] as const).sort((a, b) => a[1] - b[1]).map(([one]) => one)) y = place(name, x, y);
    height = Math.max(height, y);
    x += WIDE + 90;
  }
  // The others stand below, in rows.
  const alone = names.filter((name) => !linked.has(name));
  const across = Math.max(3, Math.round(Math.sqrt(alone.length)), Math.round(x / (WIDE + 30)));
  let top = height ? height + 30 : 0;
  for (let i = 0; i < alone.length; i += across) {
    top = Math.max(...alone.slice(i, i + across).map((name, j) => place(name, j * (WIDE + 30), top)));
  }
  const lines = names.flatMap((name) =>
    tables[name]!.links.flatMap((link): Line[] => {
      const [from, to] = [boxes.get(name)!, boxes.get(byLower.get(link.table.toLowerCase()) ?? "")];
      if (!to) return [];
      const at = (box: Box, column: string | undefined) => {
        const row = box.columns.findIndex((one) => one.name.toLowerCase() === column?.toLowerCase());
        return box.y + (row < 0 ? HEAD / 2 : HEAD + row * LINE + LINE / 2);
      };
      const [y1, y2] = [at(from, link.columns[0]), at(to, link.to[0])];
      // Out at the left, or around at the right where both are in one column.
      const right = from.x > to.x;
      const [x1, x2] = right ? [from.x, to.x + WIDE] : [from.x + WIDE, from.x < to.x ? to.x : to.x + WIDE];
      const bend = right ? -45 : 45;
      return [{ from: name, to: to.name, path: `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 + (right || from.x === to.x ? 45 : -45)} ${y2} ${x2} ${y2}` }];
    }),
  );
  const all = [...boxes.values()];
  return { boxes: all, lines, width: Math.max(0, ...all.map((box) => box.x + WIDE)), height: Math.max(0, ...all.map((box) => box.y + box.height)) };
}

export function Diagram({ tables, chosen, onTable }: { tables: Readonly<Record<string, TableInfo>>; chosen: string | null; onTable(name: string): void }) {
  const { boxes, lines, width, height } = useMemo(() => layoutOf(tables), [tables]);
  const frame = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ x: number; y: number; scale: number; /** A tool did it, not the pointer. */ glides?: boolean }>({ x: 20, y: 20, scale: 1 });
  const [near, setNear] = useState<string | null>(null);
  /** The one under the pointer, and those it has a line to. */
  const together = new Set(lines.flatMap(({ from, to }) => (from === near || to === near ? [from, to] : [])).concat(near ?? []));
  const moved = useRef(false);
  const fit = (glides = false) => {
    const { clientWidth: w, clientHeight: h } = frame.current!;
    const scale = Math.max(0.12, Math.min(1, (w - 40) / Math.max(1, width), (h - 40) / Math.max(1, height)));
    setAt({ scale, x: Math.max(20, (w - width * scale) / 2), y: 20, glides });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => fit(), [boxes]);
  const zoom = (by: number, at?: { x: number; y: number }) =>
    setAt((old) => {
      const { x, y } = at ?? { x: frame.current!.clientWidth / 2, y: frame.current!.clientHeight / 2 };
      const scale = Math.min(2.5, Math.max(0.1, old.scale * by));
      return { scale, x: x - ((x - old.x) * scale) / old.scale, y: y - ((y - old.y) * scale) / old.scale, glides: !at };
    });
  // React's own wheel events can't stop the page from zooming.
  useLayoutEffect(() => {
    const element = frame.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = element.getBoundingClientRect();
      if (event.ctrlKey || event.metaKey) zoom(Math.exp(-event.deltaY / 200), { x: event.clientX - box.left, y: event.clientY - box.top });
      else setAt((old) => ({ ...old, x: old.x - event.deltaX, y: old.y - event.deltaY, glides: false }));
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const [x, y] = [event.clientX, event.clientY];
    const start = at;
    const element = event.currentTarget;
    moved.current = false;
    const move = (next: globalThis.PointerEvent) => {
      if (!moved.current && Math.hypot(next.clientX - x, next.clientY - y) < 4) return;
      if (!moved.current) element.setPointerCapture(event.pointerId);
      moved.current = true;
      setAt({ ...start, glides: false, x: start.x + next.clientX - x, y: start.y + next.clientY - y });
    };
    const end = () => {
      element.removeEventListener("pointermove", move);
      for (const type of ["pointerup", "pointercancel"]) element.removeEventListener(type, end);
    };
    element.addEventListener("pointermove", move);
    for (const type of ["pointerup", "pointercancel"]) element.addEventListener(type, end);
  };
  const left = Object.keys(tables).length - boxes.length;
  return (
    <div className="bbmd-pane">
      <Bar label="Diagram">
        <Tool icon="minus" title="Smaller" run={() => zoom(1 / 1.25)} />
        <Tool icon="plus" title="Larger" run={() => zoom(1.25)} />
        <Tool icon="full" title="Show all" run={() => fit(true)} />
        <span className="bbmd-db-count">{Math.round(at.scale * 100)}%{left > 0 ? `, ${left} more tables aren't shown` : ""}</span>
      </Bar>
      <div ref={frame} className="bbmd-pane-body bbmd-db-diagram" tabIndex={0} role="group" aria-label="Diagram of the tables. Arrows move it, plus and minus zoom" onPointerDown={drag} onKeyDown={(event) => {
        const step = ({ ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] } as Record<string, [number, number]>)[event.key];
        if (step) setAt((old) => ({ ...old, x: old.x + step[0], y: old.y + step[1] }));
        else if (event.key === "+" || event.key === "=") zoom(1.25);
        else if (event.key === "-") zoom(1 / 1.25);
        else return;
        event.preventDefault();
      }}>
        <svg width="100%" height="100%" aria-hidden={boxes.length === 0}>
          <g className="bbmd-db-plane" data-glides={at.glides} style={{ transform: `translate(${at.x}px, ${at.y}px) scale(${at.scale})` }}>
            {lines.map(({ from, to, path }, i) => <path key={i} d={path} className="bbmd-db-line" pathLength={1} data-near={near === from || near === to || undefined} />)}
            {boxes.map((box) => (
              <g key={box.name} role="button" tabIndex={0} aria-label={`Table ${box.name}`} transform={`translate(${box.x} ${box.y})`} className="bbmd-db-box" data-chosen={box.name === chosen || undefined} data-far={(near !== null && !together.has(box.name)) || undefined} onPointerEnter={() => setNear(box.name)} onPointerLeave={() => setNear(null)} onFocus={() => setNear(box.name)} onBlur={() => setNear(null)} onClick={() => moved.current || onTable(box.name)} onKeyDown={(event) => event.key === "Enter" && onTable(box.name)}>
                <rect width={WIDE} height={box.height} rx={8} />
                <text x={10} y={19} className="bbmd-db-box-name">{cut(box.name, 27)}</text>
                <line x1={0} x2={WIDE} y1={HEAD} y2={HEAD} />
                {box.columns.map((column, i) => (
                  <g key={column.name}>
                    {((icon) => icon && <path d={ICONS[icon]} transform={`translate(9 ${HEAD + i * LINE + 4}) scale(0.75)`} />)(iconOfColumn(column))}
                    <text x={27} y={HEAD + i * LINE + 14} data-key={column.key || undefined} data-link={column.link || undefined}>{cut(column.name, 18)}</text>
                    <text x={WIDE - 10} y={HEAD + i * LINE + 14} textAnchor="end" className="bbmd-db-box-type">{cut(column.type, 11)}</text>
                  </g>
                ))}
                {box.more ? <text x={10} y={HEAD + box.columns.length * LINE + 14} className="bbmd-db-box-type">and {box.more} more</text> : null}
              </g>
            ))}
          </g>
        </svg>
      </div>
    </div>
  );
}
const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);
