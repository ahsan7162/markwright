// One mark in a list that slides to what is chosen, in place of a colour that jumps. The list is its frame:
// `.bbmd-glides` in editor.css. With "Reduce motion" it is simply there.
import { useLayoutEffect, useRef, type RefObject } from "react";

/** The first time, and after it was away, the mark begins where it belongs. */
export function glideTo(mark: HTMLElement, to: HTMLElement | null) {
  const { style } = mark;
  if (!to) return void (style.opacity = "0");
  const first = style.opacity !== "1";
  if (first) style.transition = "none";
  Object.assign(style, { translate: `${to.offsetLeft}px ${to.offsetTop}px`, width: `${to.offsetWidth}px`, height: `${to.offsetHeight}px`, opacity: "1" });
  if (first) requestAnimationFrame(() => (style.transition = ""));
}

/** The mark of a list, for what `chosen` finds in it. `when`: what makes it look again. */
export function useGlide(list: RefObject<HTMLElement | null>, chosen: string, when: readonly unknown[]) {
  const mark = useRef<HTMLSpanElement>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => void (mark.current && glideTo(mark.current, list.current!.querySelector<HTMLElement>(chosen))), when);
  return mark;
}
