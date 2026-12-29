// Plain text and logs.
import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { Icon } from "../../editor/icons";
import { Tool } from "../../editor/Tool";
import type { Syntax } from "../../opener/source-lines";
import type { EditorProps } from "../editor";
import { extensionOf } from "../kinds";
import { SourcePane } from "../kit/SourcePane";
import { levelsIn, log, ticksOf, type Tick } from "./log";

const plain: Syntax = { stateAfter: () => "", partsOf: (line) => (line ? [[line, ""]] : []) };
const NONE = { errors: [] as number[], warnings: [] as number[], ticks: [] as Tick[] };

export function Editor(props: EditorProps) {
  const isLog = extensionOf(props.file.absPath) === "log";
  const [follow, setFollow] = useState(false);
  const area = useRef<HTMLTextAreaElement | null>(null);
  const goTo = useRef<((from: number, to: number) => void) | null>(null);
  const [levels, setLevels] = useState(NONE);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onText = useCallback((text: string) => {
    if (!isLog) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const found = levelsIn(text);
      setLevels({ ...found, ticks: ticksOf(text, found) });
    }, 300);
  }, [isLog]);
  /** The next one after the caret, or the first. */
  const next = (places: readonly number[], back = false) => {
    if (!places.length) return;
    const { value, selectionStart: caret } = area.current!;
    const at = back ? (places.filter((place) => place < caret).at(-1) ?? places[places.length - 1]!) : (places.find((place) => place > caret) ?? places[0]!);
    const end = value.indexOf("\n", at);
    goTo.current?.(at, Math.min(at + 200, end < 0 ? value.length : end));
  };
  /** The error or warning that is nearest to where the map is pressed. */
  const goNear = (event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
    const box = event.currentTarget.getBoundingClientRect();
    const { value } = area.current!;
    const lines = value.split("\n").length;
    const line = ((event.clientY - box.top) / box.height) * lines;
    let best = { away: Infinity, at: 0 };
    let [at, row] = [0, 0];
    for (const place of [...levels.errors, ...levels.warnings].sort((a, b) => a - b)) {
      for (let end = value.indexOf("\n", at); end >= 0 && end < place; end = value.indexOf("\n", at)) [at, row] = [end + 1, row + 1];
      if (Math.abs(row - line) < best.away) best = { away: Math.abs(row - line), at: place };
    }
    next([best.at]);
  };
  const count = (places: readonly number[], word: "error" | "warning") => places.length ? (
    <button type="button" className={`bbmd-level-${word}`} title={`Go to the next one${word === "error" || !levels.errors.length ? " (F8, and ⇧F8 back)" : ""}`} onClick={() => next(places)}><Icon name={word === "error" ? "callout-caution" : "callout-warning"} />{places.length.toLocaleString()} {word}{places.length === 1 ? "" : "s"}</button>
  ) : null;
  return (
    <div className="bbmd-pane" data-log={isLog || undefined} onKeyDown={(event) => {
      if (event.key !== "F8" || !isLog) return;
      event.preventDefault();
      next(levels.errors.length ? levels.errors : levels.warnings, event.shiftKey);
    }}>
      <SourcePane
        text={props.text}
        label="Text"
        syntax={isLog ? log : plain}
        writer={props.writer}
        onDirty={props.onDirty}
        onText={onText}
        onChat={props.onChat}
        area={area}
        place={props.place}
        goTo={goTo}
        follow={follow}
        map={levels.ticks.length ? <div aria-hidden className="bbmd-log-map" title="Errors and warnings. Press to go to one" onMouseDown={goNear}>{levels.ticks.map(({ top, error }) => <i key={top} data-error={error || undefined} style={{ top: `${top * 100}%` }} />)}</div> : null}
        tools={<Tool icon="follow" title="Follow: stay at the end as lines come in" active={follow} run={() => setFollow(!follow)} />}
        status={isLog && (levels.errors.length || levels.warnings.length) ? <>{count(levels.errors, "error")}{count(levels.warnings, "warning")}</> : undefined}
      />
    </div>
  );
}
