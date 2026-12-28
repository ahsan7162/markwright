// The text of a JSON file, with what is wrong in it.
import { useRef, type MutableRefObject } from "react";
import { Icon } from "../../editor/icons";
import type { Writer } from "../../opener/document-session";
import type { EditorProps } from "../editor";
import { Drop, type Entry } from "../kit/popup";
import { SourcePane } from "../kit/SourcePane";
import { lineAndColumn, type Problem } from "./doc";
import { layout, sortKeys, styleOf, type Edit, type Style } from "./edit";
import { json as syntax } from "./looks";
import type { JsonState } from "./state";

/** Problems that are listed. The first one often makes the others. */
const LISTED = 50;

export interface SourceProps {
  json: JsonState;
  /** What the text starts with. It is the pane's from then on. */
  text: string;
  writer: MutableRefObject<Writer | null>;
  goTo: MutableRefObject<((from: number, to: number) => void) | null>;
  onDirty(): void;
  onTyped(): void;
  onChat: EditorProps["onChat"];
  place: EditorProps["place"];
  /** Reads what was typed. */
  settle(): void;
  /** Changes the text, as a step that can be taken back. */
  change(edit: Edit): void;
  step(which: "undo" | "redo"): void;
}

export function Source({ json, text, writer, goTo, onDirty, onTyped, onChat, place, settle, change, step }: SourceProps) {
  const { doc } = json.state;
  const first = useRef(true);
  const again = (style: Partial<Style>) => () => {
    settle();
    const { doc } = json.now.current;
    if (doc.broken || !doc.root) return;
    const own = styleOf(doc);
    const end = /\s*$/.exec(doc.text)![0];
    const mark = doc.text.startsWith("\uFEFF") ? 1 : 0;
    // A colon has a space after it, but not in a file that is all in one line.
    const now = layout(doc.text.slice(mark, doc.text.length - end.length), { ...own, colon: style.minified ? ":" : ": ", minified: false, ...style });
    change({ splices: now === doc.text.slice(mark, doc.text.length - end.length) ? [] : [{ at: mark, remove: doc.text.length - end.length - mark, insert: now }] });
  };
  const sort = (deep: boolean) => () => {
    settle();
    const { doc } = json.now.current;
    if (!doc.broken && doc.root) change(sortKeys(doc, doc.root, deep));
  };
  const items: Entry[] = [
    { label: "Indent with 2 spaces", run: again({ unit: "  " }) },
    { label: "Indent with 4 spaces", run: again({ unit: "    " }) },
    { label: "Indent with tabs", run: again({ unit: "\t" }) },
    "-",
    { label: "Minify: all in one line", run: again({ minified: true }) },
    "-",
    { label: "Sort the keys at the top", icon: "sort-down", disabled: doc.root?.type !== "object", run: sort(false) },
    { label: "Sort all keys", icon: "sort-down", run: sort(true) },
  ];
  const problems = doc.problems.slice(0, LISTED);
  return (
    <div className="bbmd-pane bbmd-json">
      {problems.length ? <Problems problems={problems} more={doc.problems.length - problems.length} broken={doc.broken} text={doc.text} onGo={(at) => goTo.current?.(at, Math.min(at + 1, doc.text.length))} /> : null}
      <SourcePane
        text={text}
        label="JSON source"
        syntax={syntax}
        writer={writer}
        goTo={goTo}
        history={{ undo: () => step("undo"), redo: () => step("redo") }}
        onDirty={onDirty}
        onText={() => {
          // The first is the text it starts with.
          if (first.current) first.current = false;
          else onTyped();
        }}
        onChat={onChat}
        place={place}
        tools={<Drop icon="rules" title={doc.lines ? "Format: not for a file with a value on each line" : doc.broken ? "Format: only when the file has no errors" : "Format"} disabled={doc.broken || !doc.root || !!doc.lines} text={<span className="bbmd-wide">Format</span>} items={items} />}
        status={<span role="status" className={doc.broken ? "bbmd-json-bad" : undefined}>{doc.broken ? "Not valid JSON" : doc.problems.length ? "Valid, with warnings" : "Valid JSON"}</span>}
      />
    </div>
  );
}

function Problems({ problems, more, broken, text, onGo }: { problems: Problem[]; more: number; broken: boolean; text: string; onGo(at: number): void }) {
  return (
    <div role="region" aria-label="Problems" className="bbmd-json-problems" data-broken={broken || undefined}>
      <ul>
        {problems.map(({ at, text: says }, i) => {
          const [line, column] = lineAndColumn(text, at);
          return (
            <li key={i}>
              <Icon name={broken ? "callout-caution" : "callout-warning"} />
              <span>{says} <small>line {line}, column {column}</small></span>
              <button type="button" className="bbmd-tool" onClick={() => onGo(at)}>Go to it</button>
            </li>
          );
        })}
      </ul>
      {more > 0 ? <p>and {more} more</p> : null}
    </div>
  );
}
