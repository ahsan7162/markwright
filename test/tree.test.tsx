// Folder trees written as text, drawn on their own text.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef, type MutableRefObject } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RichEditor } from "../editor/RichEditor";
import { treeOf } from "../editor/tree";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";

Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
Element.prototype.scrollIntoView = vi.fn();
afterEach(cleanup);

/** Each name with its icon. */
function icons(code: string): string[] | null {
  return (
    treeOf(code)
      ?.filter((part) => part.class.startsWith("bbmd-tree-icon"))
      .map((part) => `${part.class.replace(/bbmd-tree-icon ?(bbmd-tree-)?/, "") || "-"} ${/^\S+/.exec(code.slice(part.from))![0]}`) ?? null
  );
}

describe("what is a folder tree", () => {
  it.each([
    ["nested, with comments", "app/\n├── src            # Source\n│   ├── a.ts       (the first)\n│   │\n│   └── b.test.ts  ← tests\n├── docs\n├── .github\n└── My file.md", ["folder app/", "folder src", "file a.ts", "file b.test.ts", "- docs", "- .github", "file My"]],
    ["as `tree` prints it", ".\n├── bin\n│\u00a0\u00a0 └── run.sh\n└── x.md\n\n1 directory, 2 files", ["folder .", "folder bin", "file run.sh", "file x.md"]],
    ["uneven, without a root", "├─ <env>\n│  └──── a.yaml\n└─── b/", ["folder <env>", "file a.yaml", "folder b/"]],
    ["two of them", "a/\n└── x.ts\n\nb/\n└── y.ts", ["folder a/", "file x.ts", "folder b/", "file y.ts"]],
    ["a file, with what is in it", "main.py\n├── Reader  # reads\n└── Writer", ["file main.py", "- Reader", "- Writer"]],
  ])("%s", (_, code, expected) => expect(icons(code)).toEqual(expected));

  it.each([
    ["decisions", "Is it used twice?\n├─ YES → Extract to src/utils/\n└─ NO → Keep a.ts"],
    ["steps", "1. Check import\n   ├─ @import \"a.css\"? → Add it\n   └─ b.css"],
    ["a flow", "CSV upload\n        │\n        ▼\nstore.ts\n   ├── Save()\n   └── Load()"],
    ["a box", "┌──────┐\n│ a.ts │\n├──────┤\n│ b.ts │\n└──────┘"],
    ["packages", "app@1.0.0 /src/app\n├── react@19.0.0\n└── zod@4.1.0"],
    ["packages, without the path", "app@1.0.0\n├── react@19.0.0\n└── zod@4.1.0"],
    ["methods", "Scraper\n├── scrape()  → all of it\n└── parse()   → a part"],
    ["one line", "a/\n└── b.ts"],
    ["plain text", "a/\n  b.ts"],
  ])("not %s", (_, code) => expect(treeOf(code)).toBeNull());

  it("puts the icon on the whole first letter, or emoji", () => {
    const code = "app/\n├── 📄 a.ts\n└── ⚠️b.ts";
    expect(treeOf(code)!.filter((part) => part.class.startsWith("bbmd-tree-icon")).map(({ from, to }) => code.slice(from, to))).toEqual(["a", "📄", "⚠️"]);
  });

  it("is quick about long lines", () => {
    const start = performance.now();
    for (const long of [`${" ".repeat(200_000)}x`, `├── ${"a ".repeat(100_000)}`, `${"│ ".repeat(100_000)}x`, `├── a${" ".repeat(200_000)}`]) treeOf(`├── a.ts\n${long}\n└── b.ts`);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

const TREE = "app/\n├── src\n└── a.ts";

async function mount(text: string, compact = false) {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error("gated");
  const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
  const onDirty = vi.fn();
  const view = render(<RichEditor text={text} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={onDirty} onOpenLink={() => {}} compact={compact} />);
  const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
  const all = (selector: string) => Array.from(editor.view.dom.querySelectorAll<HTMLElement>(selector), (part) => part.textContent);
  // The first letter has the icon, and the rest of the name comes after it.
  const folders = () => Array.from(editor.view.dom.querySelectorAll(".bbmd-tree .bbmd-tree-folder"), (letter) => letter.textContent! + letter.nextSibling!.textContent);
  return { view, editor, writer: writer.current!, onDirty, all, folders };
}

describe("a folder tree in the editor", () => {
  it.each([false, true])("keeps its text, and follows each edit (card: %s)", async (compact) => {
    const text = `\`\`\`\n${TREE}\n\`\`\`\n\n\`\`\`text\n${TREE}\n\`\`\`\n\n\`\`\`js\n/*\n${TREE}\n*/\n\`\`\`\n`;
    const s = await mount(text, compact);
    expect([s.folders(), s.all(".bbmd-tree-fork"), s.all(".bbmd-tree-end")]).toEqual([["app/", "app/"], ["├──", "├──"], ["└──", "└──"]]);
    expect(s.all("pre > code")[0]).toBe(TREE);
    expect([await s.writer.textForSave!(), s.onDirty.mock.calls.length]).toEqual([expect.objectContaining({ text, proven: true }), 0]);

    const type = (at: number, more: string) => act(() => void s.editor.view.dispatch(s.editor.state.tr.insertText(more, 1 + at)));
    type(TREE.indexOf("\n└"), "\n│   └── b.ts"); // something in it: a folder
    expect(s.folders()).toEqual(["app/", "src", "app/"]);
    type(TREE.indexOf("src"), "not a name ");
    expect([s.folders(), s.all(".bbmd-tree").length]).toEqual([["app/"], 1]);
    act(() => void s.editor.commands.undo());
    expect(s.folders()).toEqual(["app/", "src", "app/"]);
  });

  it("is code again when it gets a language", async () => {
    const s = await mount(`\`\`\`\n${TREE}\n\`\`\`\n`);
    const picker = s.view.getByLabelText("Code language");
    fireEvent.pointerDown(picker);
    fireEvent.change(picker, { target: { value: "yaml" } });
    expect([s.all(".bbmd-tree").length, s.all("[class*=bbmd-tree]").length]).toEqual([0, 0]);
    act(() => void s.editor.commands.undo());
    expect(s.folders()).toEqual(["app/"]);
  });
});
