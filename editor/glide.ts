// One mark in a list that slides to what is chosen, in place of a colour that jumps. The list is its frame:
// `.bbmd-glides` in editor.css. With "Reduce motion" it is simply there.
import { useLayoutEffect, useRef, type RefObject } from "react";

/** The first time, and after it was away, the mark begins where it belongs. */
export function glideTo(mark: HTMLElement, to: HTMLElement | null) {
  const { style } = mark;
  if (!to) return void (style.opacity = "0");
  mark.toggleAttribute("data-danger", to.classList.contains("bbmd-danger"));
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

export interface Frame { left: number; top: number; width: number; height: number }
/** Two moves closer to each other than this are a key held down: the frame keeps up, and doesn't fly. */
const QUICK_MS = 90;

/**
 * The frame of the chosen cell flies to the next one. The real frame is there at once, and only hidden meanwhile
 * (`data-flying` on `box`), so nothing waits for it. `at`: where it is now, or null where it can't be followed.
 */
export function useFlyingFrame(box: RefObject<HTMLElement | null>, at: Frame | null, /** Something else than the cell changed, such as the sheet or its zoom. */ same: unknown) {
  const frame = useRef<HTMLElement>(null);
  const was = useRef<{ at: Frame | null; same: unknown; when: number }>({ at: null, same, when: 0 });
  useLayoutEffect(() => {
    const [old, now] = [was.current, performance.now()];
    if (old.same === same && old.at && at && old.at.left === at.left && old.at.top === at.top && old.at.width === at.width && old.at.height === at.height) return;
    was.current = { at, same, when: now };
    const [own, element] = [frame.current, box.current];
    if (!own?.animate || !element) return;
    for (const flight of own.getAnimations()) flight.cancel();
    if (!at || !old.at || old.same !== same || now - old.when < QUICK_MS || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const place = ({ left, top, width, height }: Frame) => ({ visibility: "visible", translate: `${left}px ${top}px`, width: `${width}px`, height: `${height}px` });
    element.dataset.flying = "";
    const landed = () => own.getAnimations().length || delete element.dataset.flying;
    own.animate([place(old.at), place(at)], { duration: 130, easing: "cubic-bezier(0.23, 1, 0.32, 1)" }).finished.then(landed, landed);
  });
  return frame;
}
