// What is in a column: how much, which values most, how the numbers are spread. A click on one of them filters by it.
import { useMemo, useState } from "react";

const BARS = 12;
const TOP = 8;

export interface Bar {
  from: number;
  /** The last bar has it, too. */
  to: number;
  count: number;
}
export interface Stats {
  rows: number;
  empty: number;
  different: number;
  /** The most frequent texts. */
  top: { text: string; count: number }[];
  /** Null: most of what is there isn't a number. */
  numbers: { count: number; sum: number; mean: number; median: number; min: number; max: number; bars: Bar[] } | null;
}

/** `value`: a number, or anything else. `text`: what is shown. */
export function statsOf(cells: Iterable<{ value: unknown; text: string }>): Stats {
  const texts = new Map<string, number>();
  const numbers: number[] = [];
  let [rows, empty] = [0, 0];
  for (const { value, text } of cells) {
    rows += 1;
    if (value === null || value === undefined || value === "") {
      empty += 1;
      continue;
    }
    texts.set(text, (texts.get(text) ?? 0) + 1);
    if (typeof value === "number") numbers.push(value);
  }
  const top = [...texts].map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count).slice(0, TOP);
  const base = { rows, empty, different: texts.size, top };
  if (!numbers.length || numbers.length < (rows - empty) / 2) return { ...base, numbers: null };
  const sorted = Float64Array.from(numbers).sort();
  const [min, max] = [sorted[0]!, sorted.at(-1)!];
  const sum = numbers.reduce((all, one) => all + one, 0);
  const half = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
  const bars: Bar[] = [];
  if (max > min) {
    // Round steps, so that the ends of a bar can be read.
    const raw = (max - min) / BARS;
    const ten = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((one) => one * ten).find((one) => one >= raw * 0.999)!;
    const round = (number: number) => Number(number.toPrecision(12));
    const first = Math.floor(min / step);
    const last = Math.max(first, Math.ceil(max / step) - 1);
    for (let i = first; i <= last; i += 1) bars.push({ from: round(i * step), to: round((i + 1) * step), count: 0 });
    for (const number of numbers) {
      let at = Math.min(bars.length - 1, Math.max(0, Math.floor(number / step) - first));
      // What is stored for 0.3 can be a little under 3 × 0.1.
      if (number < bars[at]!.from) at -= 1;
      else if (number >= bars[at]!.to && at < bars.length - 1) at += 1;
      bars[at]!.count += 1;
    }
  }
  return { ...base, numbers: { count: numbers.length, sum: Number(sum.toPrecision(15)), mean: sum / numbers.length, median, min, max, bars } };
}

export function ColumnStats(props: { cells: () => Iterable<{ value: unknown; text: string }>; show(value: number): string; /** Without them, nothing can be clicked. */ onValue?: ((text: string) => void) | undefined; onBar?: ((bar: Bar, last: boolean) => void) | undefined }) {
  // As it was when it opened: a filter set from here would leave only itself.
  const [cells] = useState(() => props.cells);
  const stats = useMemo(() => statsOf(cells()), [cells]);
  const { numbers, top } = stats;
  const filled = stats.rows - stats.empty;
  const most = Math.max(1, ...(numbers?.bars ?? []).map(({ count }) => count));
  const share = (count: number) => `${count === filled ? 100 : Math.min(99, Math.round((count / filled) * 100))}%`;
  const fact = (name: string, value: string) => <div key={name}><dt>{name}</dt><dd title={value}>{value}</dd></div>;
  const all = (number: number) => number.toLocaleString();
  return (
    <div className="bbmd-stats">
      <dl>
        {fact("Filled", all(filled))}
        {fact("Empty", all(stats.empty))}
        {fact("Different", all(stats.different))}
        {numbers ? [["Sum", numbers.sum], ["Average", numbers.mean], ["Median", numbers.median], ["Smallest", numbers.min], ["Largest", numbers.max]].map(([name, value]) => fact(name as string, props.show(value as number))) : null}
      </dl>
      {numbers && numbers.count < filled ? <p>{filled - numbers.count === 1 ? "1 of these is not a number." : `${all(filled - numbers.count)} of these are not numbers.`}</p> : null}
      {numbers?.bars.length ? (
        <div className="bbmd-stats-bars" role="group" aria-label="How the numbers are spread">
          {numbers.bars.map((bar, i) => {
            const words = `${props.show(bar.from)} to ${props.show(bar.to)}: ${all(bar.count)}`;
            return <button key={i} type="button" aria-label={words} title={words} disabled={!props.onBar || !bar.count} onClick={() => props.onBar!(bar, i === numbers.bars.length - 1)}><span style={{ height: bar.count ? `max(2px, ${(bar.count / most) * 100}%)` : 0 }} /></button>;
          })}
        </div>
      ) : null}
      {top.length && (!numbers || top[0]!.count > 1) ? (
        <ul aria-label="Most frequent">
          {top.map(({ text, count }) => (
            <li key={text}>
              <button type="button" disabled={!props.onValue} title={props.onValue ? `Show only the rows with “${text.slice(0, 100)}”` : text.slice(0, 200)} onClick={() => props.onValue!(text)}>
                <span aria-hidden style={{ width: `${(count / top[0]!.count) * 100}%` }} />
                <b>{text}</b>
                <small>{all(count)} · {share(count)}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {stats.different > top.length && top.length && !numbers ? <p>and {all(stats.different - top.length)} other values</p> : null}
    </div>
  );
}
