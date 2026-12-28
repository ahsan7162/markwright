// The word count and reading time in the toolbar.
import { act, cleanup, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { AllSelection, EditorState, NodeSelection, TextSelection, type Selection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { createRef } from "react";
import { afterEach, expect, it } from "vitest";
import { RichEditor } from "../editor/RichEditor";
import { wordCount } from "../editor/words";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";
import { after, openText } from "./edit";

afterEach(cleanup);

const count = (text: string, select?: (doc: PMNode) => Selection) => {
  const { doc } = openText(text);
  return wordCount(EditorState.create({ doc, selection: select?.(doc) }));
};
const words = (text: string) => count(text).split(" ")[0];
const between = (first: string, last: string) => (doc: PMNode) => TextSelection.create(doc, after(doc, first) - first.length, after(doc, last));

it.each([
  ["what is between spaces", "A well-known tool, isn't it? See https://a.dev/b_c or README.md — 3.5 % faster…or not.", "13"],
  ["words with a part in bold or code", "**Mark**wright runs `npm i` now", "5"],
  ["both sides of a line break", "one\ntwo  \nthree", "3"],
  ["every kind of block", "# Two words\n\n- [ ] one\n  - two\n\n> three four\n\n| a | b |\n|---|---|\n| c d | - |\n\n```js\nlet x = 1;\n```\n", "13"],
  ["the text of a link, a reference and a note, not where they go", "[a b](https://a.dev/x) [c d][ref] e[^1]\n\n[ref]: https://b.dev/some-page 'Its title'\n\n[^1]: The note\n", "7"],
  ["the text in HTML", '<p align="center">\n  <b>Hi</b> there<br>you\n</p>\n\nH<sub>2</sub>O &amp; caf&eacute;<br>too\n', "6"],
  ["each sign of Chinese and Japanese, and words of Arabic and Korean", "你好，世界。 カナ\n\nمرحبا بالعالم\n\n안녕 세계\n", "10"],
  ["no diagram, divider or picture", "one\n\n```mermaid\ngraph TD\n  A[Start] --> B\n```\n\n---\n\n![Alt text](a.png)\n", "1"],
])("counts %s", (_, text, all) => {
  expect(words(text)).toBe(all);
});

it("says how long it takes to read", () => {
  const text = (length: number) => `${"word ".repeat(length)}\n`;
  expect(count("")).toBe("");
  expect(count("---\n")).toBe("");
  expect(count("Hello\n")).toBe("1 word · < 1 min");
  expect(count(text(99))).toBe("99 words · < 1 min");
  expect(count(text(200))).toBe("200 words · 1 min");
  expect(count(text(1234))).toBe("1,234 words · 6 min");
});

it("counts what is selected", () => {
  const FILE = "# The title\n\nFirst line of text.\n\n- one two\n- three\n\n| a b | c |\n|---|---|\n| d | e f |\n\n![A picture](a.png)\n";
  const cells = (doc: PMNode) => {
    const at: number[] = [];
    doc.descendants((node, pos) => void (/^table(Cell|Header)$/.test(node.type.name) && at.push(pos)));
    return at;
  };
  expect(count(FILE)).toBe("15 words · < 1 min");
  expect(count(FILE, between("line", "of"))).toBe("2 selected · < 1 min");
  expect(count(FILE, between("title", "First"))).toBe("2 selected · < 1 min");
  expect(count(FILE, between("text.", "three"))).toBe("4 selected · < 1 min");
  expect(count(FILE, (doc) => new AllSelection(doc))).toBe("15 selected · < 1 min");
  // A column of the table, not all that is between its first and last cell.
  expect(count(FILE, (doc) => CellSelection.create(doc, cells(doc)[1]!, cells(doc)[3]!))).toBe("3 selected · < 1 min");
  // The time is that of the selection.
  expect(count(`Intro\n\n${"word ".repeat(400)}\n\n${"more ".repeat(600)}\n`, between("Intro", "Intro"))).toBe("1 selected · < 1 min");
  // Not a block as a whole: a file that starts with HTML opens so.
  expect(count("<p>Hi there</p>\n\ntext\n", (doc) => NodeSelection.create(doc, 0))).toBe("3 words · < 1 min");
});

it("follows what is typed and selected in the editor", async () => {
  const text = "Some words here.\n\nMore of them.\n";
  const opened = openDocument(text);
  if (!opened.ok) throw new Error(opened.reason);
  const view = render(<RichEditor text={text} opened={opened} writer={createRef<Writer>() as never} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
  const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  const shown = view.getByText("6 words · < 1 min");
  await act(async () => void editor.view.dispatch(editor.state.tr.insertText(" And two", after(editor.state.doc, "here."))));
  expect(shown.textContent).toBe("8 words · < 1 min");
  await act(async () => void editor.commands.setTextSelection({ from: after(editor.state.doc, "Some"), to: after(editor.state.doc, "here.") }));
  expect(shown.textContent).toBe("2 selected · < 1 min");
});
