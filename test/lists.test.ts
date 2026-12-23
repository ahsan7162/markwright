import { describe, expect, it } from "vitest";
import { after, codec, edit, endOf, openText, typeAfter } from "./edit";

const inner = (text: string) => openText(text).doc.toString().replace(/^doc\((.*)\)$/, "$1");

describe("lists keep how they were written when an item is edited", () => {
  it.each([
    ["* bullets", "* one\n* X\n* three\n"],
    ["+ bullets", "+ one\n+ X\n"],
    ["numbers with a bracket", "1) one\n2) X\n"],
    ["a start number", "0. zero\n1. X\n"],
    ["another start number", "7. seven\n8. X\n"],
    ["blank lines between items", "- one\n\n- X\n\n- three\n"],
    ["two paragraphs in an item", "- X\n\n  more\n\n- two\n"],
    ["a nested list", "- one\n  - X\n    - deep\n- two\n"],
    ["other bullets in a nested list", "- one\n  * X\n  * b\n- two\n"],
    ["a list inside a numbered list", "1. one\n   - X\n2. two\n"],
    ["a wrapped line", "- X and\n  a second line\n- two\n"],
    ["a wrapped line starting with #", "- X and\n  #721 too\n- two\n"],
    ["a code block in an item", "- X\n  ```js\n  a\n\n    b\n  ```\n- two\n"],
    ["a code block after a blank line", "1. X\n\n   ```sh\n   npm i\n   ```\n\n2. two\n"],
    ["a quote in an item", "- X\n  > quote\n- two\n"],
    ["a paragraph after a nested list", "- X\n  - a\n  - b\n\n  after\n\n- two\n"],
    ["a list right in a list", "- - X\n  - b\n- two\n"],
    ["a heading in an item", "- ### X\n- ### Two\n"],
    ["a checklist", "- [ ] X\n- [x] done\n"],
    ["a checklist with * and blank lines", "* [ ] X\n\n* [x] done\n"],
    ["a nested checklist", "- [ ] X\n  - [x] done\n  - plain\n"],
    ["an empty checklist item", "- [ ] X\n- [ ]\n"],
    ["a box in a numbered list", "1. [ ] X\n2. [x] done\n"],
  ])("%s", (_, text) => {
    expect(typeAfter(text, "X", "Y")).toBe(text.replace("X", "XY").replace("- [ ]\n", "- [ ] \n"));
  });

  it("writes an item that was indented by 4 spaces under its text", () => {
    expect(typeAfter("-   one\n    -   X\n", "X", "Y")).toBe("- one\n  - XY\n");
  });
});

describe("list content that used to get lost", () => {
  it("shows a code block whose fence is indented by a space too many", () => {
    const text = "1. one\n\n    ```sh\n    npm i\n    ```\n2. X\n";
    expect(inner(text)).toContain('codeBlock("npm i")');
    expect(typeAfter(text, "X", "Y")).toBe("1. one\n\n   ```sh\n   npm i\n   ```\n\n2. XY\n");
    expect(inner(" ```sh\n npm i\n ```\n")).toBe('codeBlock("npm i")');
  });

  it('keeps the "No." of a paragraph', () => {
    const text = "Can I?\n\nNo. When you start it, X.\n";
    expect(inner(text)).not.toContain("List");
    expect(typeAfter(text, "X", "Y")).toBe(text.replace("X", "XY"));
  });

  it("keeps code after an item out of the item", () => {
    const text = "1. one X\n```sh\nnpm i\n```\n";
    expect(inner(text)).toBe('orderedList(listItem(paragraph("one X"))), codeBlock("npm i")');
    expect(typeAfter(text, "X", "Y")).toBe("1. one XY\n\n```sh\nnpm i\n```\n");
  });

  it("keeps text after a code block in an item", () => {
    const text = "- one\n  ```\n  code\n  ```\n  X\n- two\n";
    expect(typeAfter(text, "X", "Y")).toBe("- one\n  ```\n  code\n  ```\n\n  XY\n- two\n");
  });

  it("takes checklist items and others in one list apart, without a blank line", () => {
    const text = "- [ ] X\n- plain\n- [x] done\n";
    expect(inner(text)).toBe('taskList(taskItem(paragraph("X"))), bulletList(listItem(paragraph("plain"))), taskList(taskItem(paragraph("done")))');
  });
});

describe("lists made in the editor", () => {
  const node = (json: object) => codec.schema.nodeFromJSON(json);
  const item = (...content: object[]) => ({ type: "listItem", content });
  const p = (text?: string) => ({ type: "paragraph", content: text ? [{ type: "text", text }] : [] });
  const add = (list: object) => edit("Start.\n", (tr, doc) => tr.insert(doc.content.size, node(list)));

  it("use - and 1. without blank lines", () => {
    expect(add({ type: "bulletList", content: [item(p("a")), item(p("b"))] })).toBe("Start.\n\n- a\n- b\n");
    expect(add({ type: "orderedList", content: [item(p("a")), item(p("b"))] })).toBe("Start.\n\n1. a\n2. b\n");
  });

  it("keep an empty item, also a nested one", () => {
    expect(add({ type: "bulletList", content: [item(p("a")), item(p())] })).toBe("Start.\n\n- a\n- \n");
    const nested = add({ type: "bulletList", content: [item(p("a"), { type: "bulletList", content: [item(p())] })] });
    expect(openText(nested).doc.toString()).toBe('doc(paragraph("Start."), bulletList(listItem(paragraph("a"), bulletList(listItem(paragraph)))))');
  });

  it("keep a second paragraph in an item apart", () => {
    const out = edit("- one\n- two\n", (tr, doc) => tr.split(after(doc, "on")));
    expect(out).toBe("- on\n\n  e\n- two\n");
  });

  it("start a new list next to one with the same bullets", () => {
    const out = edit("- a\n\npara\n\n* b\n", (tr, doc) => tr.delete(endOf(doc, "bulletList") + 1, endOf(doc, "bulletList") + 7));
    expect(out).toBe("- a\n\n* b\n");
  });
});

it("reads a long list in one pass", () => {
  const items = (count: number) => Array.from({ length: count }, (_, i) => `- item ${i} with **bold**\n`).join("");
  const time = (text: string) => {
    const start = performance.now();
    codec.parse(text);
    return performance.now() - start;
  };
  time(items(500));
  expect(time(items(8000))).toBeLessThan(Math.max(50, time(items(1000))) * 24); // 8 times the text, with room for noise
});
