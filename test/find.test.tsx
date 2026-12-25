// Find and replace: what is found, what a replace writes to the file, and the bar with its keys.
import { readdirSync, readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef, type MutableRefObject } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installTestPluginRuntime } from "@get-bb/plugin-sdk/testing/app";
import { MANY_STEPS } from "../editor/callouts";
import { find, foundIn, goToMatch, NEAR, replaceAll, replaceMatch } from "../editor/find";
import { placesOf, setPlaces } from "../editor/notes";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
Element.prototype.scrollIntoView = () => {};

const show = async (text: string, props: object = {}) => {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error(`gated: ${opened.reason}`);
  const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
  const onDirty = vi.fn();
  const view = render(<RichEditor text={text} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={onDirty} onOpenLink={() => {}} {...props} />);
  const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  await act(() => new Promise((resolve) => setTimeout(resolve, 0))); // then it can save
  return {
    view,
    editor,
    onDirty,
    text: () => writer.current!.getText(),
    proven: async () => (await writer.current!.textForSave!()).proven,
    marked: () => Array.from(view.container.querySelectorAll(".bbmd-found")).map((mark) => `${mark.classList.contains("bbmd-found-now") ? ">" : ""}${mark.textContent}`),
  };
};
const search = (text: string, matchCase = false) => ({ text, matchCase });

describe("find", () => {
  it("finds words in all kinds of text", async () => {
    for (const [file, words, marked] of [
      ["A **bo**ld *word*, Bold.\n", "bold", [">bo", ">ld", "Bold"]],
      ["Text that goes\non  here.\n", "goes on here", [">goes\non  here"]],
      ["```js\nlet plan = 1;\n```\n\n| plan | b |\n|---|---|\n| 1 | my plan |\n\n- [ ] Plan\n", "plan", [">plan", "plan", "plan", "Plan"]],
      ["a &mdash; b\n", "a — b", [">a", ">—", "> b"]],
      ["Costs $5 (net)? [x] 1.5 a\\*b\n", "$5 (net)?", [">$5 (net)?"]],
      ["Costs 1.5 and 155.\n", "1.5", [">1.5"]],
      ["İi Straße ΣΑΣ\n", "straße", [">Straße"]],
      ["Text.\n", "nothing", []],
    ] as const) {
      const s = await show(file);
      find(s.editor.view, search(words));
      expect([words, s.marked().map((mark) => mark.trimEnd())]).toEqual([words, marked.map((mark) => mark.trimEnd())]);
      cleanup();
    }
  });

  it("minds upper case only when asked", async () => {
    const s = await show("Plan, plan, PLAN.\n");
    find(s.editor.view, search("plan", true));
    expect(s.marked()).toEqual([">plan"]);
    find(s.editor.view, search("plan"));
    expect(foundIn(s.editor.state)).toEqual({ total: 3, now: 0, fixed: false });
  });

  it("starts at the caret, goes around, and follows edits", async () => {
    const s = await show("one two one\n\none\n");
    s.editor.commands.setTextSelection(6);
    find(s.editor.view, search("one"));
    expect(s.marked()).toEqual(["one", ">one", "one"]);
    goToMatch(s.editor.view, 1);
    goToMatch(s.editor.view, 1);
    expect(s.marked()).toEqual([">one", "one", "one"]);
    goToMatch(s.editor.view, -1);
    expect(s.marked()).toEqual(["one", "one", ">one"]);
    s.editor.commands.insertContentAt(1, "one more ");
    expect(s.marked()).toEqual(["one", "one", "one", ">one"]);
    find(s.editor.view, null);
    expect(s.marked()).toEqual([]);
  });

  it("counts all, and marks those near the current one", async () => {
    const s = await show(`${"e ".repeat(3 * NEAR).trim()}\n`);
    find(s.editor.view, search("e"));
    expect(foundIn(s.editor.state).total).toBe(3 * NEAR);
    expect(s.marked()).toHaveLength(NEAR);
    goToMatch(s.editor.view, -1);
    expect([s.marked().length, s.marked().at(-1)]).toEqual([NEAR + 1, ">e"]);
  });
});

describe("replace", () => {
  const FILE = "# Acme  docs\n\nThe [Acme](https://acme.dev) and **Acme** `acme` at\nAcme.\n\n* acme\n\n<p>Acme</p>\n\nSee [Acme][1].\n\n[1]: https://acme.dev\n\n| Acme |\n|--|\n| 1 |\n";

  it("writes only the words, and leaves what is kept as its source", async () => {
    const s = await show(FILE);
    find(s.editor.view, search("acme"));
    expect(foundIn(s.editor.state).total).toBe(10);
    expect(replaceAll(s.editor.view, "Zed")).toEqual({ replaced: 7, left: 3 });
    expect(s.text()).toBe("# Zed  docs\n\nThe [Zed](https://acme.dev) and **Zed** `Zed` at\nZed.\n\n* Zed\n\n<p>Acme</p>\n\nSee [Acme][1].\n\n[1]: https://acme.dev\n\n| Zed  |\n|--|\n| 1 |\n");
    expect(await s.proven()).toBe(true);
    expect(s.onDirty).toHaveBeenCalled();
    s.editor.commands.undo();
    expect(s.text()).toBe(FILE);
    expect(foundIn(s.editor.state).total).toBe(10);
  });

  it("is a step of its own for ⌘Z", async () => {
    const s = await show("one two\n");
    s.editor.commands.insertContentAt(8, "!");
    find(s.editor.view, search("one"));
    replaceMatch(s.editor.view, "1");
    replaceMatch(s.editor.view, "2");
    expect(s.text()).toBe("1 two!\n");
    s.editor.commands.undo();
    expect(s.text()).toBe("one two!\n");
  });

  it("goes on after the new text, and not past what it can't change", async () => {
    const s = await show("foo foo\n\n<p>foo</p>\n\nfoo\n");
    find(s.editor.view, search("foo"));
    for (let i = 0; i < 5; i += 1) replaceMatch(s.editor.view, "foobar");
    expect(s.text()).toBe("foobar foobar\n\n<p>foo</p>\n\nfoo\n");
    expect(foundIn(s.editor.state)).toEqual({ total: 4, now: 2, fixed: true });
  });

  it("takes the new text as it is, and may leave nothing", async () => {
    for (const [file, words, other, after] of [
      ["Say it.\n", "it", "$& *x* <b> [y](z) `", "Say $& *x\\* \\<b> [y\\](z) `.\n"],
      ["**Bold** end\n\nGone\n\nLast\n", "gone", "", "**Bold** end\n\nLast\n"],
      ["**Bold** end\n", "bold e", "x", "**x**nd\n"],
      ["A line\nand more\n", "line and", "word", "A word more\n"],
      ["See here now.\n", "here", "https://a.dev", "See https://a.dev now.\n"],
    ] as const) {
      const s = await show(file);
      find(s.editor.view, search(words));
      replaceAll(s.editor.view, other);
      expect([words, s.text(), await s.proven()]).toEqual([words, after, true]);
      cleanup();
    }
  });

  it("takes a link that is its own address along, wherever the caret is", async () => {
    const s = await show("Top\n\nSee https://old.dev/old-a, <https://old.dev>, www.old.dev and me@old.dev.\n\nIn https://old.dev/a now, and [old](https://old.dev/b).\n");
    find(s.editor.view, search("old"));
    replaceAll(s.editor.view, "new");
    expect(s.text()).toBe("Top\n\nSee https://new.dev/new-a, <https://new.dev>, www.new.dev and me@new.dev.\n\nIn https://new.dev/a now, and [new](https://old.dev/b).\n");
    expect(await s.proven()).toBe(true);
    find(s.editor.view, search("https://new.dev/a now"));
    replaceMatch(s.editor.view, "https://b.dev then");
    expect(s.text()).toContain("\n\nIn https://b.dev then, and [new]");
    find(s.editor.view, search("https://new.dev/new-a"));
    replaceMatch(s.editor.view, "that page"); // no address any more
    expect(s.text()).toContain("See [that page](https://new.dev/new-a), <");
  });

  it("leaves the word that makes a callout, unless all of it is meant", async () => {
    const s = await show("> [!NOTE]\n> A note.\n\nNote\n");
    find(s.editor.view, search("note"));
    expect(s.marked()).toEqual([">note", "Note"]);
    replaceAll(s.editor.view, "memo");
    expect(s.text()).toBe("> [!NOTE]\n> A memo.\n\nmemo\n");
    find(s.editor.view, search("[!note]"));
    replaceAll(s.editor.view, "[!TIP]");
    expect(s.text()).toBe("> [!TIP]\n> A memo.\n\nmemo\n");
  });

  it("keeps the look of callouts and code after more than a thousand", async () => {
    const s = await show(`> [!NOTE]\n> e\n\n\`\`\`js\nconst e = 1;\n\`\`\`\n\n${"e ".repeat(MANY_STEPS).trim()}\n`);
    const look = () => [s.view.container.querySelectorAll(".bbmd-callout, [class*='bbmd-callout']").length, s.view.container.querySelector("[class*='hljs-keyword']")?.textContent];
    const before = look();
    expect(before[0]).toBeGreaterThan(0);
    expect(before[1]).toBe("const");
    find(s.editor.view, search("e", true));
    const { replaced } = replaceAll(s.editor.view, "abc");
    expect(replaced).toBeGreaterThan(MANY_STEPS);
    find(s.editor.view, null);
    expect(look()).toEqual(before);
    expect(s.text()).toContain("> [!NOTE]\n> abc\n\n```js\nconst abc = 1;\n```\n");
  });

  it("leaves a note between two words in its place", async () => {
    const s = await show("one and two and one\n");
    setPlaces(s.editor.view, [{ id: 1, from: 9, to: 12 }]);
    find(s.editor.view, search("one"));
    replaceAll(s.editor.view, "three");
    expect(placesOf(s.editor.state).map(({ from, to }) => s.editor.state.doc.textBetween(from, to))).toEqual(["two"]);
  });

  it("changes nothing else in real files", { timeout: 60_000 }, async () => {
    const root = `${process.cwd()}/node_modules/`;
    const files = readdirSync(root)
      .filter((name) => !name.startsWith(".") && !name.startsWith("@"))
      .flatMap((name) => readdirSync(root + name).filter((file) => /^readme\.md$/i.test(file)).map((file) => `${name}/${file}`))
      .filter((_, i) => i % Number(process.env.EVERY ?? 3) === 0 /* EVERY=1: all of them */);
    const wrong: string[] = [];
    let [done, words, exact] = [0, 0, 0];
    for (const name of files) {
      const file = readFileSync(root + name, "utf8");
      const opened = openDocument(file);
      if (!opened.ok || file.length > 60_000) continue;
      const s = await show(file);
      // The word that is there most.
      const counts = new Map<string, number>();
      for (const [word] of s.editor.state.doc.textContent.matchAll(/\b[a-z]{3,}\b/g)) counts.set(word, (counts.get(word) ?? 0) + 1);
      const word = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
      if (word) {
        find(s.editor.view, search(word, true));
        const { replaced } = replaceAll(s.editor.view, "Qxz");
        const after = s.text();
        done += 1;
        words += replaced;
        if (!(await s.proven())) wrong.push(`${name}: not proven`);
        if (after.split("Qxz").length - 1 !== replaced) wrong.push(`${name}: ${replaced} replaced, ${after.split("Qxz").length - 1} in the file`);
        if (after.replaceAll("Qxz", word) === file) exact += 1;
        // The way an edited block is written may change with it. Never another block.
        for (const { raw } of opened.baseline.segments) if (!raw.includes(word) && !after.replace(/\r\n/g, "\n").includes(raw.replace(/\r\n/g, "\n"))) wrong.push(`${name}: another block changed: ${JSON.stringify(raw.slice(0, 80))}`);
        const stray = /\[(https?:\/\/[^\]\s]*Qxz[^\]\s]*)\]\(/.exec(after)?.[1];
        if (stray) wrong.push(`${name}: ${stray} opens another address`);
        s.editor.commands.undo();
        if (s.text() !== file) wrong.push(`${name}: ⌘Z doesn't give it back`);
      }
      cleanup();
    }
    console.log(`replace: ${done} files, ${words} words, ${exact} files with nothing else changed, ${wrong.length} wrong`);
    expect(wrong).toEqual([]);
    expect(exact / done).toBeGreaterThan(0.7);
  });
});

describe("the bar", () => {
  const FILE = "Plan one. The plan.\n\n<p>plan</p>\n\nMore plan.\n";
  const start = async (props: object = {}, file = FILE) => {
    const s = await show(file, props);
    const bar = s.view.queryByRole("search", { hidden: true })!;
    const within = (label: string) => s.view.getByLabelText(label) as HTMLInputElement;
    return {
      ...s,
      bar,
      field: () => within("Find"),
      type: (label: string, text: string) => void fireEvent.change(within(label), { target: { value: text } }),
      count: () => bar.querySelector("[aria-live]")!.textContent,
      click: (name: string) => void fireEvent.click(s.view.getByRole("button", { name })),
      /** True when it was taken. */
      press: (at: Element, key: string, keys: object = {}) => !fireEvent.keyDown(at, { key, code: `Key${key.toUpperCase()}`, ...keys }),
      page: s.view.getByLabelText("Document"),
    };
  };

  it("finds what is typed, steps with Enter, and gives the match back to the editor on Esc", async () => {
    const s = await start();
    expect(s.bar.hidden).toBe(true);
    expect(s.press(s.page, "f", { ctrlKey: true })).toBe(true);
    expect(s.bar.hidden).toBe(false);
    expect(document.activeElement).toBe(s.field());
    const shown: Element[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      shown.push(this);
    });
    s.type("Find", "plan");
    expect(s.count()).toBe("1 of 4");
    s.press(s.field(), "Enter");
    expect([s.count(), shown.at(-1)!.textContent]).toEqual(["2 of 4", "plan"]);
    s.press(s.field(), "Enter", { shiftKey: true });
    s.press(s.field(), "Enter", { shiftKey: true });
    expect([s.count(), document.activeElement]).toEqual(["4 of 4", s.field()]);
    s.press(s.field(), "Enter", { isComposing: true });
    expect(s.count()).toBe("4 of 4");
    s.type("Find", "plans");
    expect(s.count()).toBe("No results");
    s.type("Find", "more plan");
    expect(s.press(s.field(), "Escape")).toBe(true);
    const { from, to } = s.editor.state.selection;
    expect([s.bar.hidden, s.marked(), s.editor.state.doc.textBetween(from, to), document.activeElement]).toEqual([true, [], "More plan", s.page]);
    expect(s.text()).toBe(FILE);
  });

  it("looks for what is selected, and remembers the last words", async () => {
    const s = await start({}, "Text over\ntwo lines, over two.\n");
    s.editor.commands.setTextSelection({ from: 6, to: 14 });
    s.press(s.page, "f", { ctrlKey: true });
    expect([s.field().value, s.count()]).toEqual(["over two", "1 of 2"]);
    s.editor.commands.setTextSelection(1);
    expect(s.press(s.page, "Escape")).toBe(true); // from the document
    expect([s.bar.hidden, s.editor.state.selection.from]).toEqual([true, 1]);
    s.press(s.page, "f", { ctrlKey: true });
    expect([s.field().value, s.count()]).toEqual(["over two", "1 of 2"]);
  });

  it("goes to what is selected when asked again", async () => {
    const s = await start({}, "one two\n\none two\n\none two\n");
    s.press(s.page, "f", { ctrlKey: true });
    s.type("Find", "one");
    expect(s.count()).toBe("1 of 3");
    for (const from of [10, 19]) {
      s.editor.commands.setTextSelection({ from, to: from + 3 });
      s.press(s.page, "f", { ctrlKey: true });
      expect([s.field().value, s.count()]).toEqual(["one", from === 10 ? "2 of 3" : "3 of 3"]);
    }
  });

  it("opens a diagram's source for a word in it", async () => {
    installTestPluginRuntime(); // bb's Markdown component, which draws the diagram
    const s = await start({}, "Text\n\n```mermaid\nflowchart LR\n  A --> B\n```\n");
    s.press(s.page, "f", { ctrlKey: true });
    s.type("Find", "flowchart");
    expect(s.view.container.querySelector(".bbmd-code-diagram.bbmd-found-in")).toBeTruthy();
    s.press(s.field(), "Escape");
    const { from, to } = s.editor.state.selection;
    expect([s.view.container.querySelector(".bbmd-code-diagram"), s.editor.state.doc.textBetween(from, to)]).toEqual([null, "flowchart"]);
  });

  it("replaces one and all, and says what is left", async () => {
    const s = await start();
    expect(s.press(s.page, "h", { ctrlKey: true })).toBe(true);
    s.type("Find", "plan");
    s.type("Replace with", "idea");
    s.press(s.view.getByLabelText("Replace with"), "Enter");
    expect([s.text(), s.count()]).toEqual([FILE.replace("Plan", "idea"), "1 of 3"]);
    s.press(s.field(), "Enter");
    expect((s.view.getByRole("button", { name: "Replace", description: /under Source/ }) as HTMLButtonElement).disabled).toBe(true); // in raw HTML
    s.click("Replace all");
    expect([s.text(), s.count()]).toEqual(["idea one. The idea.\n\n<p>plan</p>\n\nMore idea.\n", "2 replaced, 1 left: change under Source"]);
    act(() => void s.editor.commands.undo());
    expect(s.count()).toMatch(/of 3$/);
  });

  it("takes the keys of each system only, and none in a card", async () => {
    const mac = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    const s = await start();
    for (const [key, keys, opens] of [
      ["f", { ctrlKey: true }, false], // moves the caret
      ["h", { ctrlKey: true }, false], // deletes
      ["f", { metaKey: true, shiftKey: true }, false],
      ["f", { metaKey: true }, true],
      ["ƒ", { metaKey: true, altKey: true, code: "KeyF" }, true],
    ] as const) {
      s.press(s.page, key, keys);
      expect([key, keys, !s.bar.hidden]).toEqual([key, keys, opens]);
      if (opens) s.press(s.field(), "Escape");
    }
    cleanup();
    mac.mockReturnValue("Win32");
    const card = await start({ compact: true });
    expect(card.press(card.page, "f", { ctrlKey: true })).toBe(false);
  });
});
