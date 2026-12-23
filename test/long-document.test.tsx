// A long document gets the class that lets the browser skip blocks away from the screen,
// and the caret stays put while the skipped blocks around it get their real heights.
import { cleanup, render } from "@testing-library/react";
import type { EditorView } from "@tiptap/pm/view";
import { createRef, type MutableRefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CaretHold } from "../editor/hold-caret";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";

afterEach(cleanup);

describe("the long document class", () => {
  const open = (blocks: number) => {
    const text = Array.from({ length: blocks }, (_, i) => `Block ${i}`).join("\n\n") + "\n";
    const opened = openDocument(text);
    if (!opened.ok) throw new Error("gated");
    const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
    const view = render(<RichEditor text={text} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
    return view.getByLabelText("Document").classList;
  };

  it("is only on long documents", () => {
    expect(open(20).contains("bbmd-long")).toBe(false);
    cleanup();
    expect(open(1500).contains("bbmd-long")).toBe(true);
  });
});

describe("the caret after a jump", () => {
  let frames: FrameRequestCallback[] = [];
  let scroller: HTMLElement;
  let dom: HTMLElement;
  /** Where the caret is on the page; its place on the screen is this minus the scroll. */
  let caret = 0;
  let selection = { head: 5 };
  const view = () =>
    ({ dom, isDestroyed: false, state: { get selection() { return selection; } }, coordsAtPos: () => ({ top: caret - scroller.scrollTop }) }) as unknown as EditorView;
  const frame = () => {
    const due = frames;
    frames = [];
    for (const run of due) run(0);
  };

  beforeEach(() => {
    frames = [];
    vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => frames.push(run));
    vi.stubGlobal("cancelAnimationFrame", () => (frames = []));
    scroller = document.createElement("div");
    scroller.style.overflowY = "auto";
    dom = document.createElement("div");
    scroller.append(dom);
    document.body.append(scroller);
    caret = 10_700;
    selection = { head: 5 };
    scroller.scrollTop = 10_000;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    scroller.remove();
  });

  it("stays at the same place on the screen while blocks above it grow, then lets go", () => {
    new CaretHold().start(view());
    frame();
    caret += 2500;
    frame();
    expect(caret - scroller.scrollTop).toBe(700);
    caret -= 40;
    frame();
    expect(caret - scroller.scrollTop).toBe(700);
    for (let i = 0; i < 10; i++) frame();
    expect(frames).toHaveLength(0);
    caret += 300;
    expect(caret - scroller.scrollTop).toBe(1000);
  });

  it("is left alone once the user scrolls or the caret moves on", () => {
    const hold = new CaretHold();
    hold.start(view());
    frame();
    scroller.dispatchEvent(new Event("wheel"));
    caret += 2500;
    frame();
    expect(scroller.scrollTop).toBe(10_000);

    hold.start(view());
    frame();
    selection = { head: 9 };
    caret += 2500;
    frame();
    expect(scroller.scrollTop).toBe(10_000);
    expect(frames).toHaveLength(0);
  });

  it("does not follow a height that keeps changing for ever", () => {
    new CaretHold().start(view());
    let count = 0;
    while (frames.length && count < 100) {
      frame();
      caret += 10;
      count++;
    }
    expect(count).toBeLessThan(20);
  });
});
