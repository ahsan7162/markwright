// The window around the editors that aren't Markdown's, with the text editor in it.
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isBinary, KINDS, kindOf } from "../files/kinds";
import { mergeLines } from "../files/kit/merge";
import { Undo } from "../files/kit/undo";
import { log } from "../files/text/log";
import { AUTOSAVE_MS } from "../opener/document-session";
import { fileAt, type ResolvedFile } from "../opener/resolve-file";
import plugin from "../server";

afterEach(cleanup);
const source: PluginFileOpenerProps["source"] = { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null };
const Original = () => <div>BB PREVIEW</div>;

async function open(path: string, first: string, settings: Record<string, boolean> = {}) {
  const disk = { content: first, sha: 1 };
  const read = vi.fn(async () => ({ content: disk.content, contentEncoding: "utf8" as const, sha256: `sha_${disk.sha}`, sizeBytes: 1, path }));
  const write = vi.fn(async ({ content, expectedSha256 }: { content: string; expectedSha256?: string }) => {
    if (expectedSha256 !== `sha_${disk.sha}`) return { outcome: "conflict" as const, currentSha256: `sha_${disk.sha}` };
    disk.content = content;
    disk.sha += 1;
    return { outcome: "written" as const, sha256: `sha_${disk.sha}`, sizeBytes: 1 };
  });
  const app = await loadPluginApp(() => import("../app"));
  const registration = app.fileOpeners.find(({ id }) => id === "files")!;
  const sdk = { environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) }, files: { read, write } };
  const view = renderSlot(registration, { path, source, Original, experimental_lineRange: null }, { sdk: sdk as never, settings });
  return { view, disk, read, write, registration };
}

describe("the kinds of files", () => {
  it("each have a setting, and only their own extensions", async () => {
    const host = createFakePluginHost({ pluginId: "markwright" });
    await plugin(host.bb);
    const settings = host.harness.inspection.registrations.settingsDescriptors;
    for (const { setting } of KINDS) expect(settings[setting]).toMatchObject({ type: "boolean", default: true });
    await host.harness.lifecycle.dispose();
    const all = KINDS.flatMap(({ extensions }) => [...extensions]);
    expect(new Set(all).size).toBe(all.length);
    expect(all).not.toContain("md");
    expect([kindOf("a/B.XLSX")?.id, kindOf("x.ts"), kindOf("json")]).toEqual(["sheet", null, null]);
    expect(["a.xlsx", "a.DOCM", "a.pptx", "a.csv", "a.json"].map(isBinary)).toEqual([true, true, true, false, false]);
  });

  it("show bb's own preview, and read nothing, when turned off", async () => {
    const { view, read } = await open("notes.txt", "hello", { openText: false });
    expect(await view.findByText("BB PREVIEW")).toBeTruthy();
    expect(read).not.toHaveBeenCalled();
  });

  it("keep their extension in a copy", () => {
    const file: ResolvedFile = { hostId: "h", absPath: "/repo/a.csv", rootPath: "/repo", dir: "/repo", target: { kind: "workspace", environmentId: "e", path: "a.csv" } };
    expect([fileAt(file, "b").target.path, fileAt(file, "b.tsv").target.path, fileAt(file, "b.md").target.path]).toEqual(["b.csv", "b.tsv", "b.md.csv"]);
  });
});

describe("a text file", () => {
  it("opens, saves what was typed, and says what changed", async () => {
    const { view, write, disk } = await open("notes.txt", "one\ntwo\n");
    const field = (await view.findByLabelText("Text", { selector: "textarea" })) as HTMLTextAreaElement;
    expect(write).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "one\ntwo!\n" } });
    await waitFor(() => expect(disk.content).toBe("one\ntwo!\n"), { timeout: AUTOSAVE_MS + 2000 });
    await waitFor(() => expect(view.getByText("Saved: 1 line changed")).toBeTruthy());
  });

  it("says that something else changed the file, shows all of it, and takes it back", async () => {
    const { view, disk } = await open("told.txt", "one\ntwo\n");
    const field = (await view.findByLabelText("Text", { selector: "textarea" })) as HTMLTextAreaElement;
    const outside = async (content: string, sha: number) => {
      Object.assign(disk, { content, sha });
      await act(async () => void window.dispatchEvent(new Event("focus")));
      await waitFor(() => expect(field.value).toBe(content));
    };
    await outside("one\n2\n", 7);
    await outside("1\n2\n", 8);
    fireEvent.click(await view.findByRole("button", { name: "See what changed" }));
    await waitFor(() => expect(view.getByRole("button", { name: "Changed outside" })).toBeTruthy());
    fireEvent.click(view.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(disk.content).toBe("one\ntwo\n"), { timeout: AUTOSAVE_MS + 2000 });
    expect(view.queryByText("This file was changed outside Markwright.")).toBeNull();
  });

  it("isn't told about lines a program adds to a log", async () => {
    const { view, disk } = await open("grows.log", "one\n");
    const field = (await view.findByLabelText("Text", { selector: "textarea" })) as HTMLTextAreaElement;
    Object.assign(disk, { content: "one\ntwo\n", sha: 7 });
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(field.value).toBe("one\ntwo\n"));
    expect(view.queryByText("This file was changed outside Markwright.")).toBeNull();
  });

  it("joins what an agent wrote elsewhere in the file meanwhile, without asking", async () => {
    const { view, disk } = await open("notes.txt", "one\ntwo\nthree\nfour\n");
    const field = (await view.findByLabelText("Text", { selector: "textarea" })) as HTMLTextAreaElement;
    Object.assign(disk, { content: "one\ntwo\nthree\nfour, by the agent\n", sha: 7 });
    fireEvent.change(field, { target: { value: "one, by me\ntwo\nthree\nfour\n" } });
    await waitFor(() => expect(disk.content).toBe("one, by me\ntwo\nthree\nfour, by the agent\n"), { timeout: 4 * AUTOSAVE_MS });
    expect(view.queryByRole("alert")).toBeNull();
  });

  it("finds and replaces", async () => {
    const { view, disk } = await open("notes.txt", "a cat, a Cat\ncat\n");
    const field = (await view.findByLabelText("Text", { selector: "textarea" })) as HTMLTextAreaElement;
    act(() => void fireEvent.keyDown(field, { key: "f", metaKey: true }));
    fireEvent.change(view.getByLabelText("Find"), { target: { value: "cat" } });
    expect(view.getByText("1 of 3")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Match case" }));
    expect(view.getByText("1 of 2")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Replace" }));
    fireEvent.change(view.getByLabelText("Replace with"), { target: { value: "dog" } });
    fireEvent.click(view.getByRole("button", { name: "Replace all" }));
    await waitFor(() => expect(disk.content).toBe("a dog, a Cat\ndog\n"), { timeout: AUTOSAVE_MS + 2000 });
  });

  it("changes, moves and duplicates lines", async () => {
    const { view } = await open("notes.txt", "b\na\nc");
    const field = (await view.findByLabelText("Text", { selector: "textarea" })) as HTMLTextAreaElement;
    act(() => {
      field.setSelectionRange(0, 0);
      fireEvent.keyDown(field, { key: "ArrowDown", altKey: true });
    });
    expect(field.value).toBe("a\nb\nc");
    act(() => {
      field.setSelectionRange(4, 4);
      fireEvent.keyDown(field, { key: "d", metaKey: true });
    });
    expect(field.value).toBe("a\nb\nc\nc");
    act(() => {
      field.setSelectionRange(0, 7);
      fireEvent.keyDown(field, { key: "Tab" });
    });
    expect(field.value).toBe("  a\n  b\n  c\n  c");
  });
});

it("colours a log without losing any of it", () => {
  const line = '2026-12-01 10:00:01.5 ERROR "a b" at https://x.y/z took 5';
  const parts = log.partsOf(line, "", "");
  expect(parts.map(([text]) => text).join("")).toBe(line);
  expect(parts.find(([text]) => text === "ERROR")![1]).toBe("error");
});

it.each([
  ["a\nb\nc\nd", "A\nb\nc\nd", "a\nb\nc\nD", "A\nb\nc\nD"],
  ["a\nb\nc", "a\nb\nc\nmine", "theirs\na\nb\nc", "theirs\na\nb\nc\nmine"],
  ["a\nb\nc", "a\nX\nc", "a\nX\nc", "a\nX\nc"],
  ["a\nb\nc", "a\nX\nc", "a\nY\nc", null],
  ["a\nb\nc\nd\ne", "a\nc\nd\ne", "a\nb\nc\nd\nE", "a\nc\nd\nE"],
])("merges %j", (base, mine, theirs, merged) => expect(mergeLines(base, mine, theirs)).toBe(merged));

it("undoes in steps", () => {
  const undo = new Undo<number>();
  undo.push(1);
  undo.push(2, "type");
  undo.push(3, "type");
  expect([undo.undo(4), undo.undo(2), undo.undo(1), undo.redo(1), undo.redo(2), undo.redo(4)]).toEqual([2, 1, null, 2, 4, null]);
});
