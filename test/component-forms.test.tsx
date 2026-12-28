// Components of an MDX file: changed in a form, put in from the `/` menu, by the docs tool of the project.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { installTestPluginRuntime } from "@get-bb/plugin-sdk/testing/app";
import type { Editor } from "@tiptap/core";
import { createRef } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { componentItems, importedIn, type DocsTool } from "../editor/component-catalog";
import { RichEditor } from "../editor/RichEditor";
import { openFile } from "../fidelity/document";
import { mdxProblem } from "../fidelity/mdx-check";
import { findTool, toolOf } from "../opener/docs-tool";
import type { Writer } from "../opener/document-session";
import type { ResolvedFile } from "../opener/resolve-file";

Element.prototype.scrollIntoView = () => {};
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
document.elementFromPoint = () => null;
beforeAll(() => void installTestPluginRuntime());
afterEach(cleanup);

async function mount(text: string) {
  const opened = openFile(text, "a.mdx");
  if (!opened.ok) throw new Error(opened.reason);
  const writer = createRef<Writer>();
  const view = render(<RichEditor text={text} opened={opened} writer={writer as never} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  const open = (raw: string) => {
    let at = -1;
    editor.state.doc.descendants((node, pos) => void (at < 0 && node.attrs.raw === raw && (at = pos)));
    const node = editor.state.doc.nodeAt(at)!;
    act(() => void editor.view.someProp("handleClickOn", (handle) => handle(editor.view, at, node, at, new MouseEvent("click"), true)));
  };
  const change = (values: Record<string, string>) => {
    for (const [label, value] of Object.entries(values)) fireEvent.change(view.getByLabelText(label), { target: { value } });
    fireEvent.click(view.getByRole("button", { name: "Apply" }));
  };
  return { view, editor, open, change, saved: async () => (await writer.current!.textForSave!()) };
}

describe("the form of a component", () => {
  it.each<[string, string, string, Record<string, string>, string]>([
    ["a text", '<Note title="A"  big>\n\nin\n\n</Note>\n', '<Note title="A"  big>', { title: 'Say "hi"' }, `<Note title='Say "hi"'  big>\n\nin\n\n</Note>\n`],
    ["from its closing tag", '<Note title="A">\n\nin\n\n</Note>\n', "</Note>", { title: "B" }, '<Note title="B">\n\nin\n\n</Note>\n'],
    ["code", "<Tabs items={['a']} />\n", "<Tabs items={['a']} />", { "items {code}": "['a', 'b']" }, "<Tabs items={['a', 'b']} />\n"],
    ["one less, one more", '<A b="1" c="2" />\n', '<A b="1" c="2" />', { b: "", "Add a setting": "d={3}" }, '<A c="2" d={3} />\n'],
    ["both quotes", '<A b="1" />\n', '<A b="1" />', { b: `it's "x"` }, `<A b={"it's \\"x\\""} />\n`],
    ["one of many", '<Cards>\n  <Card title="A" />\n</Cards>\n', '<Cards>\n  <Card title="A" />\n</Cards>', { "Card: title": "B" }, '<Cards>\n  <Card title="B" />\n</Cards>\n'],
    ["in a text", 'See <Badge text="new" /> now.\n', '<Badge text="new" />', { text: "old" }, 'See <Badge text="old" /> now.\n'],
    ["an import", "import A from 'a'\n\nText\n", "import A from 'a'", { "Code (never runs here)": "import A from 'b'" }, "import A from 'b'\n\nText\n"],
  ])("changes %s", async (_, text, raw, values, after) => {
    const { open, change, saved } = await mount(text);
    open(raw);
    change(values);
    expect(await saved()).toMatchObject({ text: after, proven: true });
    expect(mdxProblem(after)).toBeNull();
  });

  it("doesn't take what MDX would read as something else", async () => {
    const { view, open, change, saved } = await mount("<A b={1} />\n");
    open("<A b={1} />");
    for (const values of [{ "b {code}": "1} /> <X c={2" }, { "b {code}": "{" }, { "b {code}": "1", "Add a setting": "/><B" }] as Record<string, string>[]) {
      change(values);
      expect(view.getByRole("alert").textContent).toContain("MDX would read that differently");
    }
    expect((await saved()).text).toBe("<A b={1} />\n");
  });
});

describe("putting a component in", () => {
  const put = async (text: string, tool: DocsTool | null, name: string) => {
    cleanup();
    const { editor, saved } = await mount(text);
    act(() => void editor.commands.focus("end"));
    act(() => componentItems(editor.state.doc, tool).find(({ label }) => label === name)!.run(editor));
    const { from, to } = editor.state.selection;
    return { ...(await saved()), selected: editor.state.doc.textBetween(from, to) };
  };

  it("offers what the file imports, then the usual ones", () => {
    const opened = openFile("import A, { B as C, type D, e } from 'x'\nimport * as F from 'y'\nimport './z.css'\n\nText\n", "a.mdx");
    if (!opened.ok) throw new Error();
    expect(importedIn(opened.doc)).toEqual(["A", "C", "F"]);
    expect(componentItems(opened.doc, null).map(({ label }) => label)).toEqual(["A", "C", "F"]);
    expect(componentItems(opened.doc, "starlight").map(({ label }) => label)).toContain("Aside");
  });

  it("adds the import it needs, once", async () => {
    const first = await put("Text\n\nend\n", "starlight", "Aside");
    expect(first).toMatchObject({ selected: "Write here", proven: true, text: "import { Aside } from '@astrojs/starlight/components'\n\nText\n\nend\n\n<Aside type=\"note\">\n\nWrite here\n\n</Aside>\n" });
    const second = await put(first.text.replace("Write here", "x") + "\nend\n", "starlight", "Tabs");
    expect(second.text).toContain("import { Aside } from '@astrojs/starlight/components'\nimport { Tabs, TabItem } from '@astrojs/starlight/components'\n\nText");
    expect((await put("import { Aside } from 'mine'\n\nend\n", "starlight", "Aside")).text).not.toContain("starlight");
  });

  const all = (["docusaurus", "mintlify", "starlight", "nextra", "fumadocs"] as const).flatMap((tool) => {
    const opened = openFile("a\n", "a.mdx");
    return componentItems((opened as Extract<typeof opened, { ok: true }>).doc, tool).map(({ label }) => [tool, label] as const);
  });
  it.each(all)("%s: %s can be built", async (tool, name) => {
    const { text, proven } = await put("---\na: 1\n---\n\nend\n", tool, name);
    expect(proven).toBe(true);
    expect(text).toContain(`<${name}`);
    expect(mdxProblem(text)).toBeNull();
  });
});

describe("the docs tool", () => {
  let count = 0;
  const ask = async (path: string, disk: Record<string, string>, target: object = { kind: "workspace" }) => {
    const root = `/r${(count += 1)}`;
    const absPath = `${root}/${path}`;
    const file = { hostId: "h", absPath, rootPath: root, dir: absPath.slice(0, absPath.lastIndexOf("/")), target } as unknown as ResolvedFile;
    const list = vi.fn(async ({ query }: { query: string }) => ({ files: Object.keys(disk).filter((one) => one.includes(query)).map((one) => ({ path: one, name: one })), truncated: false }));
    await findTool({ files: { list, read: async ({ path: at }: { path: string }) => ({ content: disk[at.slice(root.length + 1)] }) } } as never, file);
    return [toolOf(file), list.mock.calls.length];
  };

  it.each<[string, Record<string, string>, unknown]>([
    ["docs/a.md", { "docusaurus.config.js": "x" }, { tool: "docusaurus", allMdx: true }],
    ["docs/a.md", { "docusaurus.config.ts": "markdown: { format: 'detect' }" }, { tool: "docusaurus", allMdx: false }],
    ["README.md", { "website/docusaurus.config.js": "x" }, null],
    ["docs/a.md", { "docs.json": "mintlify" }, null],
    ["docs/a.mdx", { "docs.json": '{"navigation": []}' }, { tool: "mintlify", allMdx: false }],
    ["docs/a.mdx", { "docs.json": "{}", "next.config.mjs": "import nextra" }, { tool: "nextra", allMdx: false }],
    ["web/docs/a.mdx", { "docusaurus.config.js": "x", "web/astro.config.mjs": "starlight()" }, { tool: "starlight", allMdx: false }],
  ])("of %s with %j", async (path, disk, found) => {
    expect((await ask(path, disk))[0]).toEqual(found);
  });

  it("is only looked for in a project, and never stops a file from opening", async () => {
    expect(await ask("a.mdx", {}, { kind: "host" })).toEqual([null, 0]);
    const file = { hostId: "h", absPath: "/q/a.mdx", rootPath: "/q", dir: "/q", target: { kind: "workspace" } } as ResolvedFile;
    await findTool({ files: {} } as never, file);
    await findTool({ files: { list: () => new Promise(() => {}) } } as never, file);
    expect(toolOf(file)).toBeNull();
  });
});
