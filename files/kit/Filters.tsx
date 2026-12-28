// The filters over a table: a column, a test and a value each. All of them have to be true for a row.
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../editor/icons";
import { ANY_TESTS, needsValue, TESTS, type Filter } from "./filter";

const WAIT_MS = 300;

/** `focus`: a new number puts the caret in the last one's value. */
export function Filters({ filters, columns, focus, onChange }: { filters: readonly Filter[]; columns: readonly string[]; focus: number; onChange(filters: Filter[]): void }) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    const inputs = bar.current?.querySelectorAll<HTMLElement>("input");
    inputs?.[inputs.length - 1]?.focus();
  }, [focus]);
  if (!filters.length) return null;
  const change = (index: number, next: Filter | null) => onChange(filters.flatMap((filter, i) => (i !== index ? [filter] : next ? [next] : [])));
  return (
    <div ref={bar} role="group" aria-label="Filters" className="bbmd-filters">
      {filters.map((filter, i) => (
        <span key={i} role="group" aria-label={`Filter ${i + 1}`} className="bbmd-filter">
          <select aria-label="Column" value={filter.column} onChange={(event) => change(i, { ...filter, column: event.target.value, test: event.target.value || ANY_TESTS.includes(filter.test) ? filter.test : "contains" })}><option value="">Any column</option>{columns.map((name) => <option key={name}>{name}</option>)}</select>
          <select aria-label="Test" value={filter.test} onChange={(event) => change(i, { ...filter, test: event.target.value as Filter["test"] })}>{(filter.column ? TESTS : ANY_TESTS).map((test) => <option key={test}>{test}</option>)}</select>
          {needsValue(filter) ? <Value value={filter.value} onChange={(value) => change(i, { ...filter, value })} /> : null}
          <button type="button" aria-label="Remove this filter" title="Remove this filter" onClick={() => change(i, null)}><Icon name="close" /></button>
        </span>
      ))}
      <button type="button" className="bbmd-tool" onClick={() => onChange([])}>Clear</button>
    </div>
  );
}

/** It waits for a pause, so that not each letter is looked for. */
function Value({ value, onChange }: { value: string; onChange(value: string): void }) {
  const [text, setText] = useState(value);
  const told = useRef({ value, onChange });
  const tell = (now: string) => now !== told.current.value && told.current.onChange(now);
  told.current.onChange = onChange;
  useEffect(() => {
    if (value === told.current.value) return;
    told.current.value = value;
    setText(value);
  }, [value]);
  useEffect(() => {
    if (text === told.current.value) return;
    const timer = setTimeout(() => {
      tell(text);
      told.current.value = text;
    }, WAIT_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return (
    <input aria-label="Value" placeholder="value" spellCheck={false} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key !== "Enter") return;
      tell(text);
      told.current.value = text;
    }} />
  );
}
