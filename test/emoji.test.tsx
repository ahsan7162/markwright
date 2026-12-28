// The menu of a typed ":".
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findEmoji } from "../editor/emoji";
import { EMOJI } from "../editor/emoji-list";
import { RichEditor, type RichEditorProps } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";
import { after } from "./edit";

// jsdom has no layout. `lineAt`: where every line is.
let lineAt = 0;
Element.prototype.scrollIntoView = () => {};
window.scrollBy = () => {};
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect(0, lineAt, 1, 20)], getBoundingClientRect: () => new DOMRect(0, lineAt, 1, 20) });

beforeEach(() => void (lineAt = 0));
afterEach(cleanup);

const lines = EMOJI.trim().split(/,\n?/).map((line) => line.split(" "));

describe("the list", () => {
  it("has whole emoji, each once, with names of their own", () => {
    expect(lines.length).toBeGreaterThan(1800);
    const emoji = new RegExp("^\\p{RGI_Emoji}$", "v");
    expect(lines.filter(([glyph]) => !emoji.test(glyph!))).toEqual([]);
    expect(new Set(lines.map(([glyph]) => glyph)).size).toBe(lines.length);
    expect(new Set(lines.map(([, name]) => name)).size).toBe(lines.length);
    expect(lines.flatMap(([, ...words]) => words).filter((word) => !/^[a-z0-9_+-]{1,50}$/.test(word))).toEqual([]);
  });

  it("finds by name, a part of it, or another word", () => {
    const first = (query: string, count = 1) => findEmoji(query).slice(0, count).map((line) => line.split(" ")[0]).join("");
    expect(first("", 3)).toBe("✅❌⚠️");
    expect(first("ta")).toBe("🎉");
    expect(first("Party")).toBe("🎉");
    expect(first("check")).toBe("✅");
    expect(first("fl")).toBe("😳"); // flushed, not hourglass_flowing_sand
    expect(first("flowing")).toBe("⏳");
    expect(first("+1")).toBe("👍");
    expect(first("-1")).toBe("👎");
    // The one that is called just that comes before a more usual one that only starts so.
    expect(first("man")).toBe("👨");
    expect(findEmoji("ok").join()).not.toContain("smoking");
    expect(findEmoji("zzzz")).toEqual([]);
    expect(findEmoji("a")).toHaveLength(30);
  });
});

async function mount(text: string, props: Partial<RichEditorProps> = {}) {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error(opened.reason);
  const writer = createRef<Writer>() as { current: Writer | null };
  const view = render(<RichEditor text={text} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} {...props} />);
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  const dom = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  const { editor } = dom;
  act(() => editor.view.focus());
  return {
    view,
    dom,
    editor,
    at: (place: string) => act(() => void editor.commands.setTextSelection(after(editor.state.doc, place))),
    /** Letter by letter, as the browser hands it over. */
    type: (typed: string) => {
      for (const letter of typed) {
        act(() => {
          const { from, to } = editor.state.selection;
          const insert = () => editor.state.tr.insertText(letter, from, to);
          if (!editor.view.someProp("handleTextInput", (handle) => handle(editor.view, from, to, letter, insert))) editor.view.dispatch(insert());
        });
      }
    },
    press: (key: string) => act(() => void fireEvent.keyDown(dom, { key })),
    menu: () => view.queryByRole("listbox", { name: "Emoji" }),
    chosen: () => view.container.querySelector("[role=listbox] [aria-selected=true]")?.textContent ?? null,
    saved: () => writer.current!.getText(),
    textForSave: () => writer.current!.textForSave!(),
  };
}

describe("typing a :", () => {
  it("puts the emoji itself into the file", async () => {
    const { type, press, at, menu, chosen, saved } = await mount("One **bold** word\n\nTwo\n");
    at("word");
    type(" :ta");
    expect(chosen()).toBe("🎉tada");
    press("Enter");
    expect(menu()).toBeNull();
    type(" :+1::heart:!");
    at("bold");
    type(" :fire:");
    at("Two");
    type(" (:warning:) :one::two:");
    expect(saved()).toBe("One **bold 🔥** word 🎉 👍❤️!\n\nTwo (⚠️) 1️⃣2️⃣\n");
  });

  it("saves every emoji as it is, also those made of a # or a *", async () => {
    const { editor, saved, textForSave } = await mount("Start\n");
    const texts = lines.flatMap(([glyph]) => [`${glyph} first`, `in ${glyph} the ${glyph} text`, `${glyph}${glyph}`, glyph!]);
    act(() => void editor.view.dispatch(editor.state.tr.insert(editor.state.doc.content.size, texts.map((text) => editor.schema.node("paragraph", null, editor.schema.text(text))))));
    const { text, proven } = await textForSave();
    expect(proven).toBe(true);
    expect(text).toBe(saved());
    const written = text.trim().split("\n\n").slice(1);
    expect(written.map((line, i) => `${texts[i]} → ${line}`).filter((_, i) => written[i] !== texts[i])).toEqual(["*️⃣*️⃣ → *️⃣\\*️⃣"]); // else it could be the start of emphasis
  });

  it("chooses nothing before there are two letters", async () => {
    const { type, press, at, menu, chosen, editor } = await mount("One\n");
    at("One");
    type(" :");
    expect(menu()).toBeTruthy();
    expect(chosen()).toBeNull();
    type("D");
    expect(chosen()).toBeNull();
    press("Enter");
    expect(editor.getText()).toBe("One :D\n\n");
    expect(menu()).toBeNull();
    type(":");
    press("ArrowDown");
    expect(chosen()).toBe("✅white_check_mark");
    press("ArrowUp");
    expect(chosen()).toBe("🛠️hammer_and_wrench");
    press("Tab");
    expect(editor.getText()).toBe("One :D\n\n🛠️");
    type(" :");
    press("ArrowUp");
    expect(chosen()).toBe("🛠️hammer_and_wrench");
  });

  it("leaves a name as text after ⌘Z, or Escape", async () => {
    const { type, press, at, menu, editor } = await mount("One\n");
    at("One");
    type(" :tada:");
    expect(editor.getText()).toBe("One 🎉");
    act(() => void editor.commands.undo());
    expect(editor.getText()).toBe("One :tada");
    expect(menu()).toBeNull();
    type(": :roc");
    expect(menu()).toBeTruthy();
    press("Escape");
    type("ket:");
    expect(menu()).toBeNull();
    expect(editor.getText()).toBe("One :tada: :rocket:");
  });

  it("stays away from what isn't one", async () => {
    const { type, at, menu, editor } = await mount("Old :tada: here\n\n`git :roc` now\n\nEnd\n\n```\ncode\n```\n");
    at(":ta"); // only moved there
    expect(menu()).toBeNull();
    at(":roc");
    type("k");
    expect(menu()).toBeNull();
    at("now");
    act(() => editor.view.dispatch(editor.state.tr.insertText(" :key").setMeta("paste", true)));
    expect(menu()).toBeNull();
    at("code");
    type(" :fire:");
    expect(menu()).toBeNull();
    at("End");
    type(": 10:30, a:tada");
    expect(menu()).toBeNull();
    type(" :zzzz");
    expect(menu()).toBeNull();
    type(": :ta: "); // no emoji is called that
    expect(menu()).toBeNull();
    expect(editor.getText()).toContain("End: 10:30, a:tada :zzzz: :ta: ");
    expect(editor.getText()).toContain("code :fire:");
  });

  it("closes when the caret goes elsewhere, and doesn't open in a card in the chat", async () => {
    const first = await mount("One\n\nTwo\n");
    first.at("One");
    first.type(" :ta");
    expect(first.menu()).toBeTruthy();
    first.at("Two");
    expect(first.menu()).toBeNull();
    cleanup();
    const card = await mount("One\n", { compact: true });
    card.at("One");
    card.type(" :ta");
    expect(card.menu()).toBeNull();
  });

  it("chooses with the mouse only when it moves", async () => {
    const { type, at, view, chosen, editor } = await mount("One\n");
    at("One");
    type(" :ta");
    const other = view.container.querySelectorAll("[role=listbox] [role=option]")[1]!;
    fireEvent.mouseEnter(other);
    expect(chosen()).toBe("🎉tada");
    fireEvent.mouseMove(other);
    expect(chosen()).toBe("🎯dart");
    act(() => void fireEvent.click(other));
    expect(editor.getText()).toBe("One 🎯");
  });

  it("opens above the line when there is no room below", async () => {
    const { type, at, menu, view } = await mount("One\n");
    at("One");
    type(" :ta");
    expect(menu()!.style.transform).toBe("");
    lineAt = innerHeight - 40;
    type("d");
    expect(menu()!.style.transform).toBe(""); // not while it is open
    type(" :ta");
    expect(menu()!.style.transform).toBe("translateY(-100%)");
    type(" /tab");
    expect(view.getByRole("listbox", { name: "Insert block" }).style.transform).toBe("translateY(-100%)");
  });
});
