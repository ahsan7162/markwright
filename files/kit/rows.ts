// Which rows of a long list are on screen. Only those are drawn.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

/** Browsers cut an element off at about 33 million pixels. A longer list gets this height, and is moved under it. */
const TALLEST = 15_000_000;
/** Drawn above and below what is on screen. */
const AROUND = 6;

export interface RowWindow {
  first: number;
  /** Not drawn any more. */
  last: number;
  /** The height of the list's element. */
  height: number;
  /** Where a row goes in it. */
  top(row: number): number;
  /** Scrolls no further than it has to. `middle`: a row that was out of sight goes to the middle. */
  reveal(row: number, middle?: boolean): void;
  /** Rows that fit on the screen. */
  page: number;
  onScroll(): void;
}

/** `head`: the height of what stays at the top of the list. */
export function useRows(scroller: RefObject<HTMLElement | null>, count: number, row: number, head = 0): RowWindow {
  const all = count * row;
  const height = Math.min(all, TALLEST);
  const [view, setView] = useState(600);
  /** `top`: how far the list is scrolled. `bar`: how far its element is, which is less for a very long one. */
  const [at, setAt] = useState({ top: 0, bar: 0 });
  const now = useRef(at);
  const room = Math.max(row, view - head);
  const most = { top: Math.max(0, all - room), bar: Math.max(0, height - room) };
  const facts = useRef({ most, room, row, count });
  facts.current = { most, room, row, count };

  useLayoutEffect(() => {
    const element = scroller.current!;
    const measure = () => setView(element.clientHeight || 600);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(measure);
    seen.observe(element);
    return () => seen.disconnect();
  }, [scroller]);

  const onScroll = useCallback(() => {
    const bar = scroller.current!.scrollTop;
    const { most, room } = facts.current;
    const by = bar - now.current.bar;
    if (!by) return;
    let top = bar;
    if (most.top > most.bar) {
      // A turn of the wheel goes as far as anywhere else, and the scroll bar to its part of the list.
      top = bar <= 0 ? 0 : bar >= most.bar - 1 ? most.top : Math.abs(by) < 2 * room ? Math.min(most.top, Math.max(0, now.current.top + by)) : (bar / most.bar) * most.top;
    }
    now.current = { top, bar };
    flushSync(() => setAt(now.current)); // or the list is empty for a moment
  }, [scroller]);

  const reveal = useCallback((which: number, middle = false) => {
    const { most, room, row } = facts.current;
    const [start, end] = [which * row, (which + 1) * row];
    let { top } = now.current;
    if (start >= top && end <= top + room) return;
    top = Math.max(0, Math.min(most.top, middle ? start - room / 2 : start < top ? start : end - room));
    const bar = most.top > most.bar ? (top / most.top) * most.bar : top;
    scroller.current!.scrollTop = bar;
    now.current = { top, bar: most.top > most.bar ? scroller.current!.scrollTop : top };
    setAt(now.current);
  }, [scroller]);

  // The list got shorter: the browser has moved it already.
  useEffect(() => {
    if (now.current.top > most.top) {
      now.current = { top: most.top, bar: most.bar };
      setAt(now.current);
    }
  }, [most.top, most.bar]);

  const top = Math.min(at.top, most.top);
  const first = Math.max(0, Math.floor(top / row) - AROUND);
  return {
    first,
    last: Math.min(count, Math.ceil((top + room) / row) + AROUND),
    height,
    top: (which) => which * row - (at.top - at.bar),
    reveal,
    page: Math.max(1, Math.floor(room / row) - 1),
    onScroll,
  };
}
