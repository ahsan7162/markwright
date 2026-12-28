// The headings of the document, beside it: where you are, a way to each, and to move a section with all in it.
import type { Editor } from "@tiptap/core";
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent } from "react";
import { blockStep, moveRange } from "./blocks";
import { scrollerOf } from "./hold-caret";
import { Icon } from "./icons";
import { sectionsOf, type Section } from "./sections";

/** Not at each letter. */
const SOON_MS = 150;

/** Move a section before the heading at `to`, or to the end. */
export function moveSection(editor: Editor, section: Section, to: number) {
  if (to >= section.at && to <= section.end) return;
  editor.view.dispatch(moveRange(blockStep(editor.state.tr), section.at, section.end, to));
}

export function Outline(props: { editor: Editor; floating: boolean; top: number; onClose(): void }) {
  const { editor } = props;
  const [sections, setSections] = useState(() => sectionsOf(editor.state.doc));
  const [here, setHere] = useState(-1);
  const [drop, setDrop] = useState<number | null>(null);
  const dragged = useRef<Section | null>(null);
  const list = useRef<HTMLElement>(null);
  const mark = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    const look = () => {
      frame = 0;
      if (editor.isDestroyed) return;
      const now = sectionsOf(editor.state.doc);
      // The last one above the first line on screen.
      let [low, high] = [0, now.length];
      while (low < high) {
        const middle = (low + high) >> 1;
        const heading = editor.view.nodeDOM(now[middle]!.at);
        // One in a folded section has no place: the one it is in has.
        const shown = heading instanceof HTMLElement ? heading.getBoundingClientRect() : null;
        if (shown && shown.top <= (list.current?.parentElement?.getBoundingClientRect().top ?? 0) + 24) low = middle + 1;
        else high = middle;
      }
      // At the start, the first one is below the space above the text. At the end, the one gone to can't come to the top: the caret is in it.
      const page = scrollerOf(editor.view.dom);
      const isEnd = page && page.scrollTop + page.clientHeight >= page.scrollHeight - 2;
      const isStart = page && page.scrollTop < 2;
      setHere(Math.max(low, isStart ? 1 : 0, isEnd ? now.filter(({ at }) => at < editor.state.selection.from).length : 0) - 1);
    };
    const soon = () => void (frame ||= requestAnimationFrame(look));
    const read = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        setSections(sectionsOf(editor.state.doc));
        look();
      }, SOON_MS);
    };
    look();
    editor.on("update", read);
    window.addEventListener("scroll", soon, true);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      editor.off("update", read);
      window.removeEventListener("scroll", soon, true);
    };
  }, [editor, props.top]);

  useEffect(() => {
    list.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
  }, [here]);
  useLayoutEffect(() => {
    const at = list.current!.querySelector<HTMLElement>("[aria-current]");
    const { style } = mark.current!;
    style.opacity = at ? "1" : "0";
    if (at) [style.translate, style.height] = [`0 ${at.offsetTop}px`, `${at.offsetHeight}px`];
  }, [here, sections]);

  const go = ({ at }: Section) => {
    editor.chain().setTextSelection(at + 1).run();
    const heading = editor.view.nodeDOM(at);
    if (heading instanceof HTMLElement) heading.scrollIntoView({ block: "start" });
    editor.view.dom.focus({ preventScroll: true });
    if (props.floating) props.onClose();
  };
  /** The place before or after the one the pointer is on. Null: not here. */
  const placeOf = (event: DragEvent, section: Section) => {
    const { top, bottom } = event.currentTarget.getBoundingClientRect();
    const to = event.clientY > (top + bottom) / 2 ? (sections[sections.indexOf(section) + 1]?.at ?? editor.state.doc.content.size) : section.at;
    return dragged.current && (to < dragged.current.at || to > dragged.current.end) ? to : null;
  };
  /** Before the one above on its level, or after the one below. */
  const step = (section: Section, up: boolean) => {
    const beside = sections.filter(({ level }) => level <= section.level);
    const index = beside.indexOf(section);
    const other = beside[index + (up ? -1 : 1)];
    if (!other || other.level !== section.level) return;
    moveSection(editor, section, up ? other.at : other.end);
    setSections(sectionsOf(editor.state.doc));
  };
  const top = Math.min(...sections.map(({ level }) => level));

  return (
    <nav ref={list} aria-label="Outline" className="bbmd-outline" data-floating={props.floating || undefined} style={{ maxHeight: `calc(100vh - ${props.top + 40}px)` }}>
      <span ref={mark} aria-hidden className="bbmd-outline-mark" />
      <div className="bbmd-outline-head">
        Outline
        <button type="button" aria-label="Close the outline" title="Close the outline" className="bbmd-tool bbmd-square" onClick={props.onClose}>
          <Icon name="close" />
        </button>
      </div>
      {sections.length ? null : <p className="px-2 text-xs text-muted-foreground">No headings yet.</p>}
      {sections.map((section, index) => (
        <button
          key={section.at}
          type="button"
          draggable={editor.isEditable}
          aria-current={index === here ? "location" : undefined}
          title={editor.isEditable ? "Drag, or press Alt and an arrow key, to move the section" : undefined}
          data-drop={drop === null ? undefined : drop === section.at ? "before" : index === sections.length - 1 && drop > section.at ? "after" : undefined}
          style={{ paddingLeft: 8 + (section.level - top) * 12 }}
          onClick={() => go(section)}
          onKeyDown={(event) => {
            if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown") || !editor.isEditable) return;
            event.preventDefault();
            step(section, event.key === "ArrowUp");
          }}
          onDragStart={(event) => {
            // The document may have changed since the list was made.
            dragged.current = sectionsOf(editor.state.doc)[index] ?? null;
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/x-bbmd-section", "");
          }}
          onDragOver={(event) => {
            const place = placeOf(event, section);
            if (place !== null) event.preventDefault();
            setDrop(place);
          }}
          onDragLeave={() => setDrop(null)}
          onDragEnd={() => {
            dragged.current = null;
            setDrop(null);
          }}
          onDrop={(event) => {
            event.preventDefault();
            const place = placeOf(event, section);
            if (place !== null && sections === sectionsOf(editor.state.doc)) {
              moveSection(editor, dragged.current!, place);
              setSections(sectionsOf(editor.state.doc));
            }
          }}
        >
          {section.text || "Untitled"}
        </button>
      ))}
    </nav>
  );
}
