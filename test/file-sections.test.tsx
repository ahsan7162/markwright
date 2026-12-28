// A file over 4 MB: one section of it opens for editing, and the rest is written back as it was.
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_RICH_BYTES, openDocument, saveWithProof, sharedCodec } from "../fidelity/document";
import { AUTOSAVE_MS } from "../opener/document-session";
import { Excerpt, fileSections } from "../opener/file-sections";

Element.prototype.scrollIntoView = () => {};
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
afterEach(cleanup);

const TEXT = "---\na: 1\n---\nIntro\n\n# A `x`\n\na [one][r]\n\n## B\n\n```\n# no\n```\n\nSet\n===\n\nin\n\n[r]: /r\n\n# A\nend";
const shown = (text: string) => fileSections(text, false).sections.map(({ level, title, from, to }) => [level, title, text.slice(from, to)]);

describe("the sections of a file", () => {
  it("are where Markdown has headings", () => {
    expect(shown(TEXT)).toEqual([
      [0, "Above the first heading", "---\na: 1\n---\nIntro\n\n"],
      [1, "A x", "# A `x`\n\na [one][r]\n\n## B\n\n```\n# no\n```\n\n"],
      [2, "B", "## B\n\n```\n# no\n```\n\n"],
      [1, "Set", "Set\n===\n\nin\n\n[r]: /r\n\n"],
      [1, "A", "# A\nend"],
    ]);
    expect(fileSections(TEXT, false).labels).toEqual(["r"]);
    expect(shown("Only text\n")).toEqual([]);
  });

  it("are the same with other line ends", () => {
    const mixed = `\uFEFF${TEXT.replace(/\n/g, "\r\n").replace("in\r\n", "in\n")}`;
    const lf = (rows: unknown[][]) => rows.map(([a, b, text]) => [a, b, String(text).replace(/\uFEFF|\r/g, "")]);
    expect(lf(shown(mixed))).toEqual(shown(TEXT));
    const { sections } = fileSections(mixed, false);
    expect(sections.filter(({ level }) => level < 2).map(({ from, to }) => mixed.slice(from, to)).join("")).toBe(mixed);
  });

  const excerpt = (title: string, text = TEXT) => new Excerpt(text, fileSections(text, false).sections.find((one) => one.title === title)!, false);

  it("go back in their place, with the heading below on its own lines", () => {
    const one = excerpt("A x");
    expect(one.whole(one.text)).toBe(TEXT);
    expect(one.whole("# New")).toBe(TEXT.replace(one.text, "# New\n\n"));
    const last = excerpt("A");
    expect(last.whole("# A\nmore\n")).toBe(TEXT.replace("# A\nend", "# A\nmore\n"));
  });

  it("are found again when the rest changes, and not guessed", () => {
    const one = excerpt("B");
    expect(one.moveTo(TEXT.replace("# no", "# yes"))).toContain("# yes");
    expect(one.moveTo(TEXT.replace("Intro", "Longer intro").replace("in\n", "changed\n"))).toContain("# no");
    expect(one.whole("## B\n\nnew")).toBe(TEXT.replace("Intro", "Longer intro").replace("in\n", "changed\n").replace("```\n# no\n```", "new"));
    expect(excerpt("B", TEXT).moveTo(`x${TEXT}\n\n## B\n`)).toBeNull();
    expect(excerpt("B").moveTo("x")).toBeNull();
  });

  it("keep their links to addresses elsewhere in the file", () => {
    const one = excerpt("A x");
    const opened = openDocument(one.text, sharedCodec(), { outside: ["r"] });
    if (!opened.ok) throw new Error(opened.reason);
    const { schema } = opened.doc.type;
    const doc = opened.doc.copy(opened.doc.content.replaceChild(1, schema.nodes.paragraph!.create(null, [...opened.doc.child(1).children, schema.text(" more")])));
    expect(saveWithProof(doc, opened.baseline, sharedCodec())).toMatchObject({ text: one.text.replace("[one][r]", "[one][r] more"), proven: true });
  });
});

describe("a file over 4 MB in the panel", () => {
  const filler = `${"Some words to fill it up. ".repeat(40)}\n\n`;
  const big = `# Log\n\n${Array.from({ length: 24 }, (_, i) => `## Day ${i}\n\nText ${i}\n\n${filler.repeat(180)}`).join("")}`;
  const setup = async () => {
    expect(big.length).toBeGreaterThan(MAX_RICH_BYTES);
    const disk = { content: big, sha256: "s0" };
    const write = vi.fn(async ({ content }: { content: string }) => {
      Object.assign(disk, { content, sha256: `w${write.mock.calls.length}` });
      return { outcome: "written" as const, sha256: disk.sha256, sizeBytes: content.length };
    });
    const sdk = {
      environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) },
      files: { read: async () => ({ ...disk, contentEncoding: "utf8" as const, sizeBytes: 1, path: "/repo/a.md" }), write, createPreview: async () => ({ baseUrl: "http://127.0.0.1/p/" }) },
    };
    const app = await loadPluginApp(() => import("../app"));
    const opener = app.fileOpeners.find(({ id }) => id === "rich-markdown")!;
    const view = renderSlot(opener, { path: "a.md", source: { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null }, Original: () => <p>BB PREVIEW</p>, experimental_lineRange: null }, { sdk: sdk as never });
    await view.findByText("BB PREVIEW");
    const open = async (name: string) => {
      fireEvent.change(view.getByLabelText("Find a section"), { target: { value: name } });
      act(() => view.getByRole("button", { name: new RegExp(`^${name}\\b`) }).click());
      return ((await view.findByLabelText("Document")) as HTMLElement & { editor: Editor }).editor;
    };
    return { view, disk, write, open };
  };
  const type = (editor: Editor, text: string) => act(() => editor.view.dispatch(editor.state.tr.insertText(text, 1)));

  it("edits one section, and takes in what others change around it", async () => {
    const { view, disk, write, open } = await setup();
    const editor = await open("Day 7");
    expect(editor.state.doc.firstChild!.textContent).toBe("Day 7");
    type(editor, "X ");
    await waitFor(() => expect(write).toHaveBeenCalled(), { timeout: AUTOSAVE_MS + 2000 });
    expect(disk.content).toBe(big.replace("## Day 7\n", "## X Day 7\n"));

    Object.assign(disk, { content: disk.content.replace("Text 3\n", "Text three\n"), sha256: "outside" });
    act(() => void window.dispatchEvent(new Event("focus")));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    type(editor, "Y ");
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2), { timeout: AUTOSAVE_MS + 2000 });
    expect(disk.content).toBe(big.replace("## Day 7\n", "## Y X Day 7\n").replace("Text 3\n", "Text three\n"));

    await act(async () => view.getByRole("button", { name: "All sections" }).click());
    expect(await view.findByText("BB PREVIEW")).toBeTruthy();
    fireEvent.change(view.getByLabelText("Find a section"), { target: { value: "Y X" } });
    expect(view.getByRole("button", { name: /^Y X Day 7/ })).toBeTruthy();
    view.lifecycle.unmount();
  }, 20_000);

  it("offers a part of a section that is too large itself, and goes to the source with the edits", async () => {
    const { view, open } = await setup();
    expect((view.getByRole("button", { name: /^Log/ }) as HTMLButtonElement).disabled).toBe(true);
    type(await open("Day 9"), "Z ");
    await act(async () => view.getByRole("button", { name: "Source" }).click());
    expect((view.getByLabelText("Markdown source") as HTMLTextAreaElement).value).toBe(big.replace("## Day 9\n", "## Z Day 9\n"));
    view.lifecycle.unmount();
  }, 20_000);
});
