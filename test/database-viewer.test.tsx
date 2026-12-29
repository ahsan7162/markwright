// The database viewer in its window, with the server's real part behind it.
import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import plugin from "../server";
import { FILE_CHANGED } from "../watch/contract";

const root = mkdtempSync(join(tmpdir(), "markwright-viewer-"));
const path = join(root, "shop.db");
const host = createFakePluginHost({ pluginId: "markwright", sdk: { system: { config: async () => ({ primaryHostId: "host_1" }) } } as never });
let db: Database.Database;
beforeAll(async () => {
  await plugin(host.bb);
  db = new Database(path);
  db.exec("PRAGMA journal_mode = WAL; CREATE TABLE a_people (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE orders (id INTEGER PRIMARY KEY, person INTEGER REFERENCES a_people, note TEXT); INSERT INTO a_people VALUES (1, 'Zoe'), (2, 'Bob'); INSERT INTO orders VALUES (1, 2, NULL), (2, 1, '')");
});
afterEach(cleanup);
afterAll(async () => {
  db.close();
  await host.harness.lifecycle.dispose();
  rmSync(root, { recursive: true });
});
Element.prototype.scrollIntoView = () => {};

async function open() {
  const app = await loadPluginApp(() => import("../app"));
  const registration = app.fileOpeners.find(({ id }) => id === "files")!;
  const sdk = { environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: root }) } };
  const rpc = { database_ask: (input: unknown) => host.harness.behavior.callRpc("database_ask", input as never), file_watch: () => ({ live: true }) };
  const view = renderSlot(registration, { path: "shop.db", source: { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null }, Original: () => <div>BB PREVIEW</div>, experimental_lineRange: null }, { sdk: sdk as never, rpc: rpc as never, composer: { text: "" } });
  const grid = (table: string) => view.findByRole("grid", { name: `Rows of ${table}` }, { timeout: 8000 });
  return { view, grid };
}

it("shows a table, follows a link to another, and shows what another program adds", { timeout: 20_000 }, async () => {
  const { view, grid } = await open();
  await within(await grid("a_people")).findByText("Zoe");
  fireEvent.click(view.getByRole("button", { name: /^orders/ }));
  const orders = within(await grid("orders"));
  expect((await orders.findAllByText("NULL")).length).toBe(1); // the empty text is not one
  // The links come with the structure of the table, after its rows.
  fireEvent.click(await waitFor(async () => (await grid("orders")).querySelector("[data-link]") ?? Promise.reject(new Error("no link yet"))));
  const people = await grid("a_people");
  await within(people).findByText("Bob");
  expect(within(people).queryByText("Zoe")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "Clear" }));
  await within(await grid("a_people")).findByText("Zoe");

  db.exec("INSERT INTO a_people VALUES (3, 'Added later')");
  await view.behavior.emitRealtime(FILE_CHANGED, { host: "host_1", path });
  await waitFor(() => expect(within(view.getByRole("grid")).getByText("Added later")).toBeTruthy(), { timeout: 5000 });
});

it("copies the chosen cells, and puts them in the chat with their place", { timeout: 20_000 }, async () => {
  const { view, grid } = await open();
  const people = await grid("a_people");
  await within(people).findByText("Bob");
  fireEvent.keyDown(people, { key: "ArrowRight", shiftKey: true });
  fireEvent.keyDown(people, { key: "ArrowDown", shiftKey: true });
  fireEvent.keyDown(people, { key: "c", metaKey: true });
  const copied = () => view.inspection.experimental_clipboardWrites.at(-1)?.text;
  await waitFor(() => expect(copied()).toBe("1\tZoe\n2\tBob"));
  fireEvent.contextMenu(people.querySelector("[data-at]") ?? people);
  fireEvent.click(await view.findByRole("menuitem", { name: /Quote in the chat/ }));
  await waitFor(() => expect(view.inspection.composer.text).toContain("shop.db"));
  expect(view.inspection.composer.text).toMatch(/a_people[^]*> id,name\n> 1,Zoe\n> 2,Bob/);
});

it("finds its tools by name, those of a column's menu too", { timeout: 20_000 }, async () => {
  const { view, grid } = await open();
  await within(await grid("a_people")).findByText("Zoe");
  fireEvent.keyDown(await grid("a_people"), { key: "/", ctrlKey: true });
  fireEvent.change(await view.findByRole("combobox", { name: "Find a tool" }), { target: { value: "z to a" } });
  expect(view.getAllByRole("option")[0]!.textContent).toContain("Sort Z to A");
});

it("runs the statement with the caret, adds up what is chosen, and sorts the result", { timeout: 20_000 }, async () => {
  const { view, grid } = await open();
  await grid("a_people");
  fireEvent.click(view.getByRole("button", { name: "SQL" }));
  const field = (await view.findByLabelText("SQL", { selector: "textarea" })) as HTMLTextAreaElement;
  const text = "SELECT 'other';\nSELECT id * 10 AS ten FROM orders;";
  fireEvent.input(field, { target: { value: text } });
  field.setSelectionRange(text.length - 5, text.length - 5);
  fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
  const result = await view.findByRole("grid", { name: "Result" }, { timeout: 8000 });
  await within(result).findByText("10");
  expect(view.getByText("Statement 2 of 2")).toBeTruthy();
  fireEvent.keyDown(result, { key: "ArrowDown", shiftKey: true });
  await view.findByRole("button", { name: "Sum: 30" });
  fireEvent.keyDown(result, { key: "ArrowUp" });
  fireEvent.contextMenu(result.querySelector("[data-at]") ?? result);
  fireEvent.click(await view.findByRole("menuitem", { name: /Only rows without it/ }));
  await waitFor(() => expect(within(view.getByRole("grid")).queryAllByText(/^(10|20)$/)).toHaveLength(1));
});
