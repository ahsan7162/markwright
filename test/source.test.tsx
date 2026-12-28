// The source view: the colours follow each change, and the text is only ever the field's.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { installTestPluginRuntime } from "@get-bb/plugin-sdk/testing/app";
import { createRef } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Writer } from "../opener/document-session";
import { SourceLines, type Part } from "../opener/source-lines";
import { SourceEditor } from "../opener/SourceEditor";

beforeAll(() => void installTestPluginRuntime());
afterEach(cleanup);

const read = (text: string) => {
  const lines = new SourceLines();
  lines.update(text);
  return lines;
};
const all = (lines: SourceLines) => lines.lines.map((_, i) => lines.parts(i));

describe("the colours", () => {
  it.each<[string, Part[][]]>([
    ["# A `b`", [[["# A `b`", "head"]]]],
    ["- [x] a **b** c", [[["- [x] ", "sign"], ["a ", ""], ["**b**", "strong"], [" c", ""]]]],
    ["> 1. `x` [y](z) <br>", [[["> 1. ", "sign"], ["`x`", "code"], [" ", ""], ["[y](z)", "link"], [" ", ""], ["<br>", "tag"]]]],
    ["```js\n# no\n```\n# yes", [[["```js", "sign"]], [["# no", "code"]], [["```", "sign"]], [["# yes", "head"]]]],
    ["````\n```\n````", [[["````", "sign"]], [["```", "code"]], [["````", "sign"]]]],
    ["---\na: 1\n---\n---", [[["---", "meta"]], [["", "meta"], ["a:", "tag"], [" 1", ""]], [["---", "meta"]], [["---", "sign"]]]],
    ["a <!-- b\nc\nd --> e\nf", [[["a <!-- b", "meta"]], [["c", "meta"]], [["d --> e", "meta"]], [["f", ""]]]],
    ["", [[]]],
  ])("of %j", (text, parts) => expect(all(read(text))).toEqual(parts));

  it("are the same after a change as read from the start", () => {
    const bits = ["# a", "```", "x", "~~~", "<!-- c", "-->", "---", "", "$$", "- `b`"];
    let seed = 7;
    const any = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const text = Array.from({ length: 30 }, () => bits[any(bits.length)]!);
    const lines = read(text.join("\n"));
    let shown = all(lines);
    for (let i = 0; i < 300; i += 1) {
      text.splice(any(text.length), any(3), ...Array.from({ length: any(3) }, () => bits[any(bits.length)]!));
      if (!text.length) text.push("");
      const { from, to, removed } = lines.update(text.join("\n"));
      shown.splice(from, removed, ...lines.lines.slice(from, to).map((_, at) => lines.parts(from + at)));
      expect(shown).toEqual(all(read(text.join("\n"))));
    }
  });
});

describe("the source view", () => {
  const open = (text: string, beside = false) => {
    const writer = createRef<Writer>();
    const view = render(<SourceEditor text={text} writer={writer as never} onDirty={() => {}} beside={beside} />);
    const field = view.getByLabelText("Markdown source") as HTMLTextAreaElement;
    const drawn = () => Array.from(view.container.querySelectorAll(".bbmd-source-drawn > div")).map((line) => line.textContent);
    return { view, writer: writer.current!, field, drawn };
  };

  it("shows each line as it is, through changes here and outside", () => {
    const { field, drawn, writer } = open("# A\n\nb <c>\n");
    expect(drawn()).toEqual(["# A", "\n", "b <c>", "\n"]);
    fireEvent.change(field, { target: { value: "# A\nnew\n\n```\nb\n" } });
    expect(drawn()).toEqual(["# A", "new", "\n", "```", "b", "\n"]);
    expect(writer.getText()).toBe("# A\nnew\n\n```\nb\n");
    act(() => void writer.applyExternal("one"));
    expect([field.value, drawn()]).toEqual(["one", ["one"]]);
  });

  it("draws only a part of a long file, and keeps all of it", () => {
    const text = Array.from({ length: 60_000 }, (_, i) => `line ${i}`).join("\n");
    const { drawn, writer, view } = open(text, true);
    expect(drawn().length).toBeLessThan(200);
    expect(drawn()[0]).toBe("line 0");
    const scroller = view.container.querySelector(".bbmd-source-scroll")!;
    scroller.scrollTop = 24 * 30_000;
    fireEvent.scroll(scroller);
    expect(drawn()).toContain("line 30000");
    expect(writer.getText()).toBe(text);
    expect(view.queryByRole("region", { name: "Preview" })).toBeNull();
  });

  it("shows how it looks beside it", () => {
    const { view } = open("---\na: 1\n---\n\n# Hi\n", true);
    const { textContent } = view.getByRole("region", { name: "Preview" });
    expect(textContent).toContain("Hi");
    expect(textContent).not.toContain("a: 1");
  });
});
