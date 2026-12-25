import { act, cleanup, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { createRef, type MutableRefObject } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";

afterEach(cleanup);
// jsdom has no layout: undo scrolls to the caret, and the arrows to a change.
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
const scrolled = vi.fn();
Element.prototype.scrollIntoView = scrolled;

async function mount(text: string) {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error("gated");
  const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
  const onDirty = vi.fn();
  const view = render(<RichEditor text={text} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={onDirty} onOpenLink={() => {}} />);
  const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
  const click = (name: string) => act(() => view.getByRole("button", { name }).click());
  return {
    view,
    editor,
    onDirty,
    outside: (next: string) => act(() => void expect(writer.current!.applyExternal(next, "outside")).toBe(true)),
    /** What a save would write. */
    text: async () => {
      const saved = await writer.current!.textForSave!();
      expect(saved.proven).toBe(true);
      expect(writer.current!.getText()).toBe(saved.text);
      return saved.text;
    },
    save: async () => writer.current!.saved((await writer.current!.textForSave!()).text),
    writer: () => writer.current!,
    /** Each change: what was there, and what is there now. */
    marks: () => {
      const dom = editor.view.dom;
      return [...Array.from(dom.querySelectorAll<HTMLElement>(".bbmd-change"))].map((box) => {
        const now: string[] = [];
        for (let next = box.nextElementSibling; next?.classList.contains("bbmd-new") && !next.classList.contains("bbmd-change"); next = next.nextElementSibling) now.push((next.matches("li[data-checked]") ? next.querySelector("div")! : next).textContent!);
        return `${box.querySelector(".bbmd-old")?.textContent ?? ""} > ${now.join(" + ")}`;
      });
    },
    bar: () => view.queryByRole("region", { name: "Changes from outside" })?.querySelector("[aria-live]")?.textContent ?? null,
    click,
    /** Keep or Undo on the change at `index`, in the document. */
    on: (index: number, name: "Keep" | "Undo") => act(() => Array.from(editor.view.dom.querySelectorAll<HTMLElement>(".bbmd-change"))[index]!.querySelector<HTMLElement>(`button[title^="${name === "Keep" ? "Keep" : "Put"}"]`)!.click()),
    type: (find: string, typed: string) => {
      let at = -1;
      editor.state.doc.descendants((node, pos) => void (at < 0 && node.isText && node.text!.includes(find) && (at = pos + node.text!.indexOf(find) + find.length)));
      act(() => editor.view.dispatch(editor.state.tr.insertText(typed, at)));
    },
  };
}

const A = "# Plan\nFirst  line.\n\n* one\n* two\n\n|a|b|\n|-|-|\n|1|2|\n\nLast 2 \\* 3.\n";

describe("changes from outside", () => {
  it("marks what is new, changed and removed, and nothing before that", async () => {
    const s = await mount(A);
    expect([s.bar(), s.marks()]).toEqual([null, []]);
    s.outside(A.replace("First  line.", "Other line.").replace("|1|2|", "|1|3|").replace("Last 2 \\* 3.\n", "New.\n\nLast 2 \\* 3.\n"));
    expect(s.marks()).toEqual(["First  line. > Other line.", "ab12 > ab13", " > New."]);
    expect(s.bar()).toBe("3 blocks changed outside Markwright");
    s.outside("# Plan\nOther line.\n");
    expect(s.marks()).toEqual(["First  line. > Other line.", "onetwoab12Last 2 * 3. > "]);
    expect(s.onDirty).not.toHaveBeenCalled();
    expect(scrolled).not.toHaveBeenCalled();
    s.view.unmount();
  });

  it("tells an edited paragraph from a new one beside it", async () => {
    const s = await mount("The old parser is slow on tables.\n\nWe ship on Friday.\n");
    s.outside("Read this first.\n\nThe new parser is fast on tables.\n\nMore on that below.\n\nWe ship on Friday.\n");
    expect(s.marks()).toEqual([" > Read this first.", "The old parser is slow on tables. > The new parser is fast on tables.", " > More on that below."]);
    s.on(1, "Undo");
    expect(await s.text()).toBe("Read this first.\n\nThe old parser is slow on tables.\n\nMore on that below.\n\nWe ship on Friday.\n");
    s.view.unmount();
  });

  it("undoes one change and leaves the rest of the new file alone", async () => {
    const s = await mount(A);
    const next = A.replace("First  line.", "Other   line.").replace("|1|2|", "| 1 | 3 |").replace("* two\n", "* two\n* three\n");
    s.outside(next);
    expect(s.marks()).toHaveLength(3);
    s.on(2, "Undo");
    expect(s.onDirty).toHaveBeenCalledTimes(1);
    expect(await s.text()).toBe(next.replace("| 1 | 3 |", "|1|2|"));
    s.on(1, "Undo");
    expect(await s.text()).toBe(A.replace("First  line.", "Other   line."));
    s.on(0, "Undo");
    expect([await s.text(), s.bar()]).toEqual([A, null]);
    act(() => void s.editor.commands.undo()); // ⌘Z takes back just the last one
    expect(await s.text()).toBe(A.replace("First  line.", "Other   line."));
    s.view.unmount();
  });

  it("keeps changes without writing anything", async () => {
    const s = await mount(A);
    const next = A.replace("First", "Second").replace("Last", "Final");
    s.outside(next);
    s.on(0, "Keep");
    expect(s.marks()).toEqual(["Last 2 * 3. > Final 2 * 3."]);
    s.click("Keep all");
    expect([s.bar(), s.marks(), await s.text()]).toEqual([null, [], next]);
    expect(s.onDirty).not.toHaveBeenCalled();
    s.view.unmount();
  });

  it("compares with the text before the first of several writes", async () => {
    const s = await mount(A);
    s.outside(A.replace("First", "Second"));
    s.outside(A.replace("First", "Third").replace("Last", "Final"));
    expect(s.marks()).toEqual(["First  line. > Third  line.", "Last 2 * 3. > Final 2 * 3."]);
    s.outside(A.replace("Last", "Final")); // the first change was taken back
    expect(s.marks()).toEqual(["Last 2 * 3. > Final 2 * 3."]);
    s.click("Undo all");
    expect(await s.text()).toBe(A);
    s.view.unmount();
  });

  it("marks one item of a list, also in a list inside it", async () => {
    const text = "- [ ] one\n- [ ] two\n  - [ ] inner\n  - [ ] other\n- [ ] three\n\n3. c\n4. d\n";
    const s = await mount(text);
    s.outside(text.replace("[ ] one", "[x] one").replace("[ ] inner", "[x] inner").replace("4. d", "4. e"));
    expect(s.marks()).toEqual(["one > one", "inner > inner", "d > e"]);
    s.on(1, "Undo");
    expect(await s.text()).toBe(text.replace("[ ] one", "[x] one").replace("4. d", "4. e"));
    s.click("Undo all");
    expect(await s.text()).toBe(text);
    s.view.unmount();
  });

  it("never blames or undoes the user's own edits", async () => {
    const s = await mount(A);
    s.type("one", " mine");
    act(() => void s.editor.commands.insertContentAt(s.editor.state.doc.content.size, { type: "paragraph" })); // an empty line, which the file doesn't get
    await s.save();
    const mine = await s.text();
    s.outside(mine.replace("First", "Second"));
    expect(s.marks()).toEqual(["First  line. > Second  line."]);
    s.type("Second", " and more");
    s.type("two", " mine, too");
    expect(s.marks()).toEqual(["First  line. > Second and more  line."]);
    act(() => void s.editor.commands.undo());
    act(() => void s.editor.commands.undo());
    s.type("two", " mine, too");
    const { from } = { from: s.editor.view.posAtDOM(s.editor.view.dom.querySelector("p.bbmd-new")!, 0) - 1 };
    act(() => void s.editor.commands.insertContentAt(from, { type: "paragraph", content: [{ type: "text", text: "Above" }] }));
    act(() => void s.editor.commands.insertContentAt(from + 7 + "Second  line.".length + 2, { type: "paragraph", content: [{ type: "text", text: "Below" }] }));
    expect(s.marks()).toEqual(["First  line. > Second  line."]);
    s.click("Undo all");
    expect(await s.text()).toBe(mine.replace("# Plan\nFirst  line.", "# Plan\nAbove\n\nFirst  line.\n\nBelow").replace("two", "two mine, too"));
    s.view.unmount();
  });

  it("lets go of a change whose edges the user takes away", async () => {
    const s = await mount("One.\n\nTwo.\n\nThree.\n");
    s.outside("One.\n\nTwo!\n\nThree.\n");
    act(() => s.editor.view.dispatch(s.editor.state.tr.join(6))); // Backspace at its start
    expect([s.marks(), await s.text()]).toEqual([[], "One.Two!\n\nThree.\n"]);
    s.outside("One.Two!\n\nThree!\n");
    act(() => void s.editor.commands.setTextSelection(12));
    act(() => void s.editor.commands.toggleBlockquote()); // put in a quote, it is still the same change
    expect(s.bar()).toBe("1 block changed outside Markwright");
    s.click("Undo all");
    expect(await s.text()).toBe("One.Two!\n\nThree.\n");
    s.view.unmount();
  });

  it("doesn't mark what can't be seen, or the user's own text after Save anyway", async () => {
    const s = await mount(A);
    s.outside(A.replace(/\* (one|two)/g, "- $1").replace("|a|b|", "| a | b |"));
    expect(s.bar()).toBeNull();
    act(() => void s.writer().applyExternal("# Mine\n"));
    expect(s.bar()).toBeNull();
    s.view.unmount();
  });

  it("works from and to an empty file", async () => {
    const s = await mount("");
    s.outside("# New\n\nText.\n");
    expect(s.marks()).toEqual([" > New + Text."]);
    s.click("Undo all");
    expect(await s.text()).toBe("");
    s.outside("");
    s.view.unmount();
    const t = await mount("Text.\n");
    t.outside("");
    expect(t.marks()).toEqual(["Text. > "]);
    t.click("Undo all");
    expect(await t.text()).toBe("Text.\n");
    t.view.unmount();
  });

  it("brings back a link in another block with the line that says where it goes", async () => {
    const text = "See [the docs][docs] \\* now.\n\nOther.\n\n[docs]: https://example.com\n";
    const s = await mount(text);
    s.outside("See [the docs][docs] \\* now.\n\nOther, new.\n");
    act(() => s.editor.view.dispatch(s.editor.state.tr.setSelection(TextSelection.create(s.editor.state.doc, 3))));
    s.on(s.marks().length - 1, "Undo");
    expect(await s.text()).toBe(text.replace("Other.", "Other, new."));
    expect(s.marks()).toEqual(["Other. > Other, new."]);
    expect(s.editor.state.selection.from).toBe(3);
    act(() => void s.editor.commands.undo()); // one step
    expect(await s.text()).toBe("See [the docs][docs] \\* now.\n\nOther, new.\n");
    s.view.unmount();
  });

  it("goes from one change to the next without moving the caret", async () => {
    const s = await mount(A);
    s.outside(A.replace("First", "Second").replace("|1|2|", "|1|3|").replace("Last", "Final"));
    act(() => s.editor.view.dispatch(s.editor.state.tr.setSelection(TextSelection.create(s.editor.state.doc, 3))));
    s.click("Next change");
    expect([s.bar(), scrolled.mock.calls.length]).toEqual(["Change 1 of 3", 1]);
    s.click("Previous change");
    expect(s.bar()).toBe("Change 3 of 3");
    s.click("Next change");
    const bar = s.view.getByRole("region", { name: "Changes from outside" });
    act(() => Array.from(bar.querySelectorAll("button")).find((button) => button.textContent === "Undo")!.click());
    expect([s.bar(), s.marks()]).toEqual(["Change 1 of 2", ["ab12 > ab13", "Last 2 * 3. > Final 2 * 3."]]);
    expect(s.editor.state.selection.from).toBe(3);
    s.view.unmount();
  });

  it("shows removed text that can't be used", async () => {
    const s = await mount("Keep.\n\n- [ ] [link](https://example.com)\n- [ ] b\n");
    s.outside("Keep.\n");
    const old = s.editor.view.dom.querySelector(".bbmd-old")!;
    expect(old.querySelector("a, input")).toBeTruthy();
    expect(old.hasAttribute("inert")).toBe(true);
    expect(old.closest("[contenteditable]")!.getAttribute("contenteditable")).toBe("false");
    s.view.unmount();
  });

  describe("⌘Z", () => {
    const [undo, redo] = [(s: { editor: Editor }) => act(() => void s.editor.commands.undo()), (s: { editor: Editor }) => act(() => void s.editor.commands.redo())];
    /** Some time later: what comes now isn't part of what came before. */
    const later = () => {
      const now = Date.now() + 10_000;
      vi.spyOn(Date, "now").mockReturnValue(now);
    };
    afterEach(() => void vi.restoreAllMocks());

    it("takes back a change from outside as a step of its own", async () => {
      const s = await mount(A);
      s.type("Last", " but one");
      const mine = await s.text();
      s.outside(mine.replace("First", "Second"));
      s.type("Second", " and more"); // at once, right beside it
      expect(s.onDirty).toHaveBeenCalledTimes(2);
      undo(s);
      expect([await s.text(), s.marks()]).toEqual([mine.replace("First", "Second"), ["First  line. > Second  line."]]);
      s.onDirty.mockClear();
      undo(s);
      expect([await s.text(), s.marks(), s.bar()]).toEqual([mine, [], null]);
      expect(s.onDirty).toHaveBeenCalledTimes(1); // so it is saved
      undo(s);
      expect(await s.text()).toBe(A);
      redo(s);
      redo(s);
      expect([await s.text(), s.marks()]).toEqual([mine.replace("First", "Second"), ["First  line. > Second  line."]]);
      s.view.unmount();
    });

    it("writes the exact old text each way, also after Keep all and a save", async () => {
      const s = await mount(A);
      // Other markers, spaces and table lines than Markwright would write.
      const versions = [A, A.replace("* one\n* two", "+ one\n+ two\n+   three"), "# Plan\nFirst  line.\n\n+ one\n\n| a |b  |\n|---|:-:|\n|1|22|\n\nLast 2 \\* 3.\n", "__New__   text.\n\n***\n\n+ one\n"];
      for (const version of versions.slice(1)) {
        later();
        s.outside(version);
        s.click("Keep all");
        await s.save();
      }
      for (const [go, order] of [[undo, [2, 1, 0]], [redo, [1, 2, 3]], [undo, [2, 1, 0]]] as const)
        for (const i of order) {
          go(s);
          expect(await s.text()).toBe(versions[i]);
          await s.save();
        }
      s.view.unmount();
    });

    it("has the exact text of the last versions, also when each changed the same block", async () => {
      const version = (n: number) => `# Plan\n\n__v${n}__   text \\* ${n}.\n`;
      for (const keep of [true, false]) {
        const s = await mount(version(0));
        for (let n = 1; n <= 6; n += 1) {
          later();
          s.outside(version(n));
          if (keep) s.click("Keep all");
          await s.save();
        }
        for (const n of [5, 4, 3]) {
          undo(s);
          expect([keep, await s.text()]).toEqual([keep, version(n)]);
          await s.save();
        }
        s.view.unmount();
      }
    });

    it("shows the marks from before again, and leaves none on text that is back", async () => {
      const s = await mount("One.\n\nTwo.\n\nThree.\n\nFour.\n\nFive.\n");
      s.outside("One!\n\nTwo.\n\nThree.\n\nFour.\n\nFive.\n");
      later();
      s.outside("One!\n\nTwo!\n\nFour.\n\nFive!\n");
      expect(s.marks()).toEqual(["One. > One!", "Two. > Two!", "Three. > ", "Five. > Five!"]);
      undo(s);
      expect(s.marks()).toEqual(["One. > One!"]);
      redo(s);
      expect(s.marks()).toEqual(["One. > One!", "Two. > Two!", "Three. > ", "Five. > Five!"]);
      undo(s);
      s.on(0, "Undo");
      expect(await s.text()).toBe("One.\n\nTwo.\n\nThree.\n\nFour.\n\nFive.\n");

      // Another panel took it back, so this isn't quite the document it was.
      s.outside("One.\n\nTwo!\n\nFour.\n\nFive!\n");
      act(() => void s.writer().applyExternal("One.\n\nTwo.\n\nThree.\n\nFour.\n\nFive.\n"));
      expect(s.marks()).toEqual([]);
      s.view.unmount();
    });

    it("takes back what a program writes bit by bit in one step", async () => {
      const s = await mount(A);
      s.type("Last", " but one");
      const mine = await s.text();
      for (let i = 1; i <= 130; i += 1) s.outside(`${mine}\n${"word ".repeat(i).trim()}\n`); // more than the history holds
      undo(s);
      expect([await s.text(), s.marks()]).toEqual([mine, []]);
      undo(s);
      expect(await s.text()).toBe(A);
      s.view.unmount();
    });

    it("doesn't take back what another of Markwright's own panels wrote", async () => {
      const s = await mount(A);
      s.type("Last", " but one");
      const mine = await s.text();
      act(() => void s.writer().applyExternal(mine.replace("First", "Second")));
      undo(s);
      expect(await s.text()).toBe(A.replace("First", "Second"));
      s.view.unmount();
    });

    it("brings the user's text back after another version was chosen, and all marks go", async () => {
      const s = await mount(A);
      s.outside(A.replace("First", "Second"));
      s.type("Last", " but one");
      const mine = await s.text();
      s.onDirty.mockClear();
      act(() => void expect(s.writer().applyExternal("# Theirs\n\nLast.\n", "chosen")).toBe(true));
      expect([await s.text(), s.marks(), s.onDirty.mock.calls.length]).toEqual(["# Theirs\n\nLast.\n", [], 0]);
      undo(s);
      expect([await s.text(), s.marks(), s.onDirty.mock.calls.length]).toEqual([mine, ["First  line. > Second  line."], 1]);
      expect(s.writer().applyExternal(`---\ntitle: x\n---\n\n${A}`, "chosen")).toBe(false); // ⌘Z couldn't bring all back
      s.view.unmount();
    });
  });
});
