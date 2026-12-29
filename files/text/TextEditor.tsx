// Plain text and logs.
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../../editor/icons";
import { Tool } from "../../editor/Tool";
import type { Syntax } from "../../opener/source-lines";
import type { EditorProps } from "../editor";
import { extensionOf } from "../kinds";
import { SourcePane } from "../kit/SourcePane";
import { levelsIn, log } from "./log";

const plain: Syntax = { stateAfter: () => "", partsOf: (line) => (line ? [[line, ""]] : []) };
const NONE = { errors: [] as number[], warnings: [] as number[] };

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
    timer.current = setTimeout(() => setLevels(levelsIn(text)), 300);
  }, [isLog]);
  /** The next one after the caret, or the first. */
  const next = (places: readonly number[], back = false) => {
    if (!places.length) return;
    const { value, selectionStart: caret } = area.current!;
    const at = back ? (places.filter((place) => place < caret).at(-1) ?? places[places.length - 1]!) : (places.find((place) => place > caret) ?? places[0]!);
    const end = value.indexOf("\n", at);
    goTo.current?.(at, Math.min(at + 200, end < 0 ? value.length : end));
  };
  const count = (places: readonly number[], word: "error" | "warning") => places.length ? (
    <button type="button" className={`bbmd-level-${word}`} title={`Go to the next one${word === "error" || !levels.errors.length ? " (F8, and ⇧F8 back)" : ""}`} onClick={() => next(places)}><Icon name={word === "error" ? "callout-caution" : "callout-warning"} />{places.length.toLocaleString()} {word}{places.length === 1 ? "" : "s"}</button>
  ) : null;
  return (
    <div className="bbmd-pane" onKeyDown={(event) => {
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
        tools={<Tool icon="follow" title="Follow: stay at the end as lines come in" active={follow} run={() => setFollow(!follow)} />}
        status={isLog && (levels.errors.length || levels.warnings.length) ? <>{count(levels.errors, "error")}{count(levels.warnings, "warning")}</> : undefined}
      />
    </div>
  );
}
