// The user's notes: on the right text, given to the agent in one message, and marked done by it.
import { readdirSync, readFileSync } from "node:fs";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { CellSelection } from "@tiptap/pm/tables";
import { Transform } from "@tiptap/pm/transform";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findSpot, spotOf } from "../editor/notes";
import { openDocument } from "../fidelity/document";
import type { Note } from "../notes/store";
import plugin from "../server";

afterEach(cleanup);
const drafts = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (key: string) => drafts.get(key) ?? null, setItem: (key: string, value: string) => void drafts.set(key, value), removeItem: (key: string) => void drafts.delete(key) });
// jsdom has no layout.
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
Element.prototype.scrollIntoView = vi.fn();

const open = (text: string) => {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error("gated");
  return opened.doc;
};

describe("finding a note's text again", () => {
  const spot = (file: string, words: string) => {
    const doc = open(file);
    const size = doc.content.size;
    for (let from = 1; from < size; from += 1) if (doc.textBetween(from, Math.min(size, from + words.length)) === words) return spotOf(doc, from, from + words.length)!;
    throw new Error(`no ${words}`);
  };
  const found = (file: string, of: ReturnType<typeof spot>) => {
    const doc = open(file);
    const place = findSpot(doc, of);
    return place && [doc.textBetween(place.from, place.to), doc.resolve(place.from).index(0)];
  };

  it("tells the same words apart by what is around them, and never guesses", () => {
    const file = "Do this now.\n\nDo that.\n\n- Do it\n- Do it\n- Do it\n";
    expect(found(`New.\n\n${file}`, spot(file, "Do"))).toEqual(["Do", 1]);
    expect(found("Do this now.\n", spot(file, "that"))).toBeNull();
    expect(found("Well, that is short.\n", spot(file, "that"))).toBeNull(); // too short to be sure
    expect(found("All else is new. A longer piece of text here.\n", spot("Old. A longer piece of text!\n", "A longer piece of text"))).toEqual(["A longer piece of text", 0]);
    const same = "x\n\nTODO\n\n".repeat(20);
    const doc = open(same);
    expect(findSpot(doc, { words: "TODO", once: false, before: "\nx\nTODO\nx\n", after: "\nx\nTODO\nx" })).toBeNull();
  });

  it("is the same place or none in real files, also after an edit above", { timeout: 60_000 }, () => {
    const root = `${process.cwd()}/node_modules/`;
    const every = Number(process.env.EVERY ?? 4);
    const files = readdirSync(root).filter((name) => !/^[.@]/.test(name)).flatMap((name) => readdirSync(root + name).filter((file) => /^readme\.md$/i.test(file)).map((file) => `${name}/${file}`)).sort().filter((_, i) => i % every === 0);
    let [all, none, removed, moved] = [0, 0, 0, 0];
    const wrong: string[] = [];
    const moves: string[] = [];
    for (const name of files) {
      const text = readFileSync(root + name, "utf8");
      const opened = text.length < 60_000 ? openDocument(text) : null;
      if (!opened?.ok) continue;
      const { doc } = opened;
      const added = doc.type.create(null, [doc.type.schema.nodes.paragraph!.create(null, doc.type.schema.text("Added here.")), ...doc.children]);
      let seed = name.length;
      const random = (below: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff, (seed >> 8) % below);
      for (let n = 0; n < 20; n += 1) {
        const from = random(doc.content.size);
        const to = Math.min(doc.content.size, from + 1 + random(n % 2 ? 12 : 400));
        const kept = spotOf(doc, from, to);
        if (!kept) continue;
                // Its text is gone: another place would be the wrong one.
        const own = findSpot(doc, kept);
        if (own && doc.resolve(own.from).sameParent(doc.resolve(own.to))) {
          removed += 1;
          const other = findSpot(new Transform(doc).replaceWith(own.from, own.to, doc.type.schema.text("\u2603")).doc, kept);
          if (other) (moved += 1), moves.push(`${name}: ${JSON.stringify(kept.words.slice(0, 60))}`);
        }
        for (const [where, moved] of [[doc, 0], [added, added.firstChild!.nodeSize]] as const) {
          all += 1;
          const place = findSpot(where, kept);
          if (!place) none += 1;
          // The ends are at the text itself, so the place is inside of what was selected, with all of its text.
          else if (place.from < from + moved || place.to > to + moved || where.textBetween(place.from, place.to, "", "x") !== doc.textBetween(from, to, "", "x")) wrong.push(`${name}: ${JSON.stringify(kept.words.slice(0, 60))}`);
        }
      }
    }
    console.log(`notes found again: ${all}, ${none} without a place, ${wrong.length} wrong. Text removed: ${removed}, ${moved} went to other text`, moves.slice(0, 10));
    expect(moved / removed).toBeLessThan(0.005);
    expect(wrong.slice(0, 10)).toEqual([]);
    expect(none / all).toBeLessThan(0.05);
  });
});

const FILE = "# Plan\n\nFirst we wait.\n\n* one\n* two\n\nLast we *ship* it.\n";

/** The whole app on the real store. */
const start = async (options: { draft?: string; autosave?: boolean; file?: string } = {}) => {
  const host = createFakePluginHost({ pluginId: "markwright" });
  await plugin(host.bb);
  const rpc = (name: string, input: unknown) => host.harness.behavior.callRpc(name, input) as Promise<never>;
  const disk = { content: options.file ?? FILE, sha256: "sha_1" };
  const sdk = {
    environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) },
    files: {
      read: async () => ({ ...disk, contentEncoding: "utf8", sizeBytes: 1, path: "plan.md" }),
      write: async ({ content }: { content: string }) => (Object.assign(disk, { content, sha256: `sha_${content.length}` }), { outcome: "written" as const, sha256: disk.sha256, sizeBytes: 1 }),
      createPreview: async () => ({ baseUrl: "http://127.0.0.1/p/" }),
    },
  };
  const failing = { add: false };
  const names = ["history_add", "history_list", "history_get", "suggestion_get", "suggestion_settle", "suggestion_remove", "note_list", "note_add", "note_mark", "note_remove"];
  const calls = Object.fromEntries(names.map((name) => [name, async (input: unknown) => (name === "note_add" && failing.add ? Promise.reject(new Error("no room")) : rpc(name, input))]));
  const app = await loadPluginApp(() => import("../app"));
  const show = async () => {
    const view = renderSlot(app.fileOpeners[0]!, { path: "docs/plan.md", source: { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null } as never, Original: () => null, experimental_lineRange: null }, { sdk: sdk as never, settings: { autosave: options.autosave ?? true }, rpc: calls as never, composer: { text: options.draft ?? "" } });
    await view.findByText("Plan");
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 30))));
    const editor = () => (view.getByLabelText("Document") as HTMLElement & { editor: Editor }).editor;
    const click = (name: string | RegExp, index = 0) => act(async () => void (view.getAllByRole("button", { name })[index]!.click(), await new Promise((resolve) => setTimeout(resolve, 20))));
    const select = (word: string) =>
      act(() => {
        let from = -1;
        editor().state.doc.descendants((node, pos) => void (from < 0 && node.isText && node.text!.includes(word) && (from = pos + node.text!.indexOf(word))));
        editor().view.focus();
        editor().commands.setTextSelection({ from, to: from + word.length });
      });
    return {
      view,
      editor,
      click,
      select,
      chat: () => view.inspection.composer,
      marked: () => Array.from(view.container.querySelectorAll(".bbmd-note")).map((mark) => mark.textContent),
      note: async (word: string, text: string) => {
        select(word);
        await click("Add note");
        act(() => void fireEvent.change(view.getByLabelText("Note for the agent"), { target: { value: text } }));
        await click("Add note");
      },
      rows: () => view.getAllByRole("listitem").filter((row) => row.closest("[aria-label=Notes]")).map((row) => `${row.querySelector("span")!.textContent}: ${row.querySelector("div button")!.textContent} / ${row.querySelector("p")!.textContent}`),
      signal: () => view.behavior.emitRealtime("notes-changed", { host: "host_1", path: "/repo/docs/plan.md" }),
    };
  };
  return { host, disk, failing, show, list: () => rpc("note_list", { host: "host_1", path: "/repo/docs/plan.md" }) as Promise<Note[]>, run: (...args: string[]) => host.harness.behavior.runCli(args, {}) };
};

describe("notes in the app", () => {
  it("puts all new notes in the chat as one message, and shows what the agent has done", async () => {
    const app = await start({ draft: "Hi" });
    const s = await app.show();
    expect(s.view.queryByRole("button", { name: /^Notes/ })).toBeNull();
    await s.note("ship", "Say when.\nAnd who.");
    await s.note("First we", "Why?");
    expect(s.marked()).toEqual(["First we", "ship"]);
    // Above both: the lines are those of now.
    act(() => void s.editor().commands.insertContentAt(0, { type: "paragraph", content: [{ type: "text", text: "New." }] }));
    await s.click("Notes 2");
    expect(s.rows()).toEqual(["New: ship / Say when.\nAnd who.", "New: First we / Why?"]);
    await s.click("Put 2 notes in chat");
    const message =
      "I left 2 notes on `docs/plan.md`.\n\n**Note 2**, `docs/plan.md:5`\n> First we\n\nWhy?\n\n**Note 1**, `docs/plan.md:10`\n> *ship*\n\nSay when.\nAnd who.\n\nMark each one as done when you have dealt with it: `bb markwright done 2 1`.\n\n";
    expect(s.chat()).toMatchObject({ text: `Hi\n\n${message}`, focusCount: 1, submits: [] });
    await waitFor(() => expect(app.disk.content).toContain("New.\n"));
    expect(s.rows().map((row) => row.split(":")[0])).toEqual(["In chat", "In chat"]);
    expect(s.view.getByRole("button", { name: "No new notes" })).toHaveProperty("disabled", true);

    expect(await app.run("done", "2")).toMatchObject({ exitCode: 0, stdout: "Marked as done: 2.\n" });
    await act(async () => void s.signal());
    await waitFor(() => expect(s.rows()[1]).toContain("✓ Done"));
    expect(s.marked()).toEqual(["ship"]);
    // Only those that are new again.
    await s.click("Reopen", 1);
    await s.click("Put 1 note in chat");
    expect(s.chat().text.slice(`Hi\n\n${message}`.length)).toMatch(/^I left a note on `docs\/plan.md`\.\n\n\*\*Note 2\*\*, `docs\/plan.md:5`\n> First we\n\nWhy\?\n\nMark it as done when you have dealt with it: `bb markwright done 2`\.\n\n$/);
    await s.click("Remove");
    expect((await app.list()).map(({ id }) => id)).toEqual([2]);
    s.view.lifecycle.unmount();
  });

  it("keeps a note whose text the agent rewrote, and finds the others after the view was opened again", async () => {
    const app = await start({ autosave: false });
    const s = await app.show();
    await s.note("we wait", "Shorter.");
    await s.note("two", "Which?");
    await s.note("Last we ", "All of us?");
    Object.assign(app.disk, { content: FILE.replace("First we wait.", "Begin.").replace("Last we ", "Then you "), sha256: "sha_agent" });
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await s.view.findByText("Begin.");
    await s.click("Keep all");
    expect(s.marked()).toEqual(["two"]); // between two changes, and still there
    await act(async () => app.run("done", "3"));
    s.view.lifecycle.unmount();

    const again = await app.show();
    expect(again.marked()).toEqual(["two"]);
    act(() => void again.editor().commands.insertContentAt(0, { type: "paragraph", content: [{ type: "text", text: "New." }] }));
    await again.click("Notes 2");
    await again.click("we wait");
    expect(again.view.getByText(/has changed or is gone/)).toBeTruthy();
    await again.click("two");
    expect(again.editor().state.doc.textBetween(again.editor().state.selection.from, again.editor().state.selection.to)).toBe("two");
    await again.click("Put 2 notes in chat");
    expect(again.chat().text).toContain("I left 2 notes on `docs/plan.md` (not saved yet).\n\n**Note 2**, `docs/plan.md:8`\n> * two\n\nWhich?\n\n**Note 1**, `docs/plan.md` (this text has changed since)\n> we wait\n\nShorter.\n\n");
    await again.click("Source");
    expect(again.view.getByText("Switch to Rich to send your notes.")).toBeTruthy();
    again.view.lifecycle.unmount();
  });

  it("stays on text that another program edits a little", async () => {
    const app = await start();
    const s = await app.show();
    await s.note("First we wait", "Why?");
    Object.assign(app.disk, { content: FILE.replace("we wait", "we all wait"), sha256: "sha_agent" });
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(s.marked()).toEqual(["First we all wait"]));
    s.view.lifecycle.unmount();
  });

  it("keeps its place between two changes that ⌘Z takes back, and brings back", async () => {
    const app = await start({ file: "# Plan\n\nAbove.\n\nThe same words.\n\nBelow.\n" });
    const s = await app.show();
    await s.note("same words", "Why?");
    Object.assign(app.disk, { content: app.disk.content.replace("Above.", "New.\n\nAbove!").replace("Below", "Under"), sha256: "sha_agent" });
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(s.editor().state.doc.textContent).toContain("Under"));
    for (const go of ["undo", "redo", "undo"] as const) {
      await act(async () => void s.editor().commands[go]());
      expect([go, s.marked()]).toEqual([go, ["same words"]]);
    }
    s.view.lifecycle.unmount();
  });

  it("never goes to the same words somewhere else", async () => {
    const table = "|Task|State|\n|-|-|\n|Write|In progress|\n|Check|In progress|\n";
    const app = await start({ file: `# Plan\n\n${table}` });
    const s = await app.show();
    await s.note("In progress", "Since when?"); // of the first row
    const outside = async (content: string, sha256: string) => {
      Object.assign(app.disk, { content, sha256 });
      await act(async () => void window.dispatchEvent(new Event("focus")));
      await waitFor(() => expect(s.view.getByRole("button", { name: "Keep all" })).toBeTruthy());
      await s.click("Keep all");
    };
    const row = () => s.view.container.querySelector(".bbmd-note")?.closest("tr")?.textContent ?? null;
    await outside(app.disk.content.replace("|Check|", "|Look|"), "sha_a");
    expect(row()).toBe("WriteIn progress");
    await outside(app.disk.content.replace("|Write|In", "|Written|In"), "sha_b"); // right beside it
    expect(row()).toBe("WrittenIn progress");
    await outside(app.disk.content.replace("|Written|In progress|", "|Written|Done|"), "sha_c");
    expect(row()).not.toBe("LookIn progress");
    s.view.lifecycle.unmount();
    const again = await app.show();
    expect(again.marked()).toEqual([]);
    again.view.lifecycle.unmount();
  });

  it("is on all cells that were picked", async () => {
    const app = await start({ file: "# Plan\n\n|a|b|\n|-|-|\n|1|2|\n|3|4|\n" });
    const s = await app.show();
    const cells: number[] = [];
    s.editor().state.doc.descendants((node, pos) => void (node.type.name === "tableCell" && cells.push(pos)));
    act(() => {
      const { state, view } = s.editor();
      view.focus();
      view.dispatch(state.tr.setSelection(CellSelection.create(state.doc, cells[0]!, cells[3]!) as never));
    });
    await s.click("Add note");
    act(() => void fireEvent.change(s.view.getByLabelText("Note for the agent"), { target: { value: "Why?" } }));
    await s.click("Add note");
    await s.click("Notes 1");
    await s.click("Put 1 note in chat");
    expect(s.chat().text).toContain("`docs/plan.md:5-6`\n> |1|2|\n> |3|4|\n");
    s.view.lifecycle.unmount();
  });

  it("keeps what was typed when the note can't be kept, and follows the text meanwhile", async () => {
    const app = await start();
    const s = await app.show();
    app.failing.add = true;
    await s.note("ship", "Say when.");
    expect(s.view.getByRole("alert").textContent).toBe("Couldn't keep the note: no room");
    expect(s.view.getByLabelText("Note for the agent")).toHaveProperty("value", "Say when.");
    Object.assign(app.disk, { content: `Above.\n\n${FILE}`, sha256: "sha_agent" });
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await s.view.findByText("Above.");
    app.failing.add = false;
    await s.click("Add note");
    expect(s.view.queryByLabelText("Note for the agent")).toBeNull();
    expect(await app.list()).toMatchObject([{ words: "ship", note: "Say when.", state: "new" }]);
    await s.note("two", "x");
    s.select("one");
    await s.click("Add note");
    expect(s.marked()).toEqual(["one", "two", "ship"]);
    await s.click("Cancel");
    expect(s.marked()).toEqual(["two", "ship"]);
    s.view.lifecycle.unmount();
  });
});

it("bb markwright done says which note isn't there, and marks none", async () => {
  const app = await start();
  const s = await app.show();
  await s.note("ship", "Say when.");
  for (const args of [["done", "1", "7"], ["done", "x"], ["done"]]) {
    const result = await app.run(...args);
    expect(result.exitCode).not.toBe(0);
    if (args[1]) expect(result.stderr).toContain(`There is no note ${args.at(-1)}.`);
  }
  expect(await app.list()).toMatchObject([{ state: "new" }]);
  s.view.lifecycle.unmount();
});
