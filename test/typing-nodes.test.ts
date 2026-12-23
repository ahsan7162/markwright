// Typing text must not put nodes into the page or take any out: with bb's styles, that
// makes the browser restyle the whole document on every keystroke.
import { Editor } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createExtensions } from "../editor/extensions";

const TEXT = `# Heading here

Paragraph with \`code\` and **bold** text.

- [ ] Checklist item
  - [x] Nested checklist item

- List item

> Quoted text

| Head | Two |
| --- | --- |
| Cell | More |
`;

let editor: Editor;
let place: HTMLElement;

beforeEach(() => {
  place = document.body.appendChild(document.createElement("div"));
  editor = new Editor({ element: place, extensions: createExtensions(), content: TEXT, contentType: "markdown" });
});
afterEach(() => {
  editor.destroy();
  place.remove();
});

function typeIn(text: string): MutationRecord[] {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text!.includes(text)) at = pos + node.text!.indexOf(text) + 2;
    return at < 0;
  });
  expect(at).toBeGreaterThan(0);
  editor.commands.setTextSelection(at);
  const observer = new MutationObserver(() => {});
  observer.observe(place, { childList: true, subtree: true });
  for (const key of "abc") editor.view.dispatch(editor.state.tr.insertText(key));
  const records = observer.takeRecords();
  observer.disconnect();
  return records;
}

describe("typing keeps the page's nodes", () => {
  it.each(["Heading here", "Paragraph with", " text.", "Checklist item", "Nested checklist", "List item", "Quoted", "Cell"])("in “%s”", (text) => {
    expect(typeIn(text)).toEqual([]);
  });

  it("and a checkbox's name still follows its item", () => {
    const box = place.querySelector<HTMLInputElement>('li[data-checked="true"] input')!;
    typeIn("Nested checklist");
    expect(box.getAttribute("aria-label")).toBe("Task item checkbox for Neabcsted checklist item");
    expect(box.nextElementSibling!.textContent).toBe("Task item checkbox for Neabcsted checklist item");
    expect(box.nextElementSibling!.childNodes).toHaveLength(1);
  });
});
