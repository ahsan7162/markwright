// The JSON editor in its window: what is saved is the file with only the edit in it.
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readDoc } from "../files/json/doc";
import { sourceOf } from "../files/json/edit";
import { atPlace, placeText, stepsOf } from "../files/json/path";
import { nodeAt } from "../files/json/state";
import { AUTOSAVE_MS } from "../opener/document-session";
import { FILE_CHANGED } from "../watch/contract";

afterEach(cleanup);
Element.prototype.scrollIntoView = () => {};
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
const TEXT = '{\r\n  // the name\r\n  "name": "old",\r\n  "big": 12345678901234567890,\r\n  "users": [{ "id": 1.50 }, { "id": 2, },],\r\n}\r\n';

async function open(first: string, path = "a.jsonc") {
  const disk = { content: first, sha: 1 };
  const read = vi.fn(async () => ({ content: disk.content, contentEncoding: "utf8" as const, sha256: `sha_${disk.sha}`, sizeBytes: 1, path }));
  const write = vi.fn(async ({ content }: { content: string }) => {
    Object.assign(disk, { content, sha: disk.sha + 1 });
    return { outcome: "written" as const, sha256: `sha_${disk.sha}`, sizeBytes: 1 };
  });
  const app = await loadPluginApp(() => import("../app"));
  const registration = app.fileOpeners.find(({ id }) => id === "files")!;
  const sdk = { environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) }, files: { read, write } };
  const view = renderSlot(registration, { path, source: { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null }, Original: () => <div>BB PREVIEW</div>, experimental_lineRange: null }, { sdk: sdk as never, composer: { text: "" }, rpc: { file_watch: () => ({ live: true }) } as never });
  return { view, disk, write };
}
const press = (element: Element, key: string, more = {}) => act(() => void fireEvent.keyDown(element, { key, ...more }));
const saved = (write: { mock: { calls: unknown[] } }, times: number) => waitFor(() => expect(write.mock.calls.length).toBe(times), { timeout: AUTOSAVE_MS + 3000 });

describe("a JSON file", () => {
  it("is changed in the tree, only where it was edited, and back", { timeout: 15_000 }, async () => {
    const { view, disk, write } = await open(TEXT);
    const tree = await view.findByRole("tree", {}, { timeout: 5000 });
    press(tree, "ArrowDown");
    press(tree, "Enter");
    const field = tree.parentElement!.querySelector<HTMLInputElement>("[role=tree] input:not([type=checkbox]), [role=tree] textarea")!;
    fireEvent.change(field, { target: { value: 'new "one"' } });
    press(field, "Enter");
    await saved(write, 1);
    expect(disk.content).toBe(TEXT.replace('"old"', '"new \\"one\\""'));
    press(view.getByRole("tree"), "z", { metaKey: true });
    await saved(write, 2);
    expect(disk.content).toBe(TEXT);
  });

  it("keeps what was typed in the source when the view changes at once, with one undo for both", { timeout: 15_000 }, async () => {
    const { view, disk, write } = await open(TEXT);
    await view.findByRole("tree", {}, { timeout: 5000 });
    fireEvent.click(view.getByRole("button", { name: "Source" }));
    const source = await waitFor(() => {
      const field = view.container.querySelector<HTMLTextAreaElement>(".bbmd-source textarea");
      expect(field?.value).toContain("name");
      return field!;
    });
    fireEvent.change(source, { target: { value: source.value.replace('"old"', '"typed"') } });
    fireEvent.click(view.getByRole("button", { name: "Tree" }));
    const tree = await view.findByRole("tree");
    expect(tree.textContent).toContain("typed");
    press(tree, "ArrowDown");
    press(tree, "Delete");
    await waitFor(() => expect(disk.content).not.toContain('"name"'), { timeout: AUTOSAVE_MS + 3000 });
    expect(disk.content).toContain('"big": 12345678901234567890,\r\n');
    expect(disk.content.replace(/\r\n/g, "")).not.toContain("\n");
    press(view.getByRole("tree"), "z", { metaKey: true });
    press(view.getByRole("tree"), "z", { metaKey: true });
    await waitFor(() => expect(disk.content).toBe(TEXT), { timeout: AUTOSAVE_MS + 3000 });
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("copies a value, and puts it in the chat with its path", async () => {
    const { view } = await open(TEXT);
    const tree = await view.findByRole("tree", {}, { timeout: 5000 });
    press(tree, "ArrowDown");
    press(tree, "ArrowDown");
    press(tree, "c", { metaKey: true });
    await waitFor(() => expect(view.inspection.experimental_clipboardWrites.at(-1)?.text).toBe("12345678901234567890"));
    fireEvent.click(view.getByRole("button", { name: /Quote the value/ }));
    await waitFor(() => expect(view.inspection.composer.text).toContain("$.big"));
    expect(view.inspection.composer.text).toContain("> 12345678901234567890");
  });

  it("with a mistake opens as text, with the place", async () => {
    const { view, write } = await open('{\n  "a": 1\n  "b": 2\n}\n', "a.json");
    expect(await view.findByRole("button", { name: /Go to it/ }, { timeout: 5000 })).toBeTruthy();
    expect(view.getByText(/Line 3/i)).toBeTruthy();
    expect(write).not.toHaveBeenCalled();
  });
});

it("puts an edit and a change by another program together", { timeout: 15_000 }, async () => {
  const { view, disk } = await open(TEXT);
  const tree = await view.findByRole("tree", {}, { timeout: 5000 });
  press(tree, "ArrowDown");
  press(tree, "Delete");
  const theirs = TEXT.replace('"id": 1.50', '"id": 9.90');
  Object.assign(disk, { content: theirs, sha: 7 });
  await view.behavior.emitRealtime(FILE_CHANGED, { host: "host_1", path: "/repo/a.jsonc" });
  await waitFor(() => expect(disk.content).not.toContain('"name"'), { timeout: AUTOSAVE_MS + 3000 });
  expect(disk.content).toContain('[{ "id": 9.90 }, { "id": 2, },],\r\n}\r\n');
});

describe("a file with JSON on each line", () => {
  const LINES = '{"id":1,"text":"one"}\n\n{"id":2,"text":"two","more":{"deep":[true]}}\r\n{"id":3,"te';

  it("is a table that names lines, and leaves out one that is half written", { timeout: 15_000 }, async () => {
    const { view, write } = await open(LINES, "log.jsonl");
    const grid = await view.findByRole("grid", {}, { timeout: 5000 });
    expect(grid.textContent).toContain("two");
    expect(view.getByText(/1 line can’t be read/)).toBeTruthy();
    press(grid, "ArrowDown");
    press(grid, "ArrowRight");
    expect(view.getByText("line 3, $.text")).toBeTruthy();
    press(grid, "Delete");
    press(grid, "x");
    fireEvent.click(view.getByRole("button", { name: "Edit in Source" }));
    await view.findByLabelText("JSON source");
    expect(write).not.toHaveBeenCalled();
  });

  it("finds a place again as it was named", () => {
    const doc = readDoc(LINES, "/log.jsonl");
    expect(doc.lines).toEqual([1, 3]);
    const deep = atPlace(doc, "line 3, $.more.deep[0]")!;
    expect(sourceOf(doc, deep)).toBe("true");
    expect(placeText(doc, stepsOf(deep))).toBe("line 3, $.more.deep[0]");
    expect(sourceOf(doc, atPlace(doc, "lines 1-3")!)).toBe('{"id":1,"text":"one"}');
    expect(nodeAt(doc.root, 0)).toBe(doc.root!.children![0]);
    expect(doc.problems).toHaveLength(1);
    expect(readDoc("", "/a.ndjson")).toMatchObject({ broken: false, root: undefined });
  });
});
