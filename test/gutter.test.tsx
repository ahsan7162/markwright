// The "+" gutter looks up the block under the pointer at most once per frame, and
// not at all while the pointer stays inside the block it found last.
// 0.1.0 ran a hit test and three layout reads on every mousemove.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";
import { createRef, type MutableRefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createExtensions } from "../editor/extensions";
import { GutterTracker, type GutterSpot } from "../editor/gutter";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";

const TEXT = ["# Title", "First paragraph.", "Second paragraph.", "- one\n- two", "Last paragraph."].join("\n\n") + "\n";
const ROW = 20; // every top-level block is 20 px tall in the fake layout

// requestAnimationFrame under the test's control.
let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
function flushFrames() {
  const due = [...frames.values()];
  frames.clear();
  for (const callback of due) callback(0);
}
beforeEach(() => {
  frames = new Map();
  nextFrame = 1;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(nextFrame, callback);
    return nextFrame++;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

interface Layout {
  /** The container's top in client coordinates; change it to scroll. */
  top: number;
  height: number;
}

/** jsdom has no layout: stack the top-level blocks ROW px apart and hit-test by y. */
function fakeLayout(view: EditorView, container: HTMLElement): { layout: Layout; posAtCoords: ReturnType<typeof vi.fn>; rects: () => number } {
  const layout: Layout = { top: 0, height: 400 };
  let rects = 0;
  const original = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const rect = (top: number, left: number, width: number, height: number) => ({ top, left, width, height, bottom: top + height, right: left + width, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    if (this === container) return rect(layout.top, 0, 800, layout.height);
    if (this === view.dom) return rect(layout.top, 48, 700, layout.height);
    const index = Array.prototype.indexOf.call(view.dom.children, this);
    if (index >= 0) {
      rects++;
      return rect(layout.top + index * ROW, 48, 700, ROW);
    }
    return original.call(this);
  });
  const posAtCoords = vi.fn(({ top }: { left: number; top: number }) => {
    const index = Math.floor((top - layout.top) / ROW);
    let found: number | null = null;
    view.state.doc.forEach((_node, offset, at) => {
      if (at === index) found = offset + 1;
    });
    return found === null ? null : { pos: found, inside: -1 };
  });
  view.posAtCoords = posAtCoords as unknown as EditorView["posAtCoords"];
  return { layout, posAtCoords, rects: () => rects };
}

function setup() {
  const container = document.createElement("div");
  const element = document.createElement("div");
  container.append(element);
  document.body.append(container);
  const editor = new Editor({ element, extensions: createExtensions(), content: "" });
  editor.commands.setContent(TEXT, { contentType: "markdown" });
  const fake = fakeLayout(editor.view, container);
  const spots: GutterSpot[] = [];
  const tracker = new GutterTracker(editor, () => container, (spot) => spots.push(spot));
  /** Pointer at `row`, `offset` px into that block. */
  const moveTo = (row: number, offset = 5) => tracker.move(fake.layout.top + row * ROW + offset);
  const endOf = (row: number) => {
    let end = -1;
    editor.state.doc.forEach((node, offset, at) => {
      if (at === row) end = offset + node.nodeSize;
    });
    return end;
  };
  return { editor, tracker, spots, moveTo, endOf, ...fake, done: () => (editor.destroy(), container.remove()) };
}

describe("gutter tracker", () => {
  it("measures once per frame, however many moves arrive", () => {
    const { tracker, spots, moveTo, posAtCoords, rects, endOf, done } = setup();
    for (let index = 0; index < 50; index++) moveTo(index % 3, index % ROW);
    moveTo(2);
    expect(posAtCoords).not.toHaveBeenCalled();
    expect(frames.size).toBe(1);
    flushFrames();
    expect(posAtCoords).toHaveBeenCalledTimes(1);
    expect(rects()).toBe(1);
    expect(spots).toEqual([{ top: 2 * ROW, left: 48 - 46, after: endOf(2), block: endOf(1) }]);
    tracker.dispose();
    done();
  });

  it("skips the lookup while the pointer stays inside the block, also after a scroll", () => {
    const { spots, moveTo, posAtCoords, layout, endOf, done } = setup();
    for (const offset of [1, 7, 13, 19]) {
      moveTo(1, offset);
      flushFrames();
    }
    expect(posAtCoords).toHaveBeenCalledTimes(1);
    expect(spots).toHaveLength(1);
    layout.top = -300; // scrolled: the block moved with the container
    moveTo(1, 10);
    flushFrames();
    expect(posAtCoords).toHaveBeenCalledTimes(1);
    moveTo(4);
    flushFrames();
    expect(posAtCoords).toHaveBeenCalledTimes(2);
    expect(spots.at(-1)).toEqual({ top: 4 * ROW, left: 2, after: endOf(4), block: endOf(3) });
    done();
  });

  it("looks again after an edit or a resize", () => {
    const { editor, moveTo, posAtCoords, layout, done } = setup();
    moveTo(1);
    flushFrames();
    editor.commands.insertContentAt(2, "x");
    moveTo(1);
    flushFrames();
    expect(posAtCoords).toHaveBeenCalledTimes(2);
    moveTo(1);
    flushFrames();
    expect(posAtCoords).toHaveBeenCalledTimes(2);
    layout.height = 300; // a diagram toggled, an image loaded, the panel resized
    moveTo(1);
    flushFrames();
    expect(posAtCoords).toHaveBeenCalledTimes(3);
    done();
  });

  it("leaving drops the pending measure and forgets the block", () => {
    const { tracker, spots, moveTo, done } = setup();
    moveTo(1);
    flushFrames();
    expect(spots).toHaveLength(1);
    moveTo(2);
    tracker.leave();
    flushFrames();
    expect(spots).toHaveLength(1);
    moveTo(1); // back into the block it found before: report it again
    flushFrames();
    expect(spots).toHaveLength(2);
    done();
  });
});

describe("gutter in the editor", () => {
  // A hidden + is still in the page (removing it restyles a long page); only a shown one counts.
  const visiblePlus = (view: ReturnType<typeof render>) => view.queryByRole("button", { name: "Insert a block below" });
  const plusButton = (view: ReturnType<typeof render>) => view.getByRole("button", { name: "Insert a block below" });
  it("one lookup for a burst of mouse moves, and the + lands beside the block", async () => {
    const opened = openDocument(TEXT);
    if (!opened.ok) throw new Error("gated");
    const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
    const view = render(<RichEditor text={TEXT} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
    const dom = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
    const container = view.container.firstElementChild as HTMLElement;
    const { posAtCoords } = fakeLayout(dom.editor.view, container);
    const surface = dom.closest(".relative.mx-auto") as HTMLElement;
    for (let index = 0; index < 40; index++) fireEvent.mouseMove(surface, { clientY: 2 * ROW + (index % ROW) });
    expect(posAtCoords).not.toHaveBeenCalled();
    act(() => flushFrames());
    expect(posAtCoords).toHaveBeenCalledTimes(1);
    const plus = plusButton(view);
    expect(plus.style.top).toBe(`${2 * ROW}px`);
    for (let index = 0; index < 40; index++) fireEvent.mouseMove(surface, { clientY: 2 * ROW + (index % ROW) });
    act(() => flushFrames());
    expect(posAtCoords).toHaveBeenCalledTimes(1);
    fireEvent.mouseMove(surface, { clientY: 4 * ROW + 3 });
    fireEvent.mouseLeave(surface);
    act(() => flushFrames());
    expect(visiblePlus(view)).toBeNull();
    expect(posAtCoords).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(frames.size).toBe(0);
  });

  it("the + stays while the pointer moves onto it, and its click opens the insert menu", () => {
    const opened = openDocument(TEXT);
    if (!opened.ok) throw new Error("gated");
    const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
    const view = render(<RichEditor text={TEXT} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
    const dom = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
    const container = view.container.firstElementChild as HTMLElement;
    fakeLayout(dom.editor.view, container);
    const surface = dom.closest(".relative.mx-auto") as HTMLElement;
    fireEvent.mouseMove(surface, { clientY: 2 * ROW + 5 });
    act(() => flushFrames());
    const plus = plusButton(view);
    // The + is outside the surface: moving onto it leaves the surface (0.1.0 hid it here).
    fireEvent.mouseOut(surface, { relatedTarget: plus });
    act(() => flushFrames());
    expect(plusButton(view)).toBe(plus);
    // Back onto the text keeps it too.
    fireEvent.mouseOut(plus, { relatedTarget: dom });
    expect(plusButton(view)).toBe(plus);
    fireEvent.mouseOut(surface, { relatedTarget: plus });
    // jsdom has no scrollIntoView; the menu calls it on its selected item.
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: scrollIntoView, configurable: true });
    try {
      fireEvent.click(plus);
      expect(view.getByRole("listbox", { name: "Insert block" })).toBeTruthy();
      expect(visiblePlus(view)).toBe(plus);
      expect(plus.getAttribute("aria-expanded")).toBe("true"); // drawn as a ×, which closes the menu
      fireEvent.click(plus);
      expect(view.queryByRole("listbox", { name: "Insert block" })).toBeNull();
      expect(plus.isConnected).toBe(true);
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
    }
    view.unmount();
  });

  it("the + hides when the pointer leaves the surface or the + for somewhere else", () => {
    const opened = openDocument(TEXT);
    if (!opened.ok) throw new Error("gated");
    const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
    const view = render(<RichEditor text={TEXT} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
    const dom = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
    const container = view.container.firstElementChild as HTMLElement;
    fakeLayout(dom.editor.view, container);
    const surface = dom.closest(".relative.mx-auto") as HTMLElement;
    const show = () => {
      fireEvent.mouseMove(surface, { clientY: 2 * ROW + 5 });
      act(() => flushFrames());
      return plusButton(view);
    };
    const first = show();
    fireEvent.mouseOut(surface, { relatedTarget: document.body });
    expect(visiblePlus(view)).toBeNull();
    expect(first.isConnected && first.hidden).toBe(true); // hidden, not removed
    const plus = show(); // the same block again: leaving forgot it, so it shows
    expect(plus).toBe(first);
    fireEvent.mouseOut(surface, { relatedTarget: plus });
    fireEvent.mouseOut(plus, { relatedTarget: document.body });
    expect(visiblePlus(view)).toBeNull();
    view.unmount();
  });
});
