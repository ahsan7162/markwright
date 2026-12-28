// A text with its tools: find and replace, wrapping, going to a line, and what can be done with the lines selected.
// The text editor is this, and so is the source of a JSON file or of a CSV file.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MutableRefObject, type ReactNode } from "react";
import { isKept, keep } from "../../editor/focus-mode";
import { Tool } from "../../editor/Tool";
import type { Writer } from "../../opener/document-session";
import { SourceEditor } from "../../opener/SourceEditor";
import type { Syntax } from "../../opener/source-lines";
import { Bar, Divider, FindReplace } from "./bar";
import { merging } from "./merge";
import { Drop, Popup, type Entry } from "./popup";

const WRAP_KEY = "markwright:no-wrap";
/** More matches than this are counted, but only so many are kept to go to. */
const MOST = 20_000;
const LINE = 24;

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

export function matchesOf(text: string, query: string, matchCase: boolean): number[] {
  if (!query) return [];
  const [where, what] = matchCase ? [text, query] : [text.toLowerCase(), query.toLowerCase()];
  const found: number[] = [];
  for (let at = where.indexOf(what); at >= 0 && found.length < MOST; at = where.indexOf(what, at + what.length)) found.push(at);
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
  /** The pane puts itself here. */
  writer: MutableRefObject<Writer | null>;
  onDirty(): void;
  onText?(text: string): void;
  onChat(place: string, text: string, ask: boolean): boolean;
  /** Tools of this kind of file, at the start of the bar. */
  tools?: ReactNode;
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
}

export function SourcePane(props: SourcePaneProps) {
  const own = useRef<HTMLTextAreaElement | null>(null);
  const area = props.area ?? own;
  const [wrap, setWrap] = useState(() => !isKept(WRAP_KEY));
  const [finding, setFinding] = useState({ open: false, focus: 0 });
  const [query, setQuery] = useState({ text: "", matchCase: false });
  const [found, setFound] = useState<{ all: number[]; at: number }>({ all: [], at: 0 });
  const [goingTo, setGoingTo] = useState<Element | null>(null);
  const [count, setCount] = useState({ lines: 1, words: 0, length: 0 });
  const [place, setPlace] = useState({ line: 1, column: 1, selected: 0 });
  const text = useRef(props.text);
  const drawn = useRef<{ box: HTMLElement; first: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);

  /** Marks what was found in the lines that are drawn, without an element for each. */
  const paint = useCallback(() => {
    const marks = marksOf();
    if (!marks) return;
    marks.delete("bbmd-found");
    if (!finding.open || !query.text || !drawn.current) return;
    const ranges: Range[] = [];
    for (const line of Array.from(drawn.current.box.children)) {
      for (const at of matchesOf(line.textContent!, query.text, query.matchCase)) {
        const range = new Range();
        let left = at;
        let end = at + query.text.length;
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

  const reveal = (from: number, to: number, focus = true) => {
    const field = area.current!;
    if (focus) field.focus({ preventScroll: true });
    field.setSelectionRange(from, to);
    const scroller = field.closest<HTMLElement>(".bbmd-source-scroll")!;
    const line = lineOf(field.value, from);
    const row = scroller.dataset.wraps ? (drawn.current?.box.children[line] as HTMLElement | undefined)?.offsetTop : undefined;
    const top = row ?? 24 + line * LINE;
    if (top < scroller.scrollTop + LINE || top > scroller.scrollTop + scroller.clientHeight - 2 * LINE) scroller.scrollTop = Math.max(0, top - scroller.clientHeight / 2);
  };

  if (props.goTo) props.goTo.current = reveal;

  const find = (words: string, matchCase: boolean) => {
    setQuery({ text: words, matchCase });
    const all = matchesOf(text.current, words, matchCase);
    const caret = area.current?.selectionStart ?? 0;
    const at = Math.max(0, all.findIndex((from) => from >= caret));
    setFound({ all, at });
    if (all.length) reveal(all[at]!, all[at]! + words.length, false);
  };
  const go = (by: number) => {
    if (!found.all.length) return;
    const at = (found.at + by + found.all.length) % found.all.length;
    setFound({ ...found, at });
    reveal(found.all[at]!, found.all[at]! + query.text.length, false);
  };
  const replace = (other: string) => {
    const from = found.all[found.at];
    if (from === undefined) return;
    const back = document.activeElement as HTMLElement | null;
    typeInto(area.current!, from, from + query.text.length, other);
    back?.focus();
    const all = matchesOf(area.current!.value, query.text, query.matchCase);
    const at = Math.max(0, all.findIndex((next) => next >= from + other.length));
    setFound({ all, at });
    if (all.length) reveal(all[at]!, all[at]! + query.text.length, false);
  };
  const replaceAll = (other: string) => {
    if (!found.all.length) return;
    const back = document.activeElement as HTMLElement | null;
    const value = area.current!.value;
    let now = "";
    let at = 0;
    for (const from of matchesOf(value, query.text, query.matchCase)) {
      now += value.slice(at, from) + other;
      at = from + query.text.length;
    }
    typeInto(area.current!, 0, value.length, now + value.slice(at));
    back?.focus();
    setFound({ all: matchesOf(area.current!.value, query.text, query.matchCase), at: 0 });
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
  const following = useRef(follow);
  following.current = follow;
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
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [writer]);
  useEffect(() => {
    if (!follow) return;
    const scroller = area.current?.closest(".bbmd-source-scroll");
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }, [follow, area]);

  const { history } = props;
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
    if (mod && !event.altKey && event.key.toLowerCase() === "f") openFind();
    else if (event.target !== field) return;
    else if (history && mod && !event.altKey && event.key.toLowerCase() === "z") step(event.shiftKey ? "redo" : "undo");
    else if (history && event.ctrlKey && event.key.toLowerCase() === "y") step("redo");
    else if (mod && !event.shiftKey && event.key.toLowerCase() === "l") setGoingTo(field);
    else if (event.altKey && !mod && (event.key === "ArrowUp" || event.key === "ArrowDown")) moveLines(field, event.key === "ArrowUp" ? -1 : 1);
    else if (mod && event.key.toLowerCase() === "d") changeLines(field, (lines) => [...lines, ...lines]);
    else if (event.key === "Tab" && !mod && !event.altKey) {
      if (event.shiftKey) changeLines(field, (lines) => lines.map((line) => line.replace(/^(\t| {1,2})/, "")));
      else if (field.value.slice(field.selectionStart, field.selectionEnd).includes("\n")) changeLines(field, (lines) => lines.map((line) => (line ? `  ${line}` : line)));
      else typeInto(field, field.selectionStart, field.selectionEnd, "  ");
    } else return;
    event.preventDefault();
    event.stopPropagation();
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
    props.onChat(first === last ? `line ${first}` : `lines ${first}-${last}`, value.slice(from, to), ask);
  };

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
        <Tool icon="wrap" title="Wrap long lines" active={wrap} run={() => { setWrap(!wrap); keep(WRAP_KEY, wrap); }} />
        <Tool icon="goto" title="Go to a line (⌘L)" run={() => setGoingTo(root.current!.querySelector('[data-tip^="Go to a line"]'))} />
        <Divider />
        <Tool icon="chat" title="Quote the selection in the chat" disabled={!place.selected} run={() => chat(false)} />
        <Tool icon="ask" title="Ask the agent about the selection" disabled={!place.selected} run={() => chat(true)} />
      </Bar>
      <FindReplace open={finding.open} focus={finding.focus} found={{ total: found.all.length, at: found.at }} onFind={find} onGo={go} onReplace={replace} onReplaceAll={replaceAll} onClose={() => { setFinding({ ...finding, open: false }); area.current?.focus(); }} />
      <div className="bbmd-pane-body" onSelect={() => {
        const { value, selectionStart, selectionEnd } = area.current!;
        const at = selectionStart;
        setPlace({ line: lineOf(value, at) + 1, column: at - value.lastIndexOf("\n", at - 1), selected: selectionEnd - selectionStart });
      }}>
        <SourceEditor text={props.text} writer={writer} onDirty={props.onDirty} beside={false} plain={{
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
      </div>
      <footer className="bbmd-status-bar">
        {props.status}
        <span className="flex-1" />
        <button type="button" onClick={(event) => setGoingTo(event.currentTarget)}>Line {place.line}, column {place.column}{place.selected ? ` (${place.selected} selected)` : ""}</button>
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
