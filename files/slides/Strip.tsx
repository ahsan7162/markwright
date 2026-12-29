// The small slides, to go to one, and to add, copy, hide, move and delete them. Only those on the screen are drawn.
import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as Press } from "react";
import { useGlide } from "../../editor/glide";
import { Icon } from "../../editor/icons";
import { Drop } from "../kit/popup";
import type { Deck } from "./deck";
import { revisionOf, SmallSlide } from "./SlideView";
import type { Slides } from "./use-slides";

const GAP = 12;
/** Room for the number. */
const NUMBER = 26;

/** `flat`: at the bottom, from left to right. */
export function Strip({ s, flat, onMenu }: { s: Slides; flat: boolean; onMenu(at: { x: number; y: number }): void }) {
  const { deck, slides, chosen, slide } = s;
  const list = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ at: 0, length: 700, across: 180 });
  const [drop, setDrop] = useState<number | null>(null);
  const size = deck.size();
  const width = flat ? (64 * size.width) / size.height : Math.max(60, view.across - NUMBER - 14); // at the bottom all are as high as the strip
  const height = (width * size.height) / size.width;
  const step = (flat ? width + NUMBER : height) + GAP;

  useLayoutEffect(() => {
    const element = list.current!;
    const measure = () => setView((old) => ({ ...old, length: (flat ? element.clientWidth : element.clientHeight) || 700, across: element.clientWidth || 180 }));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(measure);
    seen.observe(element);
    return () => seen.disconnect();
  }, [flat]);
  // The slide that is being worked on is always in sight.
  useLayoutEffect(() => {
    const element = list.current!;
    const [at, room] = flat ? [element.scrollLeft, element.clientWidth] : [element.scrollTop, element.clientHeight];
    const from = s.index * step;
    const to = from < at ? from : from + step + GAP > at + room ? from + step + GAP - room : at;
    if (to !== at) element[flat ? "scrollLeft" : "scrollTop"] = to;
  }, [flat, s.index, step, slides.length]);

  const first = Math.max(0, Math.floor(view.at / step) - 1);
  const last = Math.min(slides.length, Math.ceil((view.at + view.length) / step) + 1);
  const mark = useGlide(list, "[aria-current]", [flat, slides, s.index, step, first, last]);
  const place = (i: number): CSSProperties => (flat ? { left: i * step + GAP, top: 8, width: width + NUMBER } : { top: i * step + GAP, left: 0, right: 0 });

  const choose = (id: string, event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => {
    if (event.shiftKey) {
      const [a, b] = [s.index, slides.findIndex((one) => one.id === id)].sort((x, y) => x - y) as [number, number];
      s.setChosen(slides.slice(a, b + 1).map((one) => one.id));
    } else if (event.metaKey || event.ctrlKey) {
      const next = chosen.includes(id) ? chosen.filter((one) => one !== id) : [...chosen, id];
      if (!next.length) return;
      if (id === slide?.id) s.goTo(next[0]!);
      s.setChosen(next);
    } else s.goTo(id);
  };
  const onPress = (event: Press, id: string) => {
    if (event.button !== 0) return;
    const element = list.current!;
    const many = event.shiftKey || event.metaKey || event.ctrlKey;
    const was = chosen.includes(id) && chosen.length > 1;
    if (!was || many) choose(id, event);
    if (many) return;
    const { clientX, clientY, pointerId } = event;
    let to: number | null = null;
    let roll = 0;
    let last_ = event.nativeEvent;
    const find = () => {
      const box = element.getBoundingClientRect();
      const at = flat ? last_.clientX - box.left + element.scrollLeft : last_.clientY - box.top + element.scrollTop;
      setDrop((to = Math.max(0, Math.min(slides.length, Math.round((at - GAP / 2) / step)))));
    };
    const edge = () => {
      const box = element.getBoundingClientRect();
      const [at, from, till] = flat ? [last_.clientX, box.left, box.right] : [last_.clientY, box.top, box.bottom];
      const by = at < from + 30 ? -10 : at > till - 30 ? 10 : 0;
      if (by) element[flat ? "scrollLeft" : "scrollTop"] += by;
      find();
      roll = requestAnimationFrame(edge);
    };
    const move = (next: PointerEvent) => {
      if (to === null && Math.hypot(next.clientX - clientX, next.clientY - clientY) < 5) return;
      last_ = next;
      if (to === null) {
        element.setPointerCapture?.(pointerId);
        find();
        roll = requestAnimationFrame(edge);
      }
    };
    const stop = () => {
      cancelAnimationFrame(roll);
      setDrop(null);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", stop);
      document.removeEventListener("keydown", key, true);
    };
    const up = () => {
      stop();
      if (to !== null) s.moveSlides(to);
      else if (was) s.goTo(id);
    };
    const key = (now: KeyboardEvent) => {
      if (now.key !== "Escape") return;
      now.preventDefault();
      now.stopPropagation();
      stop();
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", stop);
    document.addEventListener("keydown", key, true);
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    const { key, shiftKey } = event;
    const command = event.metaKey || event.ctrlKey;
    const by = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1, PageUp: -5, PageDown: 5, Home: -slides.length, End: slides.length }[key];
    if (by !== undefined && command) {
      // The chosen slides go one place on.
      const at = slides.map(({ id }, i) => (chosen.includes(id) ? i : -1)).filter((i) => i >= 0);
      if (at.length) s.moveSlides(by < 0 ? Math.max(0, at[0]! + by) : Math.min(slides.length, at[at.length - 1]! + 1 + by));
    } else if (by !== undefined) {
      const next = slides[Math.max(0, Math.min(slides.length - 1, s.index + by))];
      if (!next) return;
      const more = shiftKey ? [...new Set([...chosen, next.id])] : null;
      s.goTo(next.id);
      if (more) s.setChosen(more);
    } else if (command && key.toLowerCase() === "a") s.setChosen(slides.map(({ id }) => id));
    else if (command && key.toLowerCase() === "d") s.duplicateSlides();
    else if (key === "Delete" || key === "Backspace") s.removeSlides();
    else if (key === "Enter") s.addSlide();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div className="bbmd-slide-strip" data-flat={flat || undefined}>
      <div ref={list} tabIndex={0} role="listbox" aria-multiselectable aria-label="Slides" aria-orientation={flat ? "horizontal" : "vertical"} aria-activedescendant={slide && s.index >= first && s.index < last ? `slide-${slide.id}` : undefined} className="bbmd-slide-list bbmd-glides" onKeyDown={onKeyDown}
        onScroll={(event) => {
          const at = event.currentTarget[flat ? "scrollLeft" : "scrollTop"];
          setView((old) => ({ ...old, at }));
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          const id = (event.target as Element).closest("[data-id]")?.getAttribute("data-id");
          if (id && !chosen.includes(id)) s.goTo(id);
          const box = event.currentTarget.getBoundingClientRect();
          onMenu(event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : { x: box.left + 30, y: box.top + 30 });
        }}
      >
        <span ref={mark} aria-hidden className="bbmd-mark" />
        <div style={flat ? { width: slides.length * step + GAP, height: 1 } : { height: slides.length * step + GAP }} />
        {slides.slice(first, last).map(({ id, path }, i) => {
          const hidden = deck.isHidden(path);
          const number = first + i + 1;
          return (
            <div key={id} id={`slide-${id}`} data-id={id} role="option" aria-selected={chosen.includes(id)} aria-current={id === slide?.id || undefined} aria-label={`Slide ${number}${hidden ? ", hidden" : ""}`} aria-setsize={slides.length} aria-posinset={number} data-hidden={hidden || undefined} className="bbmd-slide-item" style={place(first + i)} onPointerDown={(event) => onPress(event, id)}>
              <span aria-hidden className="bbmd-slide-number">{number}{hidden ? <Icon name="hidden" /> : null}</span>
              <span className="bbmd-slide-thumb"><SmallSlide deck={deck} path={path} revision={revisionOf(deck, path)} width={width} number={number} /></span>
            </div>
          );
        })}
        {drop !== null ? <i className="bbmd-slide-drop" style={flat ? { left: drop * step + GAP / 2 - 1, top: 6, bottom: 6, width: 2 } : { top: drop * step + GAP / 2 - 1, left: NUMBER, right: 12, height: 2 }} /> : null}
      </div>
    </div>
  );
}

/** Drawn when it comes into sight: some files have a hundred layouts. */
function Layout({ deck, path, name, on, onPick }: { deck: Deck; path: string; name: string; on: boolean; onPick(): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [seen, setSeen] = useState(false);
  const { width, height } = deck.size();
  useLayoutEffect(() => {
    if (typeof IntersectionObserver === "undefined") return setSeen(true);
    const look = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      setSeen(true);
      look.disconnect();
    });
    look.observe(ref.current!);
    return () => look.disconnect();
  }, []);
  return (
    <button ref={ref} type="button" className="bbmd-slide-layout" aria-pressed={on} onClick={onPick}>
      <span className="bbmd-slide-thumb" style={{ height: (128 * height) / width }}>{seen ? <SmallSlide deck={deck} path={path} revision={revisionOf(deck, path)} width={128} mode="edit" /> : null}</span>
      <span>{name}</span>
    </button>
  );
}
export function LayoutDrop({ s, title, icon, text, now, onPick }: { s: Slides; title: string; icon?: "layout"; text?: string; now: string | null; onPick(path: string): void }) {
  return (
    <Drop title={title} icon={icon} text={text}>
      {(close) => (
        <div className="bbmd-slide-layouts">
          {s.deck.layouts().map(({ path, name }) => <Layout key={path} deck={s.deck} path={path} name={name} on={path === now} onPick={() => { close(); onPick(path); }} />)}
        </div>
      )}
    </Drop>
  );
}
