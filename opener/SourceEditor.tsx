// The source of a file: a text field with nothing of its own but the text, over the same text in colours. So typing,
// ⌘Z and all else is the browser's.
import { Markdown } from "@get-bb/plugin-sdk/app";
import { memo, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { splitFile } from "../fidelity/text";
import type { Writer } from "./document-session";
import { SourceLines } from "./source-lines";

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

export function SourceEditor(props: { text: string; writer: MutableRefObject<Writer | null>; onDirty(): void; beside: boolean }) {
  const [value, setValue] = useState(props.text);
  const valueRef = useRef(value);
  valueRef.current = value;
  const [wraps] = useState(() => canPreview(props.text));
  const scroller = useRef<HTMLDivElement>(null);
  const drawn = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const lines = useRef<SourceLines>(null as never);
  lines.current ??= new SourceLines();
  const later = useDeferredValue(value);
  useEffect(() => {
    props.writer.current = {
      getText: () => valueRef.current,
      applyExternal: (text, how) => {
        if (how === "chosen") return false;
        setValue(text);
        return true;
      },
      saved: () => {},
    };
  }, [props.writer]);

  /** Of a long text: the lines on screen, and some around them. */
  const drawWindow = () => {
    const [box, at] = [drawn.current, scroller.current];
    if (!box || !at) return;
    const first = Math.max(0, Math.floor((at.scrollTop - PADDING) / LINE) - 20);
    const last = Math.min(lines.current.lines.length, first + Math.ceil((at.clientHeight || 800) / LINE) + 40);
    box.replaceChildren(...Array.from({ length: Math.max(0, last - first) }, (_, i) => lineElement(lines.current, first + i)));
    box.style.top = `${PADDING + first * LINE}px`;
    box.style.counterReset = `bbmd-line ${first}`;
  };

  useLayoutEffect(() => {
    const { from, to, removed } = lines.current.update(value);
    const box = drawn.current!;
    if (!wraps) return drawWindow();
    if (!box.childElementCount) return void box.append(...lines.current.lines.map((_, i) => lineElement(lines.current, i)));
    const after = box.children[from + removed] ?? null;
    for (let i = 0; i < removed; i += 1) box.children[from]!.remove();
    for (let i = from; i < to; i += 1) box.insertBefore(lineElement(lines.current, i), after);
  }, [value, wraps]);

  const written = useMemo(() => value.split("\n"), [value]);
  const count = written.length;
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
        <div className="bbmd-source-text" style={wraps ? undefined : { height: count * LINE + PADDING * 2, minWidth: `calc(${written.reduce((most, line) => Math.max(most, line.length), 0) + 4}ch + ${gutter} + 36px)` }}>
          <div ref={drawn} aria-hidden className="bbmd-source-drawn" />
          <textarea
            aria-label="Markdown source"
            spellCheck={false}
            wrap={wraps ? "soft" : "off"}
            value={value}
            onChange={(event) => {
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
