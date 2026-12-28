// Code blocks: the guess at their language, and folding of long ones.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { LANGUAGES } from "../editor/CodeBlockView";
import { guessLanguage } from "../editor/guess-language";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";
import { after } from "./edit";

Element.prototype.scrollIntoView = () => {};
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
document.elementFromPoint = () => null;
afterEach(cleanup);

describe("the guess at a language", () => {
  it.each([
    ["bash", "npm install\nnpm test"],
    ["bash", "#!/usr/bin/env bash\nset -e"],
    ["bash", "python3 - <<'EOF'\nimport os\nEOF"],
    ["shell", "$ ls -la\ntotal 0"],
    ["python", "import os\n\ndef main():\n    print(os.getcwd())"],
    ["javascript", "const a = require('a');\na();"],
    ["typescript", "interface User {\n  name: string;\n}"],
    ["typescript", "const add = (a: number, b: number) => a + b;"],
    ["json", '{\n  "a": [1, true]\n}'],
    ["html", '<div class="x">\n  <p>Hi</p>\n</div>'],
    ["css", ".a > b {\n  color: red;\n}"],
    ["go", "func main() {\n\tfmt.Println(1)\n}"],
    ["rust", "fn main() {\n    let mut a = 1;\n}"],
    ["java", "import java.util.List;\n\npublic class A {}"],
    ["kotlin", "fun main() {\n    println(1)\n}"],
    ["sql", "SELECT *\nFROM users;"],
    ["yaml", "# deploy\nname: ci\non:\n  - push"],
    ["toml", '[tool.x]\nname = "a"'],
    ["dockerfile", "FROM node:22\nCOPY . .\nRUN npm ci"],
    ["diff", "--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b"],
  ])("knows %s: %#", (language, code) => {
    expect(guessLanguage(code)).toBe(language);
    expect(LANGUAGES).toContain(language);
  });

  it.each(["", "\n", "Hello there.", "Select one from the list.", "make sure it works.", "Note: this is text", "a -> b -> c", "[x]", "{ not json }", "GET /cart", "a | b\n1 | 2", "x = 1"])("says nothing about %j", (code) => {
    expect(guessLanguage(code)).toBeNull();
  });

  it("is quick on odd text", () => {
    const start = performance.now();
    for (const part of ["a", " ", "{", "a: ", "<a ", "a.", "-\n", "\n ", "[a", "const a = ", "SELECT ", "fn a", ".a{b:"]) guessLanguage(part.repeat(Math.floor(20_000 / part.length)));
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

async function mount(text: string) {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error(opened.reason);
  const writer = createRef<Writer>();
  const view = render(<RichEditor text={text} opened={opened} writer={writer as never} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  const blocks = Array.from(view.container.querySelectorAll<HTMLElement>(".bbmd-code"));
  return { editor, blocks, view, button: (block: HTMLElement, name: string) => Array.from(block.querySelectorAll("button")).find((entry) => entry.textContent === name), saved: async () => (await writer.current!.textForSave!()).text };
}

it("offers the guess, and changes the file only when it is taken", async () => {
  const text = "```\nnpm install\n```\n\n```js\nnpm install\n```\n\n```\nwords\n```\n";
  const { blocks, button, saved } = await mount(text);
  for (const block of blocks) act(() => void block.dispatchEvent(new Event("pointerenter")));
  expect(blocks.map((block) => !!button(block, "bash?"))).toEqual([true, false, false]);
  expect(await saved()).toBe(text);
  act(() => void fireEvent.click(button(blocks[0]!, "bash?")!));
  expect(button(blocks[0]!, "bash?")).toBeUndefined();
  expect(await saved()).toBe(text.replace("```\nnpm", "```bash\nnpm"));
});

it("folds a long block until the caret goes in", async () => {
  const lines = (count: number) => Array.from({ length: count }, (_, i) => `line ${i}`).join("\n");
  const text = `Top\n\n\`\`\`text\n${lines(31)}\n\`\`\`\n\n\`\`\`text\n${lines(30)}\n\`\`\`\n`;
  const { editor, blocks, button, saved } = await mount(text);
  const folded = () => blocks.map((block) => block.classList.contains("bbmd-code-folded"));
  expect(folded()).toEqual([true, false]);
  act(() => void fireEvent.click(button(blocks[0]!, "Show all 31 lines")!));
  expect(folded()[0]).toBe(false);
  act(() => void fireEvent.click(button(blocks[0]!, "Show less")!));
  expect(folded()[0]).toBe(true);
  act(() => void editor.commands.selectAll());
  expect(folded()[0]).toBe(true);
  act(() => void editor.commands.setTextSelection(after(editor.state.doc, "line 30") - 1));
  expect(folded()[0]).toBe(false);
  expect(await saved()).toBe(text);
  act(() => void editor.commands.setTextSelection(editor.state.doc.content.size - 1));
  act(() => void editor.commands.insertContent("\nmore\n"));
  expect(folded()[1]).toBe(false);
  expect(button(blocks[1]!, "Show less")).toBeTruthy();
});
