// SQL to ask the database something: what it gives is shown below in the same table as the rows of a table.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "../../editor/icons";
import { Tool } from "../../editor/Tool";
import type { Writer } from "../../opener/document-session";
import { SourceEditor } from "../../opener/SourceEditor";
import { Bar, Divider } from "../kit/bar";
import { isSet, type Filter } from "../kit/filter";
import { Filters } from "../kit/Filters";
import { oneCell, type Range } from "../kit/Grid";
import { Drop, Menu, Popup, type At, type Entry } from "../kit/popup";
import { typeInto } from "../kit/SourcePane";
import { Cells } from "./Cells";
import { plural, textOf } from "./values";
import type { Answer, Cell, Result as ResultOf, TableInfo } from "./contract";
import type { AskFor } from "./rows";
import { completionsAt, placeOfError, sql, startersFor, statementsOf, type Completion } from "./sql";

const KEPT = 30;
const LONGEST_KEPT = 4000;
const LINE = 24;

/** Earlier queries for this file. */
function earlier(key: string): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(list) ? list.filter((one) => typeof one === "string").slice(0, KEPT) : [];
  } catch {
    return [];
  }
}
function keepQuery(key: string, text: string): string[] {
  const list = [text, ...earlier(key).filter((one) => one !== text)].slice(0, KEPT);
  try {
    if (text.length <= LONGEST_KEPT) localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // Without it, they are only there until bb is closed.
  }
  return list;
}

export class AskError extends Error {
  /** Of a few statements: the one that failed. */
  at?: number;
}

export interface QueryProps {
  ask: AskFor;
  /** Stops what is running. */
  stop(): void;
  storage: string;
  /** It is here so that it stays when the user looks at another tab. */
  text: { current: string };
  /** To have it there the next time. */
  onText(text: string): void;
  tables: Readonly<Record<string, TableInfo>>;
  detail: boolean;
  onDetail(open: boolean): void;
  exporting: boolean;
  onExport(format: "CSV" | "JSON", of: ResultOf): void;
  onChat(place: string, text: string, ask: boolean): void;
  onNotice(text: string | null): void;
}

type Refine = NonNullable<ResultOf["refine"]>;
const AS_IT_IS: Refine = { filters: [], sort: null };
/** Its rows can be filtered and sorted: it can stand in another statement. */
const isSelect = (sql: string) => /^(?:\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)*(?:SELECT|WITH|VALUES)\b/i.test(sql);

/** `note`: which of the statements it was. */
type Result = { kind: "rows"; ran: Answer<"run">; last: string; note: string } | { kind: "plan"; steps: Answer<"plan">["steps"]; sql: string } | { kind: "error"; message: string; from: number; to: number };

export function Query({ ask, stop, storage, text, onText: onKeep, tables, detail, onDetail, exporting, onExport, onChat, onNotice }: QueryProps) {
  const area = useRef<HTMLTextAreaElement | null>(null);
  const writer = useRef<Writer | null>(null);
  const [first] = useState(text.current);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [range, setRange] = useState<Range | null>(null);
  const [history, setHistory] = useState(() => earlier(storage));
  const [height, setHeight] = useState(190);
  const [offers, setOffers] = useState<{ from: number; items: Completion[]; chosen: number; at: { x: number; y: number } } | null>(null);
  const running = useRef(0);
  useEffect(() => area.current?.focus({ preventScroll: true }), []);
  useEffect(() => () => {
    // Nobody waits for it any more.
    if (running.current > 0) stop();
    running.current = -1;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [refine, setRefine] = useState(AS_IT_IS);
  const [focus, setFocus] = useState(0);
  const [head, setHead] = useState<{ column: number; at: At } | null>(null);
  /** The filters that have a value. Those are what the database is asked. */
  const refined = JSON.stringify({ ...refine, filters: refine.filters.filter(isSet) });
  const shownRefined = useRef(JSON.stringify(AS_IT_IS));
  useEffect(() => {
    if (result?.kind !== "rows" || refined === shownRefined.current) return;
    let gone = false;
    shownRefined.current = refined;
    setBusy(true);
    running.current = 1;
    ask("run", { statements: [result.last], refine: JSON.parse(refined) as Refine }).then((ran) => {
      if (gone) return;
      setResult({ ...result, ran });
      setRange(ran.rows.length ? oneCell(0, 0) : null);
      onNotice(null);
    }, (cause) => gone || onNotice(`Couldn't filter or sort this result: ${(cause as Error).message}`)).finally(() => {
      if (running.current > 0) running.current = 0;
      if (!gone) setBusy(false);
    });
    return () => void (gone = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refined]);

  /** `run`: what is selected, or the statement with the caret. */
  const run = async (how: "run" | "all" | "plan") => {
    if (busy) return;
    const { value, selectionStart, selectionEnd } = area.current!;
    const chosen = how !== "all" && value.slice(selectionStart, selectionEnd).trim() ? [selectionStart, selectionEnd] as const : null;
    const all = statementsOf(chosen ? value.slice(...chosen) : value).map((one) => ({ ...one, at: one.at + (chosen?.[0] ?? 0) }));
    if (!all.length) return;
    const own = all.filter(({ at }) => at <= selectionStart).at(-1) ?? all[0]!;
    const statements = how === "run" && !chosen ? [own] : all;
    setOffers(null);
    setBusy(true);
    onNotice(null);
    running.current = 1;
    try {
      if (how === "plan") {
        setResult({ kind: "plan", sql: own.text, steps: (await ask("plan", { sql: own.text })).steps });
      } else {
        const ran = await ask("run", { statements: statements.map((one) => one.text) });
        shownRefined.current = JSON.stringify(AS_IT_IS);
        setRefine(AS_IT_IS);
        setResult({ kind: "rows", ran, last: statements[statements.length - 1]!.text, note: statements.length === 1 && all.length > 1 ? `Statement ${all.indexOf(own) + 1} of ${all.length}` : "" });
        setRange(ran.rows.length ? { row: 0, column: 0, toRow: 0, toColumn: 0 } : null);
      }
      setHistory(keepQuery(storage, (statements.length === 1 ? statements[0]!.text : chosen ? value.slice(...chosen) : value).trim()));
    } catch (cause) {
      const { message, at = 0 } = cause as AskError;
      const failed = statements[at] ?? statements[0]!;
      const place = placeOfError(failed.text, message);
      const from = failed.at + (place?.[0] ?? 0);
      setResult({ kind: "error", message, from, to: place ? failed.at + place[1] : from });
    } finally {
      if (running.current > 0) running.current = 0;
      setBusy(false);
    }
  };

  // Completing names

  const offer = (asked: boolean) => {
    const field = area.current!;
    if (field.selectionStart !== field.selectionEnd) return setOffers(null);
    const at = field.selectionStart;
    const found = completionsAt(field.value, at, tables, asked);
    if (!found?.items.length) return setOffers(null);
    const style = getComputedStyle(field);
    const pen = document.createElement("canvas").getContext?.("2d");
    if (pen) pen.font = style.font;
    const box = field.getBoundingClientRect();
    const line = field.value.lastIndexOf("\n", found.from - 1) + 1;
    const x = box.left + (parseFloat(style.paddingLeft) || 0) + (pen ? pen.measureText(field.value.slice(line, found.from)).width : 0) - 32;
    const y = box.top + (parseFloat(style.paddingTop) || 0) + field.value.slice(0, at).split("\n").length * LINE + 2;
    setOffers({ ...found, chosen: 0, at: { x, y } });
  };
  const take = (item: Completion) => {
    const field = area.current!;
    const { from } = offers!;
    typeInto(field, from, field.selectionStart, item.insert);
    setOffers(null);
  };
  const typed = useRef(false);
  const keepText = useRef(onKeep);
  keepText.current = onKeep;
  const onText = useCallback((now: string) => {
    text.current = now;
    keepText.current(now);
    if (typed.current) latest.current.offer(false);
    typed.current = false;
  }, [text]);
  const latest = useRef({ offer });
  latest.current = { offer };

  const onKeyDown = (event: KeyboardEvent) => {
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key === "Enter") void run(event.shiftKey ? "all" : "run");
    else if (event.key === " " && event.ctrlKey) offer(true);
    else if (event.key === "Escape" && busy) stop();
    else if (offers && event.key === "Escape") setOffers(null);
    else if (offers && (event.key === "ArrowDown" || event.key === "ArrowUp")) setOffers({ ...offers, chosen: (offers.chosen + (event.key === "ArrowDown" ? 1 : -1) + offers.items.length) % offers.items.length });
    else if (offers && !mod && (event.key === "Enter" || event.key === "Tab")) take(offers.items[offers.chosen]!);
    else if (event.key === "Tab" && !mod && !event.shiftKey) typeInto(area.current!, area.current!.selectionStart, area.current!.selectionEnd, "  ");
    else {
      if (/^Arrow|^Home|^End|^Page/.test(event.key)) setOffers(null);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const goTo = (from: number, to: number) => {
    const field = area.current!;
    field.focus();
    field.setSelectionRange(from, to);
    const scroller = field.closest<HTMLElement>(".bbmd-source-scroll")!;
    scroller.scrollTop = Math.max(0, field.value.slice(0, from).split("\n").length * LINE - scroller.clientHeight / 2);
  };
  const put = (query: string) => {
    const field = area.current!;
    typeInto(field, 0, field.value.length, query);
    typed.current = false;
    setOffers(null);
  };

  const ran = result?.kind === "rows" ? result.ran : null;
  const rows = useMemo(() => new Map(ran?.rows.map((cells, i) => [i, cells])), [ran]);
  const columns = useMemo(() => (ran?.columns ?? []).map((name) => ({ name, type: "" })), [ran]);
  const steps = ran?.steps ?? [];
  const last = steps.at(-1);

  const source: ResultOf | null = result?.kind === "rows" ? { sql: result.last, refine: JSON.parse(refined) as Refine } : null;
  const can = source !== null && isSelect(source.sql);
  const addFilter = (filter: Filter) => {
    setRefine({ ...refine, filters: [...refine.filters, filter] });
    setFocus(focus + 1);
  };
  const sortBy = (column: number, down: boolean | null) => setRefine({ ...refine, sort: down === null ? null : { column, down } });
  const headMenu = (column: number): Entry[] => {
    const name = ran!.columns[column]!;
    return [
      { label: "Sort A to Z", icon: "sort-down", on: refine.sort?.column === column && !refine.sort.down, run: () => sortBy(column, false) },
      { label: "Sort Z to A", icon: "sort-up", on: refine.sort?.column === column && refine.sort.down, run: () => sortBy(column, true) },
      refine.sort && { label: "Don't sort", run: () => sortBy(column, null) },
      "-",
      { label: "Filter…", icon: "filter", run: () => addFilter({ column: name, test: "contains", value: "" }) },
    ];
  };
  const cellItems = (cell: Cell, column: number): Entry[] => {
    if (cell !== null && typeof cell === "object" && !("n" in cell)) return [];
    const name = ran!.columns[column]!;
    return [
      { label: "Only rows with this value", icon: "filter", run: () => addFilter({ column: name, test: cell === null ? "is null" : "is", value: textOf(cell) }) },
      { label: "Only rows without it", run: () => addFilter({ column: name, test: cell === null ? "isn't null" : "isn't", value: textOf(cell) }) },
    ];
  };
  /** With what went wrong, which is often what the question is about. */
  const chat = (asks: boolean) => {
    const { value, selectionStart: from, selectionEnd: to } = area.current!;
    const words = value.slice(from, to).trim() || value.trim();
    if (words) onChat("SQL", `${words}${result?.kind === "error" ? `\n\nIt fails: ${result.message}` : ""}`, asks);
  };
  const status = (
    <>
      {busy ? <span>Running…</span> : last ? <span>{last.more ? `The first ${plural(last.count, "row")}` : plural(last.count, "row")} in {last.ms < 10 ? last.ms.toFixed(1) : Math.round(last.ms)} ms</span> : null}
      {!busy && steps.length > 1 ? <span title="Rows of each statement before the last">before: {steps.slice(0, -1).map(({ count, more }) => `${more ? "over " : ""}${count.toLocaleString("en")}`).join(", ")}</span> : null}
      {!busy && result?.kind === "rows" && result.note ? <span>{result.note}</span> : null}
    </>
  );

  return (
    <div className="bbmd-pane">
      <Bar label="SQL" end={<Tool icon="side-panel" title="Show the value beside the table (Enter)" active={detail} run={() => onDetail(!detail)} />}>
        {busy ? <button type="button" className="bbmd-tool bbmd-lined" onClick={stop}>Stop</button> : <button type="button" className="bbmd-tool bbmd-main" data-tip="Run what is selected, or the statement with the caret (⌘Enter)" onMouseDown={(event) => event.preventDefault()} onClick={() => void run("run")}>Run</button>}
        <button type="button" className="bbmd-tool" data-tip="Run all statements, and show the rows of the last one (⌘⇧Enter)" disabled={busy} onMouseDown={(event) => event.preventDefault()} onClick={() => void run("all")}>Run all</button>
        <button type="button" className="bbmd-tool" data-tip="Show how SQLite would do it, without running it" disabled={busy} onMouseDown={(event) => event.preventDefault()} onClick={() => void run("plan")}>Plan</button>
        <Divider />
        <Drop icon="history" title="Earlier queries" text={<span className="bbmd-wide">Earlier</span>} disabled={!history.length} items={history.map((query) => ({ label: query.replace(/\s+/g, " ").slice(0, 80), run: () => put(query) }))} />
        <Drop icon="export" title="Export the result" disabled={exporting || !ran?.columns.length} items={[{ label: "Result as CSV…", run: () => onExport("CSV", source!) }, { label: "Result as JSON…", run: () => onExport("JSON", source!) }]} />
        <Divider />
        <Tool icon="chat" title="Quote the SQL in the chat" run={() => chat(false)} />
        <Tool icon="ask" title="Ask the agent about this SQL" run={() => chat(true)} />
      </Bar>
      <div className="bbmd-db-editor" style={{ height }} onKeyDownCapture={onKeyDown} onInputCapture={() => (typed.current = true)} onBlur={() => setOffers(null)}>
        <SourceEditor text={first} writer={writer} onDirty={() => {}} beside={false} plain={{ label: "SQL", syntax: sql, wrap: false, area, onText }} />
      </div>
      <Pull height={height} onHeight={setHeight} />
      <div className="bbmd-db-result" aria-busy={busy}>
        {result?.kind === "error" ? (
          <p role="alert" className="bbmd-db-problem">{result.message} {result.to > result.from ? <button type="button" className="bbmd-tool" onClick={() => goTo(result.from, result.to)}>Go to it</button> : null}</p>
        ) : result?.kind === "plan" ? (
          <PlanTree steps={result.steps} />
        ) : ran ? (
          ran.columns.length ? (
            <>
            {can ? <Filters filters={refine.filters} columns={[...new Set(ran.columns)]} focus={focus} onChange={(filters) => setRefine({ ...refine, filters })} /> : null}
            <Cells label="Result" table="result" columns={columns} count={ran.rows.length} rows={rows} version={ran} range={range} onRange={setRange} full={async (from, count) => ran.rows.slice(from, from + count)} whole={(row, column) => ask("value", { of: source!, row, column })} detail={detail} onDetail={onDetail} onChat={onChat} onNotice={onNotice} empty={refine.filters.length ? "No row passes the filters." : "No rows."} status={status} {...(can ? { sort: refine.sort, onSort: (column: number) => sortBy(column, refine.sort?.column !== column ? false : refine.sort.down ? null : true), onHead: (column: number, at: At) => setHead({ column, at }), items: cellItems } : {})} />
            </>
          ) : <p className="bbmd-grid-empty">That gave no rows.</p>
        ) : (
          <div className="bbmd-db-begin">
            <p><strong>Write a query and press ⌘Enter</strong>Nothing in the database can be changed here.</p>
            {startersFor(tables).map(({ label, icon, sql: query }) => (
              <button key={label} type="button" title={query} disabled={busy} onClick={() => { put(query); void run("run"); }}>
                <span className="bbmd-tile"><Icon name={icon} /></span>
                <span><strong>{label}</strong><code>{query.replace(/\s+/g, " ")}</code></span>
                <Icon name="play" />
              </button>
            ))}
          </div>
        )}
      </div>
      {ran?.columns.length && result?.kind === "rows" ? null : <footer className="bbmd-status-bar" role="status">{status}</footer>}
      {head && ran ? <Menu at={head.at} items={headMenu(head.column)} label={ran.columns[head.column]!} onClose={() => setHead(null)} /> : null}
      {offers ? (
        <Popup key={`${offers.at.x} ${offers.at.y}`} at={offers.at} quiet onClose={() => setOffers(null)} role="listbox" label="Names" className="bbmd-db-offers">
          {offers.items.map((item, i) => (
            <div key={i} role="option" aria-selected={i === offers.chosen} ref={(element) => { if (i === offers.chosen) element?.scrollIntoView?.({ block: "nearest" }); }} onPointerDown={(event) => { event.preventDefault(); take(item); }}>
              <span>{item.label}</span>
              <small>{item.note}</small>
            </div>
          ))}
        </Popup>
      ) : null}
    </div>
  );
}

/** The line between the text and the result, to pull. */
function Pull({ height, onHeight }: { height: number; onHeight(height: number): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const live = useRef({ height, onHeight });
  live.current = { height, onHeight };
  useLayoutEffect(() => {
    const element = ref.current!;
    const set = (next: number) => live.current.onHeight(Math.max(80, Math.min(next, (element.parentElement!.clientHeight || 600) - 140)));
    const down = (event: PointerEvent) => {
      const start = live.current.height - event.clientY;
      element.setPointerCapture(event.pointerId);
      const move = (moved: PointerEvent) => set(start + moved.clientY);
      element.addEventListener("pointermove", move);
      const end = () => element.removeEventListener("pointermove", move);
      element.addEventListener("pointerup", end, { once: true });
      element.addEventListener("pointercancel", end, { once: true });
    };
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      set(live.current.height + (event.key === "ArrowUp" ? -24 : 24));
    };
    element.addEventListener("pointerdown", down);
    element.addEventListener("keydown", key);
    return () => {
      element.removeEventListener("pointerdown", down);
      element.removeEventListener("keydown", key);
    };
  }, []);
  return <div ref={ref} role="separator" aria-orientation="horizontal" aria-label="Height of the SQL" aria-valuenow={height} tabIndex={0} className="bbmd-db-pull" />;
}

function PlanTree({ steps }: { steps: Answer<"plan">["steps"] }) {
  const inside = (parent: number, depth: number): React.ReactNode[] =>
    depth > 40 ? [] : steps.filter((step) => step.parent === parent).map(({ id, text }) => (
      <li key={id}>
        <span data-slow={/^SCAN (?!.*(?:INDEX|CONSTANT ROW|SUBQUERY))/.test(text) || /TEMP B-TREE/.test(text) || undefined}>{text}</span>
        {steps.some((step) => step.parent === id) ? <ul>{inside(id, depth + 1)}</ul> : null}
      </li>
    ));
  return (
    <div className="bbmd-db-plan" tabIndex={0} role="region" aria-label="Plan">
      {steps.length ? <ul>{inside(0, 0)}</ul> : <p>There is nothing to plan for this statement.</p>}
      {steps.some(({ text }) => /^SCAN /.test(text)) ? <p className="text-muted-foreground">SCAN reads the whole table. SEARCH finds rows with an index.</p> : null}
    </div>
  );
}
