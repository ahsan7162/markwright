// A selection goes to the chat with its exact Markdown and lines.
import { readdirSync, readFileSync } from "node:fs";
import { act, cleanup, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { AllSelection, TextSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDocument, saveWithProof, sharedCodec } from "../fidelity/document";
import { quoteOf } from "../fidelity/quote";
import { AUTOSAVE_MS } from "../opener/document-session";

afterEach(cleanup);
const drafts = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (key: string) => drafts.get(key) ?? null, setItem: (key: string, value: string) => void drafts.set(key, value), removeItem: (key: string) => void drafts.delete(key) });
// jsdom has no layout.
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
Element.prototype.scrollIntoView = vi.fn();

const FILE = "---\ntitle: Plan\n---\n\n# The  plan\n\nWrapped text with **bold words** and\na [link](x.md) on its\nthird line, a word, a word.\n\n* one\n* two\n  * deep\n* three\n\n|a|b|\n|-|-|\n|1|2|\n|3|4|\n\n```js\nlet a = 1;\nlet b = 2;\n```\n\n<div>\n  raw\n</div>\n\nLast 2 \\* 3.\n";

const open = (text: string) => {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error("gated");
  return opened;
};

describe("quoteOf", () => {
  /** From the first `start` in the document to the end of the first `end` at or after it. */
  const quote = (file: string, start: string, end = start) => {
    const { doc, baseline } = open(file);
    const place = (word: string, after: number, atEnd: boolean) => {
      let found = -1;
      doc.descendants((node, pos) => {
        const index = found < 0 && node.isTextblock ? node.textBetween(0, node.content.size, "", " ").indexOf(word, Math.max(0, after - pos - 1)) : -1;
        if (index >= 0) found = pos + 1 + index + (atEnd ? word.length : 0);
      });
      if (found < 0) throw new Error(`no ${word}`);
      return found;
    };
    const from = place(start, 0, false);
    return quoteOf(doc, TextSelection.create(doc, from, place(end, from, true)), file, baseline, sharedCodec());
  };

  it("finds words, items, rows, code and whole blocks", () => {
    for (const [start, end, text, lines] of [
      ["text with", "text with", "text with", [7, 7]],
      ["bold", "bold words", "**bold words**", [7, 7]], // the marks are outside of the ends
      ["old wor", "old wor", "old wor", [7, 7]],
      ["words", "link", "words** and\na [link](x.md)", [7, 8]],
      ["word, a", "word.", "word, a word.", [9, 9]],
      ["The  plan", "The  plan", "# The  plan", [5, 5]],
      ["The  plan", "Wrapped", "# The  plan\n\nWrapped", [5, 7]],
      ["one", "deep", "* one\n* two\n  * deep", [11, 13]],
      ["thr", "thr", "thr", [14, 14]],
      ["1", "3", "|1|2|\n|3|4|", [18, 19]],
      ["let b", "let b", "let b", [23, 23]],
      ["let a = 1;\nlet b = 2;", "let a = 1;\nlet b = 2;", "let a = 1;\nlet b = 2;", [22, 23]],
      ["= 2;", "Last", "= 2;\n```\n\n<div>\n  raw\n</div>\n\nLast 2 \\* 3.", [23, 30]], // an escape in the last line,
    ] as const)
      for (const file of [FILE, `\uFEFF${FILE.replace(/\n/g, "\r\n")}`]) expect([start, quote(file, start, end)]).toEqual([start, { text, lines }]);
  });

  it("gives the whole lines where the exact place can't be told", () => {
    expect(quote(FILE, "3.")).toEqual({ text: "Last 2 \\* 3.", lines: [30, 30] });
  });

  it("isn't misled when the file was written in another way than from its baseline", () => {
    const { doc, baseline } = open(FILE);
    let start = -1;
    doc.descendants((node, pos) => void (node.isTextblock && node.textContent === "three" && (start = pos + 1)));
    const pick = TextSelection.create(doc, start, start + 3);
    const spaced = FILE.replace("plan\n\nWrapped", "plan\n\n\n\nWrapped");
    expect(quoteOf(doc, pick, spaced, baseline, sharedCodec())).toEqual({ text: "thr", lines: [16, 16] });
    expect(quoteOf(doc, pick, "Something else.\n", baseline, sharedCodec())).toEqual({ text: "thr", lines: null });
  });

  it("takes all of the document, and table cells picked as cells", () => {
    const { doc, baseline } = open(FILE);
    expect(quoteOf(doc, new AllSelection(doc), FILE, baseline, sharedCodec())).toEqual({ text: FILE.slice(FILE.indexOf("# The")).trimEnd(), lines: [5, 30] });
    const raw = open("<div>\n  raw\n</div>\n\nText.\n\n---\n");
    expect(quoteOf(raw.doc, new AllSelection(raw.doc), raw.baseline.original, raw.baseline, sharedCodec())).toEqual({ text: raw.baseline.original.trimEnd(), lines: [1, 7] });
    const cells: number[] = [];
    doc.descendants((node, pos) => void (/^table(Cell|Header)$/.test(node.type.name) && cells.push(pos)));
    expect(quoteOf(doc, CellSelection.create(doc, cells[3]!, cells[5]!), FILE, baseline, sharedCodec())).toEqual({ text: "|1|2|\n|3|4|", lines: [18, 19] });
  });

  it("has nothing for a selection without text, and leaves out a block it only touches", () => {
    const { doc, baseline } = open("One.\n\nTwo.\n");
    expect(quoteOf(doc, TextSelection.create(doc, 1, 7), "One.\n\nTwo.\n", baseline, sharedCodec())).toEqual({ text: "One.", lines: [1, 1] });
    expect(quoteOf(doc, TextSelection.create(doc, 5, 7), "One.\n\nTwo.\n", baseline, sharedCodec())).toBeNull();
  });

  it("is right in real files, also after an edit above", { timeout: 60_000 }, () => {
    const root = `${process.cwd()}/node_modules/`;
    const every = Number(process.env.EVERY ?? 4);
    const files = readdirSync(root).filter((name) => !/^[.@]/.test(name)).flatMap((name) => readdirSync(root + name).filter((file) => /^readme\.md$/i.test(file)).map((file) => `${name}/${file}`)).sort().filter((_, i) => i % every === 0);
    const wrong: string[] = [];
    let [quotes, exact] = [0, 0];
    for (const name of files) {
      const original = readFileSync(root + name, "utf8");
      const opened = openDocument(original);
      if (!opened.ok || original.length > 30_000) continue;
      const { doc: before, baseline } = opened;
      let seed = name.length;
      const random = (below: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff, (seed >> 8) % below);
      for (const edited of [false, true]) {
        const doc = edited ? before.type.create(null, [before.type.schema.nodes.paragraph!.create(null, before.type.schema.text("Added here.")), ...before.children]) : before;
        const { text, proven } = edited ? saveWithProof(doc, baseline, sharedCodec()) : { text: original, proven: true };
        if (!proven) continue;
        const lines = text.split(/\r\n|\r|\n/);
        const blocks: { pos: number; words: string; size: number }[] = [];
        doc.descendants((node, pos) => void (node.isTextblock && node.content.size > 12 && blocks.push({ pos: pos + 1, size: node.content.size, words: node.textBetween(0, node.content.size, "", "\u0000") })));
        for (let n = 0; n < 8 && blocks.length; n += 1) {
          const { pos, size, words } = blocks[random(blocks.length)]!;
          const [from, length] = [random(size - 10), 6 + random(30)];
          const picked = words.slice(from, from + length);
          if (!picked.trim()) continue;
          const quote = quoteOf(doc, TextSelection.create(doc, pos + from, pos + Math.min(size, from + length)), text, baseline, sharedCodec());
          if (!quote) {
            wrong.push(`${name}: nothing for ${JSON.stringify(picked)}`);
            continue;
          }
          quotes += 1;
          const [first, last] = quote.lines!;
          if (!lines.slice(first - 1, last).join("\n").includes(quote.text)) wrong.push(`${name}: ${JSON.stringify(quote.text.slice(0, 60))} isn't on lines ${first}-${last}`);
          // All that was picked is in it, in order.
          let at = 0;
          for (const letter of picked.replace(/[^\p{L}\p{N}]/gu, "")) if ((at = quote.text.indexOf(letter, at) + 1) === 0) {
            wrong.push(`${name}: ${JSON.stringify(picked)} isn't in ${JSON.stringify(quote.text.slice(0, 80))}`);
            break;
          }
          // Text that is only once in the file has just one right answer.
          const lf = text.replace(/\r\n?/g, "\n");
          const place = lf.indexOf(picked);
          const again = blocks.reduce((sum, block) => sum + block.words.split(picked).length - 1, 0) > 1 || (!quote.text.includes(picked) && quote.text.replace(/`/g, "").includes(picked)); // maybe in bold, or in raw HTML
          if (place >= 0 && lf.indexOf(picked, place + 1) < 0 && !again) {
            const line = 1 + (lf.slice(0, place).match(/\n/g)?.length ?? 0);
            if (first > line || last < line + (picked.trimEnd().match(/\n/g)?.length ?? 0)) wrong.push(`${name}: ${JSON.stringify(picked)} is on ${line}, not ${first}-${last}`);
            else if (quote.text.trim() === picked.trim() && first === line) exact += 1;
          } else exact += 1;
        }
      }
    }
    console.log(`quotes: ${quotes}, ${exact} exact, ${wrong.length} wrong`);
    expect(wrong.slice(0, 20)).toEqual([]);
    expect(exact / quotes).toBeGreaterThan(0.8);
  });
});

describe("in the app", () => {
  const start = async (autosave: boolean, draft = "", source: object = { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null }, path = "docs/plan.md") => {
    const disk = { content: FILE, sha256: "sha_1" };
    const write = vi.fn(async () => ({ outcome: "written" as const, sha256: "sha_2", sizeBytes: 1 }));
    const sdk = {
      environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) },
      files: { read: async () => ({ ...disk, contentEncoding: "utf8", sizeBytes: 1, path }), write, createPreview: async () => ({ baseUrl: "http://127.0.0.1/p/" }) },
    };
    const calls = Object.fromEntries(["history_add", "history_list", "history_get", "suggestion_get", "suggestion_settle", "suggestion_remove"].map((name) => [name, async () => null]));
    const app = await loadPluginApp(() => import("../app"));
    const view = renderSlot(app.fileOpeners[0]!, { path, source: source as never, Original: () => null, experimental_lineRange: null }, { sdk: sdk as never, settings: { autosave }, rpc: calls, composer: { text: draft } });
    await view.findByText("The plan", { normalizer: (text) => text.replace(/ +/g, " ") });
    const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
    return {
      view,
      disk,
      write,
      editor,
      select: (word: string) =>
        act(() => {
          let from = -1;
          editor.state.doc.descendants((node, pos) => void (from < 0 && node.isTextblock && node.textContent.includes(word) && (from = pos + 1 + node.textBetween(0, node.content.size, "", " ").indexOf(word))));
          editor.view.focus();
          editor.commands.setTextSelection({ from, to: from + word.length });
        }),
      click: (name: string) => act(async () => void (await view.getByRole("button", { name }).click(), await new Promise((resolve) => setTimeout(resolve, 0)))),
    };
  };

  it("quotes several parts after what is in the chat box, and asks", async () => {
    const s = await start(true, "Look at this");
    s.select("text with");
    await s.click("Quote in chat");
    expect(s.view.getByRole("button", { name: "Added to chat" })).toBeTruthy();
    expect(s.view.inspection.composer.focusCount).toBe(0);
    s.select("let b");
    expect(s.view.queryByRole("button", { name: /Bold/ })?.closest(".bbmd-menu") ?? null).toBeNull(); // in code, only the chat
    await s.click("Ask agent");
    expect(s.view.inspection.composer).toMatchObject({ focusCount: 1, submits: [] });
    expect(s.view.inspection.composer.text).toBe("Look at this\n\n`docs/plan.md:7`\n> text with\n\n`docs/plan.md:23`\n> let b\n\n");
    expect(s.write).not.toHaveBeenCalled();
    s.view.lifecycle.unmount();
  });

  it("says when the lines aren't in the file yet, and saves first when it may", async () => {
    for (const autosave of [true, false]) {
      const s = await start(autosave);
      act(() => void s.editor.commands.insertContentAt(0, { type: "paragraph", content: [{ type: "text", text: "New." }] }));
      s.select("text with");
      await s.click("Quote in chat");
      expect(s.view.inspection.composer.text).toBe(`\`docs/plan.md:9\`${autosave ? "" : " (not saved yet)"}\n> text with\n\n`);
      if (autosave) await waitFor(() => expect(s.write).toHaveBeenCalled(), { timeout: AUTOSAVE_MS / 2 });
      else expect(s.write).not.toHaveBeenCalled();
      s.view.lifecycle.unmount();
    }
  });

  it("quotes the plain text, without lines, when the document can't be written exactly", async () => {
    const s = await start(true);
    // A heading in a table cell: Markdown has none.
    act(() => {
      const { state, view } = s.editor;
      let cell = -1;
      state.doc.descendants((node, pos) => void (node.type.name === "tableCell" && cell < 0 && (cell = pos)));
      view.dispatch(state.tr.setNodeMarkup(cell + 1, state.schema.nodes.heading!, { level: 1 }));
    });
    s.select("text with bold");
    await s.click("Quote in chat");
    expect(s.view.inspection.composer.text).toBe("`docs/plan.md` (not saved yet)\n> text with bold\n\n");
    s.view.lifecycle.unmount();
  });

  it("finds words also after an outside change was undone", async () => {
    const s = await start(false);
    s.disk.content = FILE.replace("# The  plan", "# Their plan\n\nMore of theirs.").replace("title: Plan", "title: Their plan");
    s.disk.sha256 = "sha_agent";
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await s.view.findByText("More of theirs.");
    await s.click("Undo all");
    s.select("text with");
    await s.click("Quote in chat");
    expect(s.view.inspection.composer.text).toBe("`docs/plan.md:7` (not saved yet)\n> text with\n\n");
    s.view.lifecycle.unmount();
  });

  it("gives the full path outside a workspace", async () => {
    const s = await start(true, "", { kind: "host", experimental_hostId: "host_1", environmentId: null, threadId: null, projectId: null }, "/notes/plan.md");
    s.select("one");
    await s.click("Quote in chat");
    expect(s.view.inspection.composer.text).toBe("`/notes/plan.md:11`\n> * one\n\n");
    s.view.lifecycle.unmount();
  });
});
