// The sheet window, from the first key to the saved file.
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { turned } from "../files/sheet/edit";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const source: PluginFileOpenerProps["source"] = { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null };
beforeEach(() => {
  // jsdom lays nothing out, and the grid draws only what is on the screen.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

let opened = 0;
/** A file of its own each time: the place in a file is kept. */
async function open(first: string, path = `a${(opened += 1)}.csv`) {
  const disk = { content: first, sha: 1 };
  const read = async () => ({ content: disk.content, contentEncoding: "utf8" as const, sha256: `sha_${disk.sha}`, sizeBytes: 1, path });
  const write = vi.fn(async ({ content }: { content: string }) => {
    disk.content = content;
    disk.sha += 1;
    return { outcome: "written" as const, sha256: `sha_${disk.sha}`, sizeBytes: 1 };
  });
  const app = await loadPluginApp(() => import("../app"));
  const registration = app.fileOpeners.find(({ id }) => id === "files")!;
  const sdk = { environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) }, files: { read, write } };
  const view = renderSlot(registration, { path, source, Original: () => null, experimental_lineRange: null }, { sdk: sdk as never, settings: {} });
  const field = await waitFor(() => view.container.querySelector<HTMLTextAreaElement>(".bbmd-sheet-input") ?? Promise.reject(new Error("no field yet")), { timeout: 5000 });
  const cell = (name: string) => view.container.querySelector(`[aria-label="${name}"], [aria-label^="${name}:"]`)?.textContent;
  const key = (key: string, more = {}) => act(async () => void fireEvent.keyDown(field, { key, ...more }));
  const type = async (text: string) => {
    await act(async () => void fireEvent.change(field, { target: { value: text } }));
    await key("Enter");
  };
  return { view, disk, write, field, cell, key, type };
}

it("types, calculates, undoes and saves only what was changed", async () => {
  const { disk, write, cell, key, type } = await open('name,"units"\r\npen,2\r\ncup,3\r\n');
  expect([cell("A1"), cell("B2")]).toEqual(["name", "2"]);
  await key("ArrowDown");
  await key("ArrowRight");
  await type("40");
  expect(cell("B2")).toBe("40");
  await key("ArrowDown");
  await type("=SUM(B2:B3)");
  expect(cell("B4")).toBe("43");
  await key("z", { ctrlKey: true });
  expect(cell("B4") ?? "").toBe("");
  await key("z", { ctrlKey: true });
  expect(cell("B2")).toBe("2");
  await key("z", { ctrlKey: true, shiftKey: true });
  await key("s", { ctrlKey: true });
  await waitFor(() => expect(write).toHaveBeenCalled(), { timeout: 5000 });
  expect(disk.content).toBe('name,"units"\r\npen,40\r\ncup,3\r\n');
});

it("keeps rows together when one column is sorted", async () => {
  const { view, cell, key } = await open("name,n\nzed,1\namy,3\nbob,2\n");
  await key("ArrowRight");
  await key(" ", { ctrlKey: true }); // the whole column
  await act(async () => void fireEvent.click(view.getByRole("button", { name: "Sort" })));
  await act(async () => void fireEvent.click(view.getByRole("menuitem", { name: "A to Z" })));
  expect(["A1", "B1", "A2", "B2", "A3", "B3", "A4", "B4"].map(cell)).toEqual(["name", "n", "zed", "1", "bob", "2", "amy", "3"]);
});

it("has the keys people know for lines, and turns pasted rows into columns", async () => {
  const { cell, key } = await open("a,b\n1,2\n3,4\n");
  await key("ArrowDown");
  await key("=", { ctrlKey: true, altKey: true, code: "Equal" });
  expect([cell("A2") ?? "", cell("A3")]).toEqual(["", "1"]);
  await key("-", { ctrlKey: true, altKey: true, code: "Minus" });
  expect(cell("A2")).toBe("1");
  expect(turned([["a", "b"], ["1"]])).toEqual([["a", "1"], ["b", ""]]);
});

it("keeps both conditions of a filter", async () => {
  const { view, cell, key } = await open("n,k\n1,a\n5,b\n9,c\n");
  await key("l", { ctrlKey: true, shiftKey: true });
  const press = (name: string) => act(async () => void fireEvent.click(view.getByRole("button", { name })));
  const set = (label: string, value: string) => act(async () => void fireEvent.change(view.getByLabelText(label), { target: { value } }));
  await press("Filter column A");
  await set("Condition", ">");
  await set("Value", "1");
  await set("Second condition", "<");
  await set("Second value", "9");
  await press("Apply");
  expect([cell("A2"), cell("A3"), cell("A4")]).toEqual([undefined, "5", undefined]);
  await press("Filter column A");
  await press("Apply");
  expect([cell("A2"), cell("A3"), cell("A4")]).toEqual([undefined, "5", undefined]);
});

it("opens where the user was", async () => {
  const first = await open("a,b\n1,2\n3,4\n", "same.csv");
  await first.key("ArrowDown");
  await first.key("ArrowRight");
  first.view.unmount();
  const again = await open("a,b\n1,2\n3,4\n", "same.csv");
  await again.type("9");
  expect(again.cell("B2")).toBe("9");
});
