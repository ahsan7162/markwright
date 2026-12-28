// Dragging a block by its handle. Not with the browser's own drag and drop: that drops nothing in the
// margin, where the handle is, and would put a block in the middle of a table.
import type { EditorView } from "@tiptap/pm/view";
import { neighborAt, placeBeside } from "./blocks";
import { lineOf, posAtHeight } from "./gutter";

/** Where the block would go, relative to the container. */
export interface DropLine {
  top: number;
  left: number;
  width: number;
}

/** A press that moves less is a click. */
const SLACK = 4;
/** This near to the top or bottom, the page scrolls. */
const EDGE = 48;

function scrollerOf(element: HTMLElement): Element | null {
  for (let at = element.parentElement; at; at = at.parentElement) if (/auto|scroll/.test(getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight) return at;
  return null;
}

export function dragBlock(
  view: EditorView,
  from: number,
  { container, bar, press }: { container: HTMLElement; /** What covers the top of the page. */ bar: HTMLElement; press: PointerEvent },
  on: { start(): void; line(line: DropLine | null): void; /** Also after a click. `to`: where it was dropped. Null: nowhere. */ end(to: number | null): void },
) {
  const { doc } = view.state;
  const handle = press.target as Element;
  let y = press.clientY;
  let moving = false;
  let frame = 0;
  let to: number | null = null;
  let scroller: Element | null | undefined;

  /** Another program wrote the file meanwhile: the block may be gone. */
  const changed = () => view.isDestroyed || view.state.doc !== doc;

  const look = () => {
    frame = 0;
    if (changed()) return stop(null);
    if (scroller === undefined) scroller = scrollerOf(container);
    const page = scroller?.getBoundingClientRect();
    const [top, bottom] = [Math.max(page?.top ?? 0, bar.getBoundingClientRect().bottom), Math.min(page?.bottom ?? innerHeight, innerHeight)];
    const before = scroller?.scrollTop;
    if (scroller && y < top + EDGE) scroller.scrollTop -= Math.min(EDGE, top + EDGE - y) / 3;
    else if (scroller && y > bottom - EDGE) scroller.scrollTop += Math.min(EDGE, y - bottom + EDGE) / 3;
    const $at = posAtHeight(view, Math.min(bottom - 1, Math.max(top + 1, y)));
    if ($at) {
      const near = neighborAt($at, from);
      const line = lineOf(view, near)?.getBoundingClientRect();
      if (line) {
        const inside = doc.resolve(near).depth + 1;
        to = placeBeside(doc, from, near, y > (line.top + line.bottom) / 2, $at.depth > inside && $at.index(inside) > 1);
        on.line(to === null ? null : lineAt(to));
      }
    }
    if (scroller?.scrollTop !== before) frame = requestAnimationFrame(look);
  };

  function lineAt(place: number): DropLine | null {
    const { nodeBefore, nodeAfter } = doc.resolve(place);
    const [above, below] = [nodeBefore && view.nodeDOM(place - nodeBefore.nodeSize), nodeAfter && view.nodeDOM(place)].map((dom) => (dom instanceof HTMLElement ? dom.getBoundingClientRect() : null));
    const box = container.getBoundingClientRect();
    const beside = below ?? above;
    if (!beside) return null;
    return { top: (above && below ? (above.bottom + below.top) / 2 : below ? below.top : above!.bottom) - box.top, left: beside.left - box.left, width: beside.width };
  }

  const soon = () => void (frame ||= requestAnimationFrame(look));
  const move = (event: PointerEvent) => {
    y = event.clientY;
    if (!moving && Math.hypot(event.clientX - press.clientX, y - press.clientY) < SLACK) return;
    if (!moving) {
      moving = true;
      on.start();
    }
    soon();
  };
  const drop = () => {
    if (moving && frame) look(); // where the pointer is now
    stop(to);
  };
  const cancel = () => stop(null);
  const key = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  };

  let done = false;
  function stop(place: number | null) {
    if (done) return;
    done = true;
    cancelAnimationFrame(frame);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", drop);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("scroll", soonWhenMoving, true);
    on.end(changed() ? null : place);
  }
  const soonWhenMoving = () => void (moving && soon());

  handle.setPointerCapture?.(press.pointerId); // also over a frame, such as a preview beside the document
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", drop);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
  window.addEventListener("scroll", soonWhenMoving, true);
  return cancel;
}
