// Only the lines of a text that have what Find looks for, with their numbers. To look at: a click goes to the line in
// the text. Long texts are looked through here without scrolling past all that is between.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Syntax } from "../../opener/source-lines";
import { useRows } from "./rows";

const LINE = 24;
/** Lines around each one, when they are asked for. */
const AROUND = 3;

export interface Matches {
  /** Where each match starts and ends. */
  from: number[];
  to: number[];
}
interface Row {
  line: number;
  start: number;
  end: number;
  /** The first match in it. -1: it is only near one. */
  match: number;
}

/** The lines with a match. `around`: with some before and after each. */
export function linesWith(text: string, found: Matches, around: boolean): Row[] {
  const hits: Row[] = [];
  let [line, start] = [0, 0];
  for (let i = 0; i < found.from.length; i += 1) {
    const at = found.from[i]!;
    const last = hits[hits.length - 1];
    if (last && at <= last.end) continue;
    for (let next = text.indexOf("\n", start); next >= 0 && next < at; next = text.indexOf("\n", start)) [line, start] = [line + 1, next + 1];
    const end = text.indexOf("\n", at);
    hits.push({ line, start, end: end < 0 ? text.length : end, match: i });
  }
  if (!around) return hits;
  const rows: Row[] = [];
  hits.forEach((hit, i) => {
    const before: Row[] = [];
    for (let at = hit.start, n = hit.line; before.length < AROUND && at > 0 && n - 1 > (rows[rows.length - 1]?.line ?? -1); n -= 1) {
      const from = text.lastIndexOf("\n", at - 2) + 1;
      before.unshift({ line: n - 1, start: at === 1 ? 0 : from, end: at - 1, match: -1 });
      at = at === 1 ? 0 : from;
    }
    rows.push(...before, hit);
    const stop = hits[i + 1]?.line ?? Infinity;
    for (let at = hit.end + 1, n = 1; n <= AROUND && at <= text.length && hit.end < text.length && hit.line + n < stop; n += 1) {
      const end = text.indexOf("\n", at);
      rows.push({ line: hit.line + n, start: at, end: end < 0 ? text.length : end, match: -1 });
      if (end < 0) break;
      at = end + 1;
    }
  });
  return rows;
}

export function Matching({ text, found, syntax, onGo }: { text: string; found: Matches; syntax: Syntax; onGo(match: number, row: { start: number; end: number }): void }) {
  const [around, setAround] = useState(false);
  const rows = useMemo(() => linesWith(text, found, around), [text, found, around]);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const seen = useRows(box, rows.length, LINE);
  useEffect(() => setAt(0), [rows]);
  const go = (row: Row | undefined) => row && onGo(row.match, row);
  const digits = String((rows[rows.length - 1]?.line ?? 0) + 1).length;
  return (
    <div className="bbmd-matching">
      <p>
        <span role="status">{rows.length ? `${rows.filter(({ match }) => match >= 0).length.toLocaleString()} lines` : "No lines have this."}</span>
        <button type="button" className="bbmd-tool" aria-pressed={around} onClick={() => setAround(!around)}>With {AROUND} lines around</button>
      </p>
      <div ref={box} role="listbox" aria-label="Lines that were found" tabIndex={0} aria-activedescendant={rows[at] ? `bbmd-line-${rows[at].line}` : undefined} className="bbmd-matching-lines" onScroll={seen.onScroll} onKeyDown={(event) => {
        const by = { ArrowDown: 1, ArrowUp: -1, PageDown: seen.page, PageUp: -seen.page }[event.key];
        if (event.key === "Enter") go(rows[at]);
        else if (by) {
          const next = Math.max(0, Math.min(rows.length - 1, at + by));
          setAt(next);
          seen.reveal(next);
        } else return;
        event.preventDefault();
      }}>
        <div style={{ height: seen.height, position: "relative" }}>
          {rows.slice(seen.first, seen.last).map((row, i) => (
            <div key={row.line} id={`bbmd-line-${row.line}`} role="option" aria-selected={seen.first + i === at} data-near={row.match < 0 || undefined} style={{ top: seen.top(seen.first + i), paddingLeft: `${digits + 3}ch` }} onClick={() => go(row)}>
              <small style={{ width: `${digits + 1}ch` }}>{row.line + 1}</small>
              {/* A line can be a whole file. */}
              {syntax.partsOf(text.slice(row.start, Math.min(row.end, row.start + 2000)), "", "").map(([part, kind], n) => <span key={n} className={kind ? `bbmd-source-${kind}` : undefined}>{part}</span>)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
