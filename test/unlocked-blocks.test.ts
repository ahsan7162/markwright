import { describe, expect, it } from "vitest";
import { after, codec, edit, typeAfter } from "./edit";

describe("blocks that used to make a whole file read-only", () => {
  it.each([
    ["a code block that shows a code block", "````md\n```js\nx\n```\n````\n", "x", "y", "````md\n```js\nxy\n```\n````\n"],
    ["a table whose header has too few cells", "| a |\n| - | - |\n| 1 | 2 |\n\nText\n", "Text", "!", "| a |\n| - | - |\n| 1 | 2 |\n\nText!\n"],
    ["HTML right below a list in a quote", "> - a\n<br>\n\nText\n", "Text", "!", "> - a\n<br>\n\nText!\n"],
    ["a list that starts with an empty item", "-\n- a\n", "a", "b", "-\n- ab\n"],
    ["a numbered list that starts with an empty item", "1.\n2. a\n", "a", "b", "1.\n2. ab\n"],
  ])("opens %s", (_, text, find, typed, saved) => {
    expect(typeAfter(text, find, typed)).toBe(saved);
  });

  it("writes a code block someone puts ``` in", () => {
    expect(edit("```md\na\n```\n", (tr, doc) => tr.insert(after(doc, "a"), codec.schema.text("\n```\nb")))).toBe("````md\na\n```\nb\n````\n");
  });
});
