// What the speaker says to a slide, below it.
import { Suspense, useEffect, useRef, useState } from "react";
import { loadTextEdit, TextEdit } from "./Canvas";
import { notesOf, notesShape } from "./ops";
import { sceneOf } from "./scene";
import { Paragraphs } from "./SlideView";
import { bodyOf, lookOf, plainText } from "./text";
import type { Slides, Start } from "./use-slides";
import { A, at, clean, make, put } from "./xml";

export function Notes({ s }: { s: Slides }) {
  const { deck, slide } = s;
  const [start, setStart] = useState<Start | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const id = slide?.id;
  useEffect(() => setStart(null), [id]);
  if (!slide) return null;
  const part = notesOf(deck, slide.path);
  const shape = part && notesShape(deck, part);
  const body = shape ? bodyOf(shape) : null;
  const scene = part ? sceneOf(deck, part) : null;
  const look = shape && scene ? { ...lookOf(shape, scene), plain: true } : null;
  const begin = (start: Start) => {
    s.select([]);
    setStart(start);
  };
  /** The first letter makes the notes, in the same step. */
  const first = (words: string) => {
    if (!words) return;
    s.edit(() => {
      const made = s.needNotes();
      if (!made) return;
      const p = at(bodyOf(notesShape(deck, made)!), "p")!;
      const r = make(p, A, "r");
      const t = make(p, A, "t");
      t.textContent = clean(words);
      r.append(make(p, A, "rPr", { lang: "en-US" }), t);
      put(p, r);
      deck.touch(made);
    });
    setStart({ typed: "" });
  };
  return (
    <div ref={pane} role="region" aria-label="Speaker notes" className="bbmd-slide-notes" onBlur={(event) => {
      // Not for a menu or a tool: they are for the text here.
      const to = event.relatedTarget as Element | null;
      if (to && !pane.current!.contains(to) && !to.closest(".bbmd-slide-bars, .bbmd-popup, .bbmd-dialog")) setStart(null);
    }}>
      {body && look && scene ? (
        start ? (
          <Suspense>
            <TextEdit key={`${slide.id} ${part}`} deck={deck} scene={scene} body={body} look={look} label="Speaker notes" className="bbmd-slide-note-text" start={start} onReady={s.setHandle} onSelection={s.looked} onType={s.typed} onUndo={(redo) => (redo ? s.redo() : s.undo())} onDone={() => { setStart(null); pane.current?.querySelector<HTMLElement>("[tabindex]")?.focus(); }} />
          </Suspense>
        ) : (
          <div tabIndex={0} role="textbox" aria-multiline aria-label="Speaker notes" className="bbmd-slide-note-text" onPointerEnter={() => void loadTextEdit()}
            onPointerDown={(event) => { event.preventDefault(); begin({ x: event.clientX, y: event.clientY }); }}
            onKeyDown={(event) => {
              if (event.metaKey || event.ctrlKey || (event.key !== "Enter" && event.key.length !== 1)) return;
              event.preventDefault();
              event.stopPropagation();
              begin({ typed: event.key === "Enter" ? "" : event.key });
            }}
          >
            {plainText(body) ? <Paragraphs body={body} look={look} revision={deck.revision(part!)} /> : <p className="bbmd-slide-note-empty">Add speaker notes</p>}
          </div>
        )
      ) : (
        <textarea aria-label="Speaker notes" placeholder="Add speaker notes" value="" className="bbmd-slide-note-text" onFocus={() => { s.select([]); void loadTextEdit(); }} onChange={(event) => first(event.target.value)} onKeyDown={(event) => event.key !== "Escape" && !event.metaKey && !event.ctrlKey && event.stopPropagation()} />
      )}
    </div>
  );
}
