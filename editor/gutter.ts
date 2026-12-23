// The "+" gutter beside the block under the pointer.
// Mouse moves come far more often than frames, and each lookup is a hit test plus
// layout reads, so the tracker measures at most once per animation frame, and not
// at all while the pointer stays inside the block it found last.
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";

/** Where the "+" sits, relative to the container, and where a new block goes. */
export interface GutterSpot {
  top: number;
  left: number;
  after: number;
}

interface Found {
  doc: PMNode;
  width: number;
  height: number;
  /** The block's top and bottom, relative to the container. */
  top: number;
  bottom: number;
}

export class GutterTracker {
  private frame: number | null = null;
  private clientY = 0;
  private found: Found | null = null;

  constructor(
    private readonly editor: Editor,
    private readonly container: () => HTMLElement | null,
    private readonly onSpot: (spot: GutterSpot) => void,
  ) {}

  move(clientY: number) {
    this.clientY = clientY;
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.measure();
    });
  }

  /** The pointer left: drop a pending measure, and forget the block so coming back shows the "+" again. */
  leave() {
    this.dispose();
    this.found = null;
  }

  dispose() {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  private measure() {
    if (this.editor.isDestroyed) return;
    const box = this.container()?.getBoundingClientRect();
    if (!box) return;
    const view = this.editor.view;
    const doc = view.state.doc;
    // Positions relative to the container survive scrolling; an edit or a resize can move blocks.
    const y = this.clientY - box.top;
    const found = this.found;
    if (found && found.doc === doc && found.width === box.width && found.height === box.height && y >= found.top && y < found.bottom) return;
    const dom = view.dom.getBoundingClientRect();
    const hit = view.posAtCoords({ left: dom.left + 4, top: this.clientY });
    if (!hit) return;
    const $pos = doc.resolve(hit.pos);
    if ($pos.depth < 1) return;
    const start = $pos.before(1);
    const node = doc.nodeAt(start);
    const element = view.nodeDOM(start);
    if (!node || !(element instanceof HTMLElement)) return;
    const rect = element.getBoundingClientRect();
    const top = rect.top - box.top;
    this.found = { doc, width: box.width, height: box.height, top, bottom: rect.bottom - box.top };
    this.onSpot({ top, left: dom.left - box.left - 32, after: start + node.nodeSize });
  }
}
