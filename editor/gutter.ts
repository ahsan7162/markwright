// The "+" and the handle beside the block under the pointer.
// Mouse moves come far more often than frames, and each lookup is a hit test plus
// layout reads, so the tracker measures at most once per animation frame, and not
// at all while the pointer stays inside the block it found last.
import type { Editor } from "@tiptap/core";
import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { blockAt, isList } from "./blocks";

/** Where the "+" sits, relative to the container, where a new block goes, and where the block of the handle starts. */
export interface GutterSpot {
  top: number;
  left: number;
  after: number;
  block: number;
}

/** What is in the document at this height, whatever the pointer is beside. Null outside of it, and between two blocks or items. */
export function posAtHeight(view: EditorView, clientY: number): ResolvedPos | null {
  const { left, right } = view.dom.getBoundingClientRect();
  const look = (x: number): ResolvedPos | null => {
    const hit = view.posAtCoords({ left: x, top: clientY });
    const $pos = hit && view.state.doc.resolve(hit.pos);
    if (!$pos || $pos.depth) return $pos;
    return hit.inside < 0 ? null : view.state.doc.resolve(hit.inside); // a divider, or HTML
  };
  const $pos = look(left + 4);
  if (!isList($pos?.node(1))) return $pos;
  // Items inside others start further right, but all end there.
  const $item = look(right - 4);
  return $item && !isList($item.parent) ? $item : null;
}

/** The element of the block's own line: of an item, without the items inside it. */
export function lineOf(view: EditorView, block: number): HTMLElement | null {
  const node = view.state.doc.nodeAt(block);
  const element = view.nodeDOM(node?.type.name === "listItem" || node?.type.name === "taskItem" ? block + 1 : block);
  return element instanceof HTMLElement ? element : null;
}

interface Found {
  doc: PMNode;
  width: number;
  height: number;
  /** The top and bottom of the part of the block that was pointed at, relative to the container. */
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
    const $pos = posAtHeight(view, this.clientY);
    if (!$pos) return;
    const block = blockAt($pos);
    const start = $pos.depth ? $pos.before(1) : block;
    const line = lineOf(view, block);
    // An item can go on below the items inside it.
    const part = block === start || $pos.depth <= doc.resolve(block).depth + 1 ? line : view.nodeDOM($pos.before(doc.resolve(block).depth + 2));
    if (!line || !(part instanceof HTMLElement)) return;
    const rect = part.getBoundingClientRect();
    const top = (part === line ? rect : line.getBoundingClientRect()).top - box.top;
    this.found = { doc, width: box.width, height: box.height, top: rect.top - box.top, bottom: rect.bottom - box.top };
    this.onSpot({ top, left: view.dom.getBoundingClientRect().left - box.left - 46, after: start + doc.nodeAt(start)!.nodeSize, block });
  }
}
