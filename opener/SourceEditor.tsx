// The source of a file: a text field with nothing of its own but the text, over the same text in colours. So typing,
// ⌘Z and all else is the browser's.
import { Markdown } from "@get-bb/plugin-sdk/app";
import { memo, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { splitFile } from "../fidelity/text";
import type { Writer } from "./document-session";
import { asShown, SourceLines, withLineEnds, type Syntax } from "./source-lines";

/** Longer ones don't wrap, so that each line has a place of its own and only those on screen are drawn. */
const WRAPS = 300_000;
const LINE = 24;
const PADDING = 24;

export const canPreview = (text: string) => text.length <= WRAPS;

function lineElement(lines: SourceLines, index: number): HTMLElement {
  const line = document.createElement("div");
  for (const [text, kind] of lines.parts(index)) {
    if (!kind) line.append(text);
    else {
      const part = document.createElement("span");
      part.className = `bbmd-source-${kind}`;
      part.textContent = text;
      line.append(part);
    }
  }
  if (!line.hasChildNodes()) line.append("\n");
  return line;
}

const Preview = memo((props: { text: string }) => <Markdown content={splitFile(props.text).body} />);

/** What isn't Markdown (../files/kit/SourcePane.tsx) says how it looks. */
export interface Plain {
  label: string;
  syntax: Syntax;
  /** False: long lines go on to the right. */
  wrap: boolean;
  area: MutableRefObject<HTMLTextAreaElement | null>;
  /** After each change, with the text as it is now. */
  onText?(text: string): void;
  /** The lines were drawn: their elements, and the number of the first one. */
  onDrawn?(lines: HTMLElement, first: number): void;
  /** Merges what another program wrote into the text. */
  merge?: Writer["merge"];
}

export function SourceEditor(props: { text: string; writer: MutableRefObject<Writer | null>; onDirty(): void; beside: boolean; plain?: Plain }) {
  const { plain } = props;
  /** The text with the line ends of the file. The field has only `\n`. */
  const written = useRef(props.text);
  const [value, setValue] = useState(() => asShown(props.text));
  const [short] = useState(() => canPreview(props.text));
  const wraps = short && plain?.wrap !== false;
  const scroller = useRef<HTMLDivElement>(null);
  const drawn = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const lines = useRef<SourceLines>(null as never);
  lines.current ??= new SourceLines(plain?.syntax);
  const told = useRef(plain);
  told.current = plain;
  const later = useDeferredValue(value);
  useEffect(() => {
    props.writer.current = {
      getText: () => written.current,
      applyExternal: (text, how) => {
        if (how === "chosen") return false;
        written.current = text;
        setValue(asShown(text));
        return true;
      },
      saved: () => {},
      merge: told.current?.merge,
    };
  }, [props.writer]);

  /** How many lines are drawn when all are, else -1. */
  const all = useRef(-1);
  /** Of a long text: the lines on screen, and some around them. */
  const drawWindow = () => {
    const [box, at] = [drawn.current, scroller.current];
    if (!box || !at) return;
    const first = Math.max(0, Math.floor((at.scrollTop - PADDING) / LINE) - 20);
    const last = Math.min(lines.current.lines.length, first + Math.ceil((at.clientHeight || 800) / LINE) + 40);
    box.replaceChildren(...Array.from({ length: Math.max(0, last - first) }, (_, i) => lineElement(lines.current, first + i)));
    box.style.top = `${PADDING + first * LINE}px`;
    box.style.counterReset = `bbmd-line ${first}`;
    told.current?.onDrawn?.(box, first);
  };

  useLayoutEffect(() => {
    const { from, to, removed } = lines.current.update(value);
    const box = drawn.current!;
    if (!wraps) {
      all.current = -1;
      return drawWindow();
    }
    if (all.current !== lines.current.lines.length - (to - from - removed) || !box.childElementCount) {
      // The first time, or lines were drawn in part before.
      box.removeAttribute("style");
      box.replaceChildren(...lines.current.lines.map((_, i) => lineElement(lines.current, i)));
      all.current = lines.current.lines.length;
      return told.current?.onDrawn?.(box, 0);
    }
    const after = box.children[from + removed] ?? null;
    for (let i = 0; i < removed; i += 1) box.children[from]!.remove();
    for (let i = from; i < to; i += 1) box.insertBefore(lineElement(lines.current, i), after);
    all.current = lines.current.lines.length;
    told.current?.onDrawn?.(box, 0);
  }, [value, wraps]);
  useEffect(() => told.current?.onText?.(value), [value]);

  const split = useMemo(() => value.split("\n"), [value]);
  const count = split.length;
  const gutter = `${Math.max(3, String(count).length) + 2}ch`;
  return (
    <div className="bbmd-source" data-beside={props.beside || undefined}>
      <div
        ref={scroller}
        className="bbmd-source-scroll"
        data-wraps={wraps || undefined}
        style={{ "--bbmd-gutter": gutter } as never}
        onScroll={() => {
          const at = scroller.current!;
          if (!wraps) drawWindow();
          if (preview.current) preview.current.scrollTop = (at.scrollTop / Math.max(1, at.scrollHeight - at.clientHeight)) * (preview.current.scrollHeight - preview.current.clientHeight);
        }}
      >
        <div className="bbmd-source-text" style={wraps ? undefined : { height: count * LINE + PADDING * 2, minWidth: `max(100%, calc(${split.reduce((most, line) => Math.max(most, line.length), 0) + 4}ch + ${gutter} + 36px))` }}>
          <div ref={drawn} aria-hidden className="bbmd-source-drawn" />
          <textarea
            ref={plain?.area}
            aria-label={plain?.label ?? "Markdown source"}
            spellCheck={false}
            wrap={wraps ? "soft" : "off"}
            value={value}
            onChange={(event) => {
              written.current = withLineEnds(written.current, event.target.value);
              setValue(event.target.value);
              props.onDirty();
            }}
          />
        </div>
      </div>
      {props.beside && wraps ? (
        <div ref={preview} role="region" aria-label="Preview" className="bbmd-source-preview">
          <Preview text={later} />
        </div>
      ) : null}
    </div>
  );
}
