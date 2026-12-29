// The toolbar of an editor, and the bar to find and replace.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "../../editor/icons";
import { nextKey, ruleOf, selectedWords, useNextKeys, type Query } from "../../editor/query";
import { Tips } from "../../editor/Tips";

/** The height of a row of tools, as in files.css. */
const ROW = 28;

export const Divider = () => <span aria-hidden className="bbmd-divider" />;

/** One row. Where there is no room for all tools, "More" shows the rest below it. `end`: at the right, always there. */
export function Bar({ label, children, end }: { label: string; children: ReactNode; end?: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null);
  const [dom, setDom] = useState<HTMLElement | null>(null);
  useEffect(() => setDom(bar.current!.parentElement), []);
  const rows = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    // It has its own height also while only the first row of it shows.
    const seen = new ResizeObserver(([entry]) => setLong(entry!.contentRect.height > 1.5 * ROW));
    seen.observe(rows.current!);
    return () => seen.disconnect();
  }, []);
  return (
    <div ref={bar} className="bbmd-bar bbmd-file-bar relative border-b border-border">
      {dom ? <Tips bar={bar} dom={dom} /> : null}
      <div role="toolbar" aria-label={label} className="bbmd-tools">
        <div className="bbmd-tools-room" data-closed={!open || undefined} onFocus={(event) => {
          // The keyboard gets to those below, too.
          if (long && !open && !event.target.closest("[popover]") && event.target.getBoundingClientRect().top > event.currentTarget.getBoundingClientRect().bottom - 4) setOpen(true);
        }}>
          <div ref={rows} className="bbmd-tools-rows">{children}</div>
        </div>
        {long ? (
          <button type="button" className="bbmd-tool bbmd-square bbmd-unfolds" aria-label="More tools" aria-expanded={open} data-tip={open ? "Fewer tools" : "More tools"} onMouseDown={(event) => event.preventDefault()} onClick={() => setOpen(!open)}>
            <Icon name="unfold" />
          </button>
        ) : null}
        {end ? <span className="bbmd-tools-end">{end}</span> : null}
      </div>
    </div>
  );
}

/** A number with − and + beside it, such as the size of the text. An empty one is "more than one". */
export function NumberTool(props: { label: string; value: number | null; min: number; max: number; step?: number; disabled?: boolean; onChange(value: number): void }) {
  const [text, setText] = useState<string | null>(null);
  const { value, min, max, step = 1 } = props;
  const set = (next: number) => Number.isFinite(next) && props.onChange(Math.min(max, Math.max(min, next)));
  const commit = () => {
    if (text !== null && text.trim() !== "" && Number(text) !== value) set(Number(text));
    setText(null);
  };
  return (
    <span role="group" aria-label={props.label} className="bbmd-number" data-tip={props.label}>
      <button type="button" aria-label={`${props.label}: less`} disabled={props.disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => set((value ?? min) - step)}><Icon name="minus" /></button>
      <input aria-label={props.label} inputMode="decimal" disabled={props.disabled} value={text ?? (value === null ? "" : String(Math.round(value * 100) / 100))} onChange={(event) => setText(event.target.value)} onFocus={(event) => event.target.select()} onBlur={commit} onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") event.currentTarget.blur();
        else if (event.key === "Escape") setText(null);
        else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          setText(null);
          set((value ?? min) + (event.key === "ArrowUp" ? step : -step));
        }
      }} />
      <button type="button" aria-label={`${props.label}: more`} disabled={props.disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => set((value ?? min) + step)}><Icon name="plus" /></button>
    </span>
  );
}

export interface FindState {
  /** Matches, and which of them is chosen, from 0. */
  total: number;
  at: number;
}

type How = Required<Omit<Query, "text">>;
export function HowToFind({ how, onHow }: { how: How; onHow(how: How): void }) {
  const button = (name: keyof How, title: string, text: ReactNode) => (
    <button type="button" className="bbmd-tool bbmd-square" aria-pressed={how[name]} title={title} aria-label={title} onClick={() => onHow({ ...how, [name]: !how[name] })}>{text}</button>
  );
  return (
    <>
      {button("matchCase", "Match case", "Aa")}
      {button("word", "Whole words", <u>ab</u>)}
      {button("pattern", "Regular expression", <span className="font-mono">.*</span>)}
    </>
  );
}

/** Looks the same in every editor. The editor finds, and says what it found. `focus`: a new number puts the caret in it. */
export function FindReplace(props: { open: boolean; focus: number; found: FindState; /** `text` is empty while a pattern can't be read. */ onFind(query: Query): void; onGo(by: 1 | -1): void; onReplace?(text: string): void; onReplaceAll?(text: string): void; onClose(): void; placeholder?: string; /** More beside the buttons. */ extra?: ReactNode; /** What is wrong with the text, in place of the number of matches. */ problem?: string | null }) {
  const { found, open } = props;
  const [text, setText] = useState("");
  const [other, setOther] = useState("");
  const [how, setHow] = useState({ matchCase: false, word: false, pattern: false });
  const [replacing, setReplacing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  useNextKeys(bar, open, props.onGo);
  const bad = useMemo(() => {
    try {
      return ruleOf({ text, ...how }) === undefined;
    } catch {
      return true;
    }
  }, [text, how]);
  const find = useRef(props.onFind);
  find.current = props.onFind;
  useEffect(() => {
    if (!open || !input.current) return;
    const words = selectedWords(input.current);
    if (words) setText((input.current.value = words));
    input.current.focus();
    input.current.select();
  }, [open, props.focus]);
  useEffect(() => {
    if (open) find.current({ text: bad ? "" : text, ...how });
  }, [open, text, how, bad]);
  const onEnter = (does: (event: KeyboardEvent) => void) => (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    does(event);
  };
  const square = "bbmd-tool bbmd-square";
  return (
    <div ref={bar} role="search" aria-label="Find in this file" hidden={!open} className="bbmd-find" onKeyDown={(event) => {
      event.stopPropagation(); // the editor below has keys of its own
      const by = nextKey(event);
      if (by) {
        event.preventDefault();
        props.onGo(by);
      }
      if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
      event.preventDefault();
      props.onClose();
    }}>
      <div className="flex flex-wrap items-center gap-1">
        {props.onReplace ? (
          <button type="button" className={`${square} bbmd-turns`} aria-expanded={replacing} title="Show or hide Replace" aria-label="Replace" onClick={() => setReplacing(!replacing)}><Icon name="chevron" /></button>
        ) : null}
        <input ref={input} aria-label="Find" placeholder={props.placeholder ?? "Find"} spellCheck={false} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onEnter((event) => props.onGo(event.shiftKey ? -1 : 1))} className="bbmd-field min-w-24 flex-1" />
        <HowToFind how={how} onHow={setHow} />
        <span className="ml-auto flex items-center gap-1">
          <span aria-live="polite" className="min-w-16 text-center text-xs text-muted-foreground">{!text ? "" : bad ? "Not a pattern" : props.problem ? props.problem : found.total ? `${(found.at + 1).toLocaleString()} of ${found.total.toLocaleString()}` : "No results"}</span>
          <button type="button" className={square} disabled={!found.total} title="Previous (⇧Enter, ⇧⌘G)" aria-label="Previous match" onClick={() => props.onGo(-1)}><Icon name="up" /></button>
          <button type="button" className={square} disabled={!found.total} title="Next (Enter, ⌘G)" aria-label="Next match" onClick={() => props.onGo(1)}><Icon name="down" /></button>
          {props.extra}
          <button type="button" className={square} title="Close (Esc)" aria-label="Close find" onClick={props.onClose}><Icon name="close" /></button>
        </span>
      </div>
      {props.onReplace ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-1 pl-8" hidden={!replacing}>
          <input aria-label="Replace with" placeholder="Replace with" spellCheck={false} value={other} onChange={(event) => setOther(event.target.value)} onKeyDown={onEnter(() => props.onReplace!(other))} className="bbmd-field min-w-24 flex-1" />
          <button type="button" className="bbmd-tool" disabled={!found.total} onClick={() => props.onReplace!(other)}>Replace</button>
          <button type="button" className="bbmd-tool" disabled={!found.total} title="⌘Z takes them all back" onClick={() => props.onReplaceAll?.(other)}>Replace all</button>
        </div>
      ) : null}
    </div>
  );
}
