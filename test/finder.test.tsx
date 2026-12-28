// Finding a tool by its name: from the toolbar, its menus and the right-click menu.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Tool } from "../editor/Tool";
import type { MoreTools } from "../files/kit/finder";
import { later } from "../files/kit/later";
import { FinderList, search, toolsIn } from "../files/kit/FinderList";
import { Drop } from "../files/kit/popup";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) });
beforeEach(() => store.clear());
afterEach(cleanup);

function bar() {
  const [bold, all, center, copy] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
  const more: MoreTools = new Set([{ current: () => [{ label: "Copy", keys: "⌘C", run: copy }, { label: "Bold (from the menu)", disabled: true }, { label: "Clear", items: [{ label: "Looks" }] }] }]);
  const { container } = render(<div>
    <Tool icon="bold" title="Bold (⌘B)" active run={bold} />
    <Drop title="Merge cells" items={[{ label: "Merge all", run: all }, { label: "Split", disabled: true }]} />
    <Drop title="Alignment" items={[{ label: "Middle", run: center }]} />
    <button type="button" id="at">at</button>
  </div>);
  return { container, more, bold, all, center, copy };
}

it("knows the tools of the bar, of its menus and of the right-click menu", () => {
  const { container, more } = bar();
  expect(toolsIn(container, more).map(({ label, group, keys, on, disabled }) => [label, group, keys, on, disabled])).toEqual([
    ["Bold", "", "⌘B", true, false],
    ["Merge all", "Merge cells", null, undefined, false],
    ["Split", "Merge cells", null, undefined, true],
    ["Middle", "Alignment", null, undefined, false],
    ["Copy", "", "⌘C", undefined, false],
    ["Bold (from the menu)", "", null, undefined, true],
    ["Looks", "Clear", null, undefined, false],
  ]);
});

it("finds by any words, other names, and puts what can't be used last", () => {
  const { container, more } = bar();
  const names = (text: string) => search(toolsIn(container, more), text).map(({ label }) => label);
  expect(names("bold")).toEqual(["Bold", "Bold (from the menu)"]);
  expect(names("cells mer")).toEqual(["Merge all", "Split"]);
  expect(names("strong")[0]).toBe("Bold");
  expect(names("zebra")).toEqual([]);
});

it("runs what is chosen with the keys, and has it first the next time", async () => {
  const { container, more, all } = bar();
  const open = () => render(<FinderList root={container} more={more} at={document.getElementById("at")!} onClose={() => {}} />);
  const first = open();
  const input = screen.getByRole("combobox", { name: "Find a tool" });
  fireEvent.change(input, { target: { value: "merge" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await vi.waitFor(() => expect(all).toHaveBeenCalledOnce());
  first.unmount();
  open();
  expect(screen.getAllByRole("option")[0]!.textContent).toContain("Merge all");
});

it("leaves the document as it is when a part of the plugin is gone after an update", async () => {
  const closed = vi.fn();
  const Part = later<{ onClose(): void }>(() => Promise.reject(new Error("Failed to fetch dynamically imported module")));
  render(<><p>My text</p><Suspense><Part onClose={closed} /></Suspense></>);
  await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce());
  expect(screen.getByText("My text")).toBeTruthy();
});
