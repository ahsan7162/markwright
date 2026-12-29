// A text with its tools: find and replace, wrapping, going to a line, and what can be done with the lines selected.
// The text editor is this, and so is the source of a JSON file or of a CSV file.
import { isNumber, type Place } from "../../opener/place";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MutableRefObject, type ReactNode } from "react";
import { insteadOf, ruleOf, type Query } from "../../editor/query";
import { isKept, keep } from "../../editor/focus-mode";
import { Tool } from "../../editor/Tool";
import { toast } from "sonner";
import type { Writer } from "../../opener/document-session";
import { canPreview, SourceEditor } from "../../opener/SourceEditor";
import type { Syntax } from "../../opener/source-lines";
import { Bar, Divider, FindReplace } from "./bar";
import { Matching, type Matches } from "./Matching";
import { merging } from "./merge";
import { Drop, Popup, type Entry } from "./popup";

const WRAP_KEY = "markwright:no-wrap";
const LINE = 24;
/** Looking through a longer text waits for a pause in the typing. */
const LONG = 1_000_000;
/** A pattern can take forever. Between two matches there is time to stop it. */
const LONGEST_MS = 3000;
const NOTHING: Matches = { from: [], to: [] };

/** The browser's own way to type, so that ⌘Z takes it back like typing. */
export function typeInto(area: HTMLTextAreaElement, from: number, to: number, text: string) {
  area.focus({ preventScroll: true });
  area.setSelectionRange(from, to);
  if (document.execCommand?.(text ? "insertText" : "delete", false, text)) return;
  area.setRangeText(text, from, to, "end");
  // React only hears of a new value that it didn't set.
  const value = area.value;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, value);
  area.dispatchEvent(new Event("input", { bubbles: true }));
}

export function matchesOf(text: string, query: Query): Matches {
  const rule = ruleOf(query);
  if (!rule) return NOTHING;
  const found: Matches = { from: [], to: [] };
  const end = performance.now() + LONGEST_MS;
  for (let match = rule.exec(text); match; match = rule.exec(text)) {
    if (match[0]) {
      found.from.push(match.index);
      found.to.push(match.index + match[0].length);
    } else rule.lastIndex += 1;
    if (found.from.length % 1000 === 0 && performance.now() > end) break;
  }
  return found;
}

/** The browser's own marks, which need no elements. Not every one has them. */
const marksOf = () => (typeof Highlight === "undefined" ? undefined : (CSS.highlights as unknown as Map<string, Highlight>));

const lineOf = (text: string, at: number) => {
  let line = 0;
  for (let i = text.indexOf("\n"); i >= 0 && i < at; i = text.indexOf("\n", i + 1)) line += 1;
  return line;
};

/** Changes the lines the selection is in. */
export function changeLines(area: HTMLTextAreaElement, change: (lines: string[]) => string[]) {
  const { value, selectionStart, selectionEnd } = area;
  const from = value.lastIndexOf("\n", selectionStart - 1) + 1;
  const end = value.indexOf("\n", Math.max(selectionStart, selectionEnd - (selectionEnd > selectionStart ? 1 : 0)));
  const to = end < 0 ? value.length : end;
  const old = value.slice(from, to);
  const now = change(old.split("\n")).join("\n");
  if (now === old) return;
  typeInto(area, from, to, now);
  area.setSelectionRange(from, from + now.length);
}

export interface SourcePaneProps {
  text: string;
  label: string;
  syntax: Syntax;
  /** Shows how the Markdown looks, beside the text. */
  beside?: boolean;
  /** The pane puts itself here. */
  writer: MutableRefObject<Writer | null>;
  onDirty(): void;
  onText?(text: string): void;
  /** Without it, there is no chat to quote in. */
  onChat?(place: string, text: string, ask: boolean): boolean;
  /** Tools of this kind of file, at the start of the bar. */
  tools?: ReactNode;
  /** Beside the scroll bar. */
  map?: ReactNode;
  /** At the bottom, beside the number of lines. */
  status?: ReactNode;
  /** More for the menu of the lines. */
  items?: (area: HTMLTextAreaElement) => Entry[];
  area?: MutableRefObject<HTMLTextAreaElement | null>;
  /** The pane puts here what selects a part of the text and scrolls to it. */
  goTo?: MutableRefObject<((from: number, to: number) => void) | null>;
  /** Undo and redo of the editor this is a part of, in place of the browser's. */
  history?: { undo(): void; redo(): void };
  /** Moves to the end when text comes in from outside, as for a log. */
  follow?: boolean;
  place: Place;
}

export function SourcePane(props: SourcePaneProps) {
  const own = useRef<HTMLTextAreaElement | null>(null);
  const area = props.area ?? own;
  const [wrap, setWrap] = useState(() => !isKept(WRAP_KEY));
  /** A long text never wraps: see SourceEditor. */
  const [short] = useState(() => canPreview(props.text));
  const [finding, setFinding] = useState({ open: false, focus: 0 });
  /** Only the lines with a match are shown. */
  const [only, setOnly] = useState(false);
  const [query, setQuery] = useState<Query>({ text: "", matchCase: false });
  const [found, setFound] = useState<{ all: Matches; at: number }>({ all: NOTHING, at: 0 });
  const [goingTo, setGoingTo] = useState<Element | null>(null);
  const [count, setCount] = useState({ lines: 1, words: 0, length: 0 });
  const [place, setPlace] = useState({ line: 1, column: 1, selected: 0 });
  const text = useRef(props.text);
  const drawn = useRef<{ box: HTMLElement; first: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);

  /** Marks what was found in the lines that are drawn, without an element for each. */
  const paint = useCallback(() => {
    const marks = marksOf();
    if (!marks) return;
    marks.delete("bbmd-found");
    if (!finding.open || !query.text || !drawn.current) return;
    const ranges: Range[] = [];
    for (const line of Array.from(drawn.current.box.children)) {
      const { from, to } = matchesOf(line.textContent!, query);
      for (const [i, at] of from.entries()) {
        const range = new Range();
        let left = at;
        let end = to[i]!;
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        let started = false;
        for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
          if (!started && left < node.length) {
            range.setStart(node, left);
            started = true;
          }
          if (started && end <= node.length) {
            range.setEnd(node, end);
            ranges.push(range);
            break;
          }
          left -= node.length;
          end -= node.length;
        }
      }
      if (ranges.length > 2000) break;
    }
    marks.set("bbmd-found", new Highlight(...ranges));
  }, [finding.open, query]);
  useEffect(() => {
    paint();
    return () => void marksOf()?.delete("bbmd-found");
  }, [paint]);

  const selected = () => {
    const { value, selectionStart: at, selectionEnd } = area.current!;
    kept.keep({ caret: at });
    setPlace({ line: lineOf(value, at) + 1, column: at - value.lastIndexOf("\n", at - 1), selected: selectionEnd - at });
  };
  const reveal = (from: number, to: number, focus = true) => {
    const field = area.current!;
    if (focus) field.focus({ preventScroll: true });
    field.setSelectionRange(from, to);
    // React doesn't tell of a selection that a script made.
    selected();
    const scroller = field.closest<HTMLElement>(".bbmd-source-scroll")!;
    const line = lineOf(field.value, from);
    const row = scroller.dataset.wraps ? (drawn.current?.box.children[line] as HTMLElement | undefined)?.offsetTop : undefined;
    const top = row ?? 24 + line * LINE;
    if (top < scroller.scrollTop + LINE || top > scroller.scrollTop + scroller.clientHeight - 2 * LINE) scroller.scrollTop = Math.max(0, top - scroller.clientHeight / 2);
  };

  if (props.goTo) props.goTo.current = reveal;

  /** Goes to the first match from here on. */
  const show = (all: Matches, from: number) => {
    const at = Math.max(0, all.from.findIndex((start) => start >= from));
    setFound({ all, at });
    if (all.from.length) reveal(all.from[at]!, all.to[at]!, false);
  };
  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(waiting.current), []);
  const find = (next: Query) => {
    clearTimeout(waiting.current);
    const look = () => {
      setQuery(next);
      show(matchesOf(text.current, next), area.current?.selectionStart ?? 0);
    };
    if (text.current.length < LONG || !next.text) look();
    else waiting.current = setTimeout(look, 200);
  };
  const go = (by: number) => {
    const { from, to } = found.all;
    if (!from.length) return;
    const at = (found.at + by + from.length) % from.length;
    setFound({ ...found, at });
    reveal(from[at]!, to[at]!, false);
  };
  const replace = (other: string) => {
    const [from, to] = [found.all.from[found.at], found.all.to[found.at]!];
    if (from === undefined) return;
    const back = document.activeElement as HTMLElement | null;
    const words = insteadOf(query, area.current!.value.slice(from, to), other);
    typeInto(area.current!, from, to, words);
    back?.focus();
    show(matchesOf(area.current!.value, query), from + words.length);
  };
  const replaceAll = (other: string) => {
    if (!found.all.from.length) return;
    const back = document.activeElement as HTMLElement | null;
    const value = area.current!.value;
    const { from, to } = matchesOf(value, query);
    const parts: string[] = [];
    let at = 0;
    for (const [i, start] of from.entries()) {
      parts.push(value.slice(at, start), insteadOf(query, value.slice(start, to[i]), other));
      at = to[i]!;
    }
    typeInto(area.current!, 0, value.length, parts.join("") + value.slice(at));
    back?.focus();
    setFound({ all: matchesOf(area.current!.value, query), at: 0 });
    toast(`Replaced ${from.length.toLocaleString()}.`);
  };
  const openFind = () => setFinding(({ focus }) => ({ open: true, focus: focus + 1 }));

  const { onText, writer } = props;
  /** Counting a long text on each key would be felt. */
  const counting = useRef<ReturnType<typeof setTimeout>>(undefined);
  const changed = useCallback((now: string) => {
    text.current = now;
    onText?.(now);
    counting.current ??= setTimeout(() => {
      counting.current = undefined;
      setCount({ lines: text.current.split("\n").length, words: text.current.length > 2e6 ? 0 : (text.current.match(/\S+/g)?.length ?? 0), length: text.current.length });
    }, 400);
  }, [onText]);
  useEffect(() => () => {
    clearTimeout(counting.current);
    counting.current = undefined;
  }, []);

  // The source editor made the writer. This one adds what the bar can do, and how text from outside comes in.
  const { follow } = props;
  /** Who follows and scrolls up reads there: the lines that came in since wait. Null: at the end. */
  const [paused, setPaused] = useState<number | null>(null);
  const following = useRef(follow);
  following.current = follow && paused === null;
  const toEnd = () => {
    setPaused(null);
    const scroller = area.current?.closest(".bbmd-source-scroll");
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  };
  useEffect(() => {
    const inner = writer.current;
    if (!inner) return;
    const applyExternal = inner.applyExternal;
    writer.current = {
      ...inner,
      applyExternal: (next, how) => {
        const field = area.current;
        const caret = field && [field.selectionStart, field.selectionEnd];
        const done = applyExternal(next, how);
        if (done) requestAnimationFrame(() => {
          if (field?.isConnected && caret && document.activeElement === field) field.setSelectionRange(caret[0]!, caret[1]!);
          const scroller = field?.closest(".bbmd-source-scroll");
          if (following.current && scroller) scroller.scrollTop = scroller.scrollHeight;
        });
        return done;
      },
      command: (command) => void (command === "find" && openFind()),
      goTo: (where) => {
        const { value } = area.current!;
        const [first = 0, last = first] = (/^lines? (\d+)(?:-(\d+))?/.exec(where) ?? []).slice(1).flatMap((number) => (number ? [Number(number)] : []));
        const starts = [0];
        for (let at = value.indexOf("\n"); at >= 0 && starts.length <= last; at = value.indexOf("\n", at + 1)) starts.push(at + 1);
        if (!first || first > starts.length) return false;
        reveal(starts[first - 1]!, last < starts.length ? starts[last]! - 1 : value.length);
        return true;
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [writer]);
  useEffect(() => {
    const scroller = area.current?.closest(".bbmd-source-scroll");
    if (!follow || !scroller) return;
    toEnd();
    const lines = () => text.current.split("\n").length;
    const onScroll = () => {
      const end = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2 * LINE;
      setPaused((at) => (end ? null : (at ?? lines())));
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [follow, area]);

  const { history, place: kept } = props;
  useLayoutEffect(() => {
    const field = area.current!;
    const scroller = field.closest<HTMLElement>(".bbmd-source-scroll")!;
    const caret = kept.was("caret", isNumber) ?? 0;
    field.setSelectionRange(caret, caret);
    scroller.scrollTop = kept.was("line", isNumber) ?? 0;
    const onScroll = () => kept.keep({ line: scroller.scrollTop });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [area, kept]);
  const step = (which: "undo" | "redo") => {
    area.current!.focus({ preventScroll: true });
    if (history) history[which]();
    else document.execCommand(which);
  };
  const steps = useRef(history);
  steps.current = history;
  useEffect(() => {
    // Undo from the app's own menu.
    const field = area.current!;
    const before = (event: InputEvent) => {
      if (!steps.current || !/^history(Undo|Redo)$/.test(event.inputType)) return;
      event.preventDefault();
      steps.current[event.inputType === "historyUndo" ? "undo" : "redo"]();
    };
    field.addEventListener("beforeinput", before);
    return () => field.removeEventListener("beforeinput", before);
  }, [area]);

  const onKeyDown = (event: KeyboardEvent) => {
    const field = area.current!;
    const mod = event.metaKey || event.ctrlKey;
    // Tab writes spaces here, so there has to be a way out by keyboard: Esc, then Tab.
    if (event.key !== "Tab" && event.key !== "Shift") setLeaving(event.key === "Escape" && event.target === field);
    if (mod && !event.altKey && event.key.toLowerCase() === "f") openFind();
    else if (event.target !== field) return;
    else if (history && mod && !event.altKey && event.key.toLowerCase() === "z") step(event.shiftKey ? "redo" : "undo");
    else if (history && event.ctrlKey && event.key.toLowerCase() === "y") step("redo");
    else if (mod && !event.shiftKey && event.key.toLowerCase() === "l") setGoingTo(field);
    else if (event.altKey && !mod && (event.key === "ArrowUp" || event.key === "ArrowDown")) moveLines(field, event.key === "ArrowUp" ? -1 : 1);
    else if (event.altKey && !mod && event.code === "KeyZ" && short) turnWrap();
    else if (mod && event.key.toLowerCase() === "d") changeLines(field, (lines) => [...lines, ...lines]);
    else if (event.key === "Tab" && !mod && !event.altKey && !leaving) {
      if (event.shiftKey) changeLines(field, (lines) => lines.map((line) => line.replace(/^(\t| {1,2})/, "")));
      else if (field.value.slice(field.selectionStart, field.selectionEnd).includes("\n")) changeLines(field, (lines) => lines.map((line) => (line ? `  ${line}` : line)));
      else typeInto(field, field.selectionStart, field.selectionEnd, "  ");
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const turnWrap = () => {
    setWrap(!wrap);
    keep(WRAP_KEY, wrap);
  };
  const lines = (change: (lines: string[]) => string[]) => () => changeLines(area.current!, change);
  const collator = new Intl.Collator(undefined, { numeric: true });
  const entries = (): Entry[] => [
    { label: "Sort A to Z", icon: "sort-down", run: lines((all) => [...all].sort(collator.compare)) },
    { label: "Sort Z to A", icon: "sort-up", run: lines((all) => [...all].sort(collator.compare).reverse()) },
    { label: "Remove repeated lines", run: lines((all) => [...new Set(all)]) },
    { label: "Remove empty lines", run: lines((all) => all.filter((line) => line.trim())) },
    { label: "Remove spaces at line ends", run: lines((all) => all.map((line) => line.trimEnd())) },
    "-",
    { label: "UPPER CASE", run: lines((all) => all.map((line) => line.toUpperCase())) },
    { label: "lower case", run: lines((all) => all.map((line) => line.toLowerCase())) },
    "-",
    { label: "Duplicate", icon: "duplicate", keys: "⌘D", run: lines((all) => [...all, ...all]) },
    { label: "Move up", icon: "up", keys: "⌥↑", run: () => moveLines(area.current!, -1) },
    { label: "Move down", icon: "down", keys: "⌥↓", run: () => moveLines(area.current!, 1) },
    ...(props.items && area.current ? ["-" as const, ...props.items(area.current)] : []),
  ];
  const chat = (ask: boolean) => {
    const { value, selectionStart: from, selectionEnd: to } = area.current!;
    const [first, last] = [lineOf(value, from) + 1, lineOf(value, Math.max(from, to - 1)) + 1];
    props.onChat!(first === last ? `line ${first}` : `lines ${first}-${last}`, value.slice(from, to), ask);
  };

  const listed = only && finding.open && query.text !== "";
  const waits = paused === null ? 0 : count.lines - paused;
  return (
    <div ref={root} className="bbmd-pane" onKeyDown={onKeyDown}>
      <Bar label="Text" end={
        <>
          <Tool icon="search" title="Find and replace (⌘F)" run={openFind} active={finding.open} />
          <Tool icon="undo" title="Undo (⌘Z)" run={() => step("undo")} />
          <Tool icon="redo" title="Redo (⌘⇧Z)" run={() => step("redo")} />
        </>
      }>
        {props.tools}
        {props.tools ? <Divider /> : null}
        <Drop icon="bullet" title="Change the selected lines" text={<span className="bbmd-wide">Lines</span>} items={entries()} />
        <Tool icon="wrap" title={short ? "Wrap long lines (⌥Z)" : "This text is too long to wrap its lines"} active={wrap && short} disabled={!short} run={turnWrap} />
        <Tool icon="goto" title="Go to a line (⌘L)" run={() => setGoingTo(root.current!.querySelector('[data-tip^="Go to a line"]'))} />
        {props.onChat ? (
          <>
            <Divider />
            <Tool icon="chat" title="Quote the selection in the chat" disabled={!place.selected} run={() => chat(false)} />
            <Tool icon="ask" title="Ask the agent about the selection" disabled={!place.selected} run={() => chat(true)} />
          </>
        ) : null}
      </Bar>
      <FindReplace open={finding.open} focus={finding.focus} found={{ total: found.all.from.length, at: found.at }} onFind={find} onGo={go} onReplace={replace} onReplaceAll={replaceAll} extra={<button type="button" className="bbmd-tool" aria-pressed={only} title="Show only the lines that have this" onClick={() => setOnly(!only)}>Only these</button>} onClose={() => { setFinding({ ...finding, open: false }); area.current?.focus(); }} />
      {listed ? (
        <div className="bbmd-pane-body">
          <Matching text={text.current} found={found.all} syntax={props.syntax} onGo={(match, { start, end }) => {
            setOnly(false);
            if (match >= 0) setFound({ ...found, at: match });
            // Once the text is there again.
            requestAnimationFrame(() => (match >= 0 ? reveal(found.all.from[match]!, found.all.to[match]!) : reveal(start, end)));
          }} />
        </div>
      ) : null}
      <div className="bbmd-pane-body" hidden={listed} onSelect={selected}>
        <SourceEditor text={props.text} writer={writer} onDirty={props.onDirty} beside={props.beside ?? false} plain={{
          label: props.label,
          syntax: props.syntax,
          wrap,
          area,
          onText: changed,
          onDrawn: (box, first) => {
            drawn.current = { box, first };
            if (finding.open && query.text) paint();
          },
          merge: merging(() => writer.current!.getText(), (merged) => void writer.current?.applyExternal(merged)),
        }} />
        {props.map}
        {follow && paused !== null ? <button type="button" className="bbmd-new-lines" onClick={toEnd}>{waits > 0 ? `${waits.toLocaleString()} new ${waits === 1 ? "line" : "lines"} ↓` : "Go on following ↓"}</button> : null}
      </div>
      <footer className="bbmd-status-bar">
        {props.status}
        {leaving ? <span role="status">Tab now leaves the text</span> : null}
        <span className="flex-1" />
        <button type="button" title="Go to a line" onClick={(event) => setGoingTo(event.currentTarget)}>Line {place.line}, column {place.column}{place.selected ? ` (${place.selected} selected)` : ""}</button>
        <span>{count.lines.toLocaleString()} {count.lines === 1 ? "line" : "lines"}</span>
        {count.words ? <span>{count.words.toLocaleString()} {count.words === 1 ? "word" : "words"}</span> : null}
      </footer>
      {goingTo ? (
        <Popup at={goingTo} onClose={() => setGoingTo(null)} role="dialog" label="Go to a line">
          <input autoFocus className="bbmd-field" type="number" min={1} max={count.lines} aria-label="Line" placeholder={`Line, 1 to ${count.lines}`} onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Escape") setGoingTo(null);
            if (event.key !== "Enter") return;
            event.preventDefault();
            const line = Math.min(count.lines, Math.max(1, Number(event.currentTarget.value) || 1));
            let at = 0;
            for (let i = 1; i < line; i += 1) at = text.current.indexOf("\n", at) + 1;
            setGoingTo(null);
            reveal(at, at);
          }} />
        </Popup>
      ) : null}
    </div>
  );
}

function moveLines(area: HTMLTextAreaElement, by: 1 | -1) {
  const { value, selectionStart, selectionEnd } = area;
  const from = value.lastIndexOf("\n", selectionStart - 1) + 1;
  const end = value.indexOf("\n", Math.max(selectionStart, selectionEnd - (selectionEnd > selectionStart ? 1 : 0)));
  const to = end < 0 ? value.length : end;
  if (by < 0 ? from === 0 : to === value.length) return;
  const own = value.slice(from, to);
  const start = by < 0 ? value.lastIndexOf("\n", from - 2) + 1 : from;
  const next = by < 0 ? -1 : value.indexOf("\n", to + 1);
  const stop = by < 0 ? to : next < 0 ? value.length : next;
  const other = by < 0 ? value.slice(start, from - 1) : value.slice(to + 1, stop);
  typeInto(area, start, stop, by < 0 ? `${own}\n${other}` : `${other}\n${own}`);
  const moved = by < 0 ? start - from : other.length + 1;
  area.setSelectionRange(selectionStart + moved, selectionEnd + moved);
}
