// Keeps the caret where a jump put it, in a long document.
// The browser lays out blocks away from the screen only when they come near it, and until
// then their heights are estimates (see .bbmd-long in editor.css). After a jump (⌘↓, undo,
// a #heading link) the blocks around the caret get their real heights a frame later, which
// can push the caret off the screen. For those few frames, this scrolls the difference back.
import type { EditorView } from "@tiptap/pm/view";

/** Stop after this many frames with nothing moving, or this many in all. */
const STILL_FRAMES = 3;
const MAX_FRAMES = 12;
/** The user scrolling or clicking always wins. */
const USER_EVENTS = ["wheel", "touchstart", "pointerdown"] as const;

export function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
  }
  return null;
}

/** Call it when ProseMirror is about to scroll to the selection. */
export class CaretHold {
  private frame: number | null = null;
  private scroller: HTMLElement | null = null;

  start(view: EditorView) {
    this.stop();
    const scroller = (this.scroller ??= scrollerOf(view.dom));
    if (!scroller) return;
    for (const type of USER_EVENTS) scroller.addEventListener(type, this.stop, { passive: true });
    const { head } = view.state.selection;
    let wanted: number | null = null;
    let still = 0;
    let frames = 0;
    const step = () => {
      this.frame = null;
      if (view.isDestroyed || view.state.selection.head !== head) return this.stop();
      const top = view.coordsAtPos(head).top;
      // The first frame: ProseMirror has scrolled, and no height has changed yet.
      wanted ??= top;
      const moved = top - wanted;
      if (Math.abs(moved) >= 1) {
        scroller.scrollTop += moved;
        still = 0;
      } else still++;
      if (still > STILL_FRAMES || ++frames >= MAX_FRAMES) return this.stop();
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  readonly stop = () => {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    for (const type of USER_EVENTS) this.scroller?.removeEventListener(type, this.stop);
  };
}
