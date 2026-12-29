// The slides one after the other on the whole screen.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Tool } from "../../editor/Tool";
import type { Deck } from "./deck";
import { notesOf, notesShape } from "./ops";
import { revisionOf, SlideView } from "./SlideView";
import { bodyOf, plainText } from "./text";

const pad = (n: number) => String(n).padStart(2, "0");

/** `from`: the id of the slide to start with. `onClose` gets the one it ended with. */
export function Show({ deck, from, onClose, openLink }: { deck: Deck; from: string; onClose(id: string): void; openLink(to: string): void }) {
  const all = deck.slides();
  // Hidden slides are left out, but not the one the user starts with.
  const slides = useMemo(() => all.filter(({ id, path }) => id === from || !deck.isHidden(path)), [all, deck, from]);
  const [at, setAt] = useState(() => Math.max(0, slides.findIndex(({ id }) => id === from)));
  const [black, setBlack] = useState(false);
  const [notes, setNotes] = useState(false);
  const [near, setNear] = useState(false);
  const [room, setRoom] = useState({ w: innerWidth, h: innerHeight });
  const top = useRef<HTMLDivElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const close = useRef(() => {});
  close.current = () => onClose(slides[Math.min(at, slides.length - 1)]!.id);

  useLayoutEffect(() => {
    const [outer, inner] = [top.current!, screen.current!];
    outer.showPopover?.();
    inner.focus();
    let full = false;
    const changed = () => {
      if (document.fullscreenElement === inner) full = true;
      else if (full) close.current();
    };
    document.addEventListener("fullscreenchange", changed);
    // Where that isn't allowed, it fills the window.
    inner.requestFullscreen?.().catch(() => {});
    const seen = new ResizeObserver(() => setRoom({ w: inner.clientWidth, h: inner.clientHeight }));
    seen.observe(inner);
    return () => {
      seen.disconnect();
      document.removeEventListener("fullscreenchange", changed);
      if (document.fullscreenElement === inner) void document.exitFullscreen().catch(() => {});
    };
  }, []);

  const go = useCallback((to: number) => {
    setBlack(false);
    setAt(Math.max(0, Math.min(slides.length, to)));
  }, [slides]);
  const onKeyDown = (event: React.KeyboardEvent) => {
    const { key } = event;
    if (event.metaKey || event.ctrlKey) return;
    if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter", "n"].includes(key)) {
      if ((event.target as Element).closest("button") && (key === " " || key === "Enter")) return;
      go(at + 1);
    } else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace", "p"].includes(key)) go(at - 1);
    else if (key === "Home") go(0);
    else if (key === "End") go(slides.length - 1);
    else if (key === "b" || key === "B" || key === ".") setBlack(!black);
    else if (key === "s" || key === "S") setNotes(!notes);
    else if (key === "Escape") close.current();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  // The pointer and the buttons go away when they aren't used.
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(rest.current), []);
  const wake = () => {
    if (!near) setNear(true);
    clearTimeout(rest.current);
    rest.current = setTimeout(() => setNear(false), 2500);
  };

  const { width, height } = deck.size();
  const [W, H] = [width / 9525, height / 9525];
  const scale = Math.min(room.w / W, (room.h - (notes ? 150 : 0)) / H);
  const now = slides[at];
  const part = now && notesOf(deck, now.path);
  const words = part ? plainText(bodyOf(notesShape(deck, part) ?? deck.xml(part).documentElement)) : "";
  return (
    <div ref={top} popover="manual" className="bbmd-slide-full">
      <div ref={screen} tabIndex={-1} role="dialog" aria-label="Presentation" data-near={near || undefined} className="bbmd-slide-screen" onKeyDown={onKeyDown} onPointerMove={wake}
        onClick={(event) => {
          const target = event.target as Element;
          if (target.closest("[data-part]")) return;
          const to = target.closest("[data-to]")?.getAttribute("data-to");
          if (to?.startsWith("#")) {
            const next = slides.findIndex(({ path }) => path === to.slice(1));
            if (next >= 0) return go(next);
          } else if (to) return openLink(to);
          go(at + 1);
        }}
        onContextMenu={(event) => { event.preventDefault(); go(at - 1); }}
      >
        {black || !now ? <p className="bbmd-slide-over-text">{black ? "" : "That was the last slide. Esc goes back."}</p> : null}
        {/* The next one is there already, so it comes at once. */}
        {slides.slice(at, at + 2).map(({ id, path }, i) => (
          <div key={id} aria-hidden={i > 0 || black || undefined} className="bbmd-slide-one" style={{ width: W * scale, height: H * scale, visibility: i > 0 || black ? "hidden" : undefined }}>
            <div style={{ transform: `scale(${scale})`, transformOrigin: "0 0" }}><SlideView deck={deck} path={path} revision={revisionOf(deck, path)} number={all.findIndex((one) => one.id === id) + 1} /></div>
          </div>
        ))}
        <i aria-hidden className="bbmd-slide-progress" style={{ scale: `${Math.min(1, (at + 1) / slides.length)} 1` }} />
        {notes ? <div data-part className="bbmd-slide-said"><Clock /><p>{words || "No notes for this slide."}</p></div> : null}
        <div data-part role="toolbar" aria-label="Presentation" className="bbmd-slide-controls">
          <Tool icon="left-arrow" title="Back (←)" disabled={at === 0} run={() => go(at - 1)} />
          <span aria-live="polite">{Math.min(at + 1, slides.length)} / {slides.length}</span>
          <Tool icon="right-arrow" title="Next (→)" disabled={!now} run={() => go(at + 1)} />
          <Tool icon="notes" title="Notes and time (S)" active={notes} run={() => setNotes(!notes)} />
          <Tool icon="close" title="End (Esc)" run={() => close.current()} />
        </div>
      </div>
    </div>
  );
}
function Clock() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const tick = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(tick);
  }, []);
  return <time>{Math.floor(seconds / 60)}:{pad(seconds % 60)}</time>;
}
