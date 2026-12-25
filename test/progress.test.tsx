// "7 of 12 done" under headings, and the highlight on a box an agent ticks.
import { act, cleanup, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef, type MutableRefObject } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TICKED_MS } from "../editor/progress";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";

Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
Element.prototype.scrollIntoView = vi.fn();
afterEach(cleanup);

const wait = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));

async function mount(text: string, compact = false) {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error("gated");
  const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
  const onDirty = vi.fn();
  const view = render(<RichEditor text={text} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={onDirty} onOpenLink={() => {}} compact={compact} />);
  const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  await wait(20);
  const all = (selector: string) => Array.from(editor.view.dom.querySelectorAll<HTMLElement>(selector));
  return {
    editor,
    writer: writer.current!,
    onDirty,
    bars: () => all("h1, h2, h3").map((heading) => `${heading.textContent}: ${heading.dataset.progress ?? "-"}`),
    ticked: () => all(".bbmd-ticked").map((line) => line.textContent),
    tick: (index: number) => act(() => all('li[data-checked] input[type="checkbox"]')[index]!.click()),
  };
}

const PLAN = `- [ ] above any heading

# Plan

- [x] first
- [ ] second
  - [x] inner

## Phase 1

> - [x] quoted

- [ ] a
- plain
- [ ] b

### Details

- [x] c

<h2>Raw</h2>

- [x] below the raw one

## Phase 2

Only text.
`;

describe("the bar under a heading", () => {
  it("counts the boxes up to the next heading of its level", async () => {
    const s = await mount(PLAN);
    expect(s.bars()).toEqual(["Plan: 5 of 8 done", "Phase 1: 2 of 4 done", "Details: 1 of 1 done", "Phase 2: -"]);
    expect(s.editor.view.dom.querySelector("h1")!.style.getPropertyValue("--bbmd-done")).toBe("0.625");
    expect([await s.writer.textForSave!(), s.onDirty.mock.calls.length]).toEqual([expect.objectContaining({ text: PLAN, proven: true }), 0]);
  });

  it("follows what the user does", async () => {
    const s = await mount("# Plan\n\n- [ ] a\n- [ ] b\n\nText\n");
    s.tick(0);
    expect([s.bars(), s.ticked()]).toEqual([["Plan: 1 of 2 done"], []]);
    act(() => void s.editor.commands.insertContentAt(3, "x"));
    expect(s.bars()).toEqual(["Plxan: 1 of 2 done"]);
    act(() => void s.editor.commands.undo());
    act(() => void s.editor.commands.undo());
    expect(s.bars()[0]).toMatch(/: 0 of 2 done$/);
    // A new heading takes the boxes below it.
    act(() => void s.editor.commands.insertContentAt(s.editor.state.doc.firstChild!.nodeSize, "<h2>New</h2>"));
    expect(s.bars()).toEqual(["Plan: 0 of 2 done", "New: 0 of 2 done"]);
    act(() => void s.editor.chain().setTextSelection(2).setParagraph().run());
    expect(s.bars()).toEqual(["New: 0 of 2 done"]);
  });
});

describe("the highlight on a box an agent ticks", () => {
  const text = "# Plan\n\n- [ ] write the parser\n  - [ ] inner step\n- [ ] add some tests\n- [x] was done\n\nText.\n\n## Later\n\n- [ ] ship the release\n";
  const next = text.replace("[ ] write", "[x] write").replace("[ ] ship the release", "[x] ship the release (in abc123)").replace("- [x] was done\n", "- [x] was done\n- [x] came ticked, something new\n");

  it.each([false, true])("is on just those lines, and goes (card: %s)", async (compact) => {
    const s = await mount(text, compact);
    act(() => void s.writer.applyExternal(next, "outside"));
    expect(s.ticked()).toEqual(["write the parser", "ship the release (in abc123)"]);
    expect(s.bars()).toEqual(["Plan: 4 of 6 done", "Later: 1 of 1 done"]);
    // Written on: what is lit stays so, with the new one.
    await wait(300);
    act(() => void s.writer.applyExternal(next.replace("[ ] inner", "[x] inner"), "outside"));
    expect(s.ticked()).toEqual(["write the parser", "inner step", "ship the release (in abc123)"]);
    await wait(TICKED_MS + 100);
    expect(s.ticked()).toEqual([]);
    expect(s.onDirty).not.toHaveBeenCalled();
  });

  it("isn't for the user's own saves, older versions, or boxes that are opened", async () => {
    for (const how of [undefined, "chosen"] as const) {
      const s = await mount(text);
      act(() => void s.writer.applyExternal(next, how));
      expect([s.bars()[1], s.ticked()]).toEqual(["Later: 1 of 1 done", []]);
      cleanup();
    }
    const s = await mount(next);
    act(() => void s.writer.applyExternal(text, "outside"));
    expect(s.ticked()).toEqual([]);
  });

  it("comes with a merge, too", async () => {
    const s = await mount(text);
    s.tick(2);
    act(() => void expect(s.writer.merge!(text, text.replace("[ ] ship", "[x] ship"))).toBe("merged"));
    expect([s.ticked(), s.bars()]).toEqual([["ship the release"], ["Plan: 3 of 5 done", "Later: 1 of 1 done"]]);
  });
});
