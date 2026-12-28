// @vitest-environment node
// The server's part of the database viewer, with real databases on the disk.
import Database from "better-sqlite3";
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Answer, Ask, Asks, View } from "../files/database/contract";
import { LIMITS } from "../files/database/server";
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import plugin from "../server";
import { watchFile } from "../watch/server";

const root = mkdtempSync(join(tmpdir(), "markwright db %41#?-"));
const host = createFakePluginHost({ pluginId: "markwright", sdk: { system: { config: async () => ({ primaryHostId: "host_1" }) } } as never });
beforeAll(() => plugin(host.bb));
afterAll(async () => {
  await host.harness.lifecycle.dispose();
  rmSync(root, { recursive: true });
});

type Reply = { answer?: unknown; error?: string; at?: number };
const call = (path: string, ask: Ask, from = "host_1") => host.harness.behavior.callRpc("database_ask", { host: from, path, ask }) as Promise<Reply>;
async function get<Name extends keyof Asks>(path: string, name: Name, ask: Asks[Name][0]): Promise<Answer<Name>> {
  const { answer, error } = await call(path, { do: name, ...ask } as Ask);
  if (error) throw new Error(error);
  return answer as Answer<Name>;
}
const at = (name: string) => join(root, name);
const view = (table: string, rest: Partial<View> = {}): View => ({ table, filters: [], sort: null, ...rest });
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

beforeAll(() => {
  const db = new Database(at("shop.db"));
  db.exec(`
    CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT NOT NULL DEFAULT 'x''y', "odd ""name" TEXT, loud TEXT GENERATED ALWAYS AS (upper(name)) VIRTUAL);
    CREATE TABLE orders (id INTEGER PRIMARY KEY, person INTEGER REFERENCES people, amount REAL, big INTEGER, data BLOB, note TEXT, FOREIGN KEY (person) REFERENCES people ON DELETE CASCADE);
    CREATE UNIQUE INDEX by_amount ON orders (amount DESC, id) WHERE amount > 0;
    CREATE VIEW rich AS SELECT name, sum(amount) AS total FROM people JOIN orders ON person = people.id GROUP BY people.id;
    CREATE TRIGGER gone AFTER DELETE ON people BEGIN DELETE FROM orders WHERE person = old.id; END;
    CREATE TABLE pairs (a TEXT, b TEXT, rowid TEXT, PRIMARY KEY (a, b)) WITHOUT ROWID;
    CREATE TABLE named (rowid TEXT, _rowid_ TEXT, v);
    CREATE VIRTUAL TABLE words USING fts5(body);
  `);
  const person = db.prepare("INSERT INTO people (id, name, \"odd \"\"name\") VALUES (?, ?, ?)");
  person.run(1, "Zoë", null);
  person.run(2, "bob", "");
  person.run(3, "100%_sure", "a");
  const order = db.prepare("INSERT INTO orders VALUES (?, ?, ?, ?, ?, ?)");
  order.run(1, 1, 2.5, 9007199254740993n, png, "x".repeat(5000));
  order.run(2, 1, 3, -5n, Buffer.from([0, 255, 16]), "5");
  order.run(3, 2, Infinity, null, null, "é".repeat(3 * 1024 * 1024));
  db.exec("INSERT INTO pairs VALUES ('b', '1', 'r'), ('a', '2', 's'); INSERT INTO named VALUES ('z', 'y', 5), ('w', 'v', '5'); INSERT INTO words VALUES ('hello there'), ('good bye')");
  db.close();

  const many = new Database(at("many.sqlite"));
  many.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, n INTEGER, s TEXT); WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 60000) INSERT INTO t SELECT x * 3, (x * 7919) % 60000, 'row ' || x FROM c; DELETE FROM t WHERE id % 30 = 0");
  many.close();
});

describe("what is in a database", () => {
  it("lists tables, views, indexes and triggers, and marks what SQLite made for itself", async () => {
    const { entries, encoding, log } = await get(at("shop.db"), "overview", {});
    const own = entries.filter(({ inner }) => !inner).map(({ name, type }) => `${type} ${name}`);
    expect(own).toEqual(["index by_amount", "trigger gone", "table named", "table orders", "table pairs", "table people", "view rich", "table words"]);
    expect(entries.some(({ name, inner }) => name === "words_data" && inner)).toBe(true);
    expect([encoding, log]).toEqual(["UTF-8", false]);
  });

  it("tells of columns, keys, links and indexes", async () => {
    const { tables } = await get(at("shop.db"), "table", { name: null });
    expect(Object.keys(tables)).toEqual(["named", "orders", "pairs", "people", "rich", "words"]);
    expect(tables.people!.columns).toMatchObject([
      { name: "id", type: "INTEGER", key: 1, generated: "" },
      { name: "name", notNull: true, default: "'x''y'" },
      { name: 'odd "name', key: 0 },
      { name: "loud", generated: "virtual" },
    ]);
    // The link says no column: it is the primary key.
    expect(tables.orders!.columns[1]!.link).toEqual({ table: "people", column: "id" });
    expect(tables.orders!.links[0]).toMatchObject({ columns: ["person"], table: "people", to: ["id"], onDelete: "CASCADE" });
    expect(tables.orders!.indexes).toEqual([{ name: "by_amount", unique: true, from: "c", where: true, columns: ["amount (down)", "id"] }]);
    expect(tables.pairs!.columns.map(({ key }) => key)).toEqual([1, 2, 0]);
  });
});

describe("values", () => {
  it("lose nothing on the way", async () => {
    const { columns, rows } = await get(at("shop.db"), "rows", { view: view("orders"), from: 0, count: 10 });
    expect(columns).toEqual(["id", "person", "amount", "big", "data", "note"]);
    expect(rows[0]).toEqual([1, 1, 2.5, { n: "9007199254740993" }, { b: png.subarray(0, 64).toString("hex"), size: png.length, image: "image/png" }, { t: "x".repeat(1000), size: 5000 }]);
    expect(rows[1]).toEqual([2, 1, { n: "3.0" }, -5, { b: "00ff10", size: 3 }, "5"]);
    expect(rows[2]).toEqual([3, 2, { n: "Infinity" }, null, null, { t: "", size: 6 * 1024 * 1024 }]);
    const people = await get(at("shop.db"), "rows", { view: view("people"), from: 0, count: 10 });
    expect(people.rows.map((row) => row[2])).toEqual([null, "", "a"]);
  });

  it("are whole when asked for one", async () => {
    const of = { view: view("orders") };
    expect(await get(at("shop.db"), "value", { of, row: 0, column: 5 })).toEqual({ cell: "x".repeat(5000) });
    expect((await get(at("shop.db"), "value", { of, row: 0, column: 4 })).base64).toBe(png.toString("base64"));
    const { cell } = await get(at("shop.db"), "value", { of: { sql: "SELECT note FROM orders ORDER BY id" }, row: 2, column: 0 });
    expect(cell).toBe("é".repeat(3 * 1024 * 1024));
    expect((await call(at("shop.db"), { do: "value", of, row: 99, column: 0 })).error).toMatch(/isn't there/);
  });
});

describe("rows", () => {
  const ids = async (path: string, of: View, from = 0, count = 10) => (await get(path, "rows", { view: of, from, count })).rows.map(([id]) => id);

  it("are filtered with the value as it is, never as SQL", async () => {
    const people = (test: View["filters"][number]["test"], value: string, column = "name") => ids(at("shop.db"), view("people", { filters: [{ column, test, value }] }));
    expect(await people("contains", "O")).toEqual([1, 2]);
    expect(await people("contains", "%_")).toEqual([3]);
    expect(await people("starts with", "100%")).toEqual([3]);
    expect(await people("is", "bob' OR 1=1 --")).toEqual([]);
    expect(await people("isn't", "bob")).toEqual([1, 3]);
    expect(await people("is null", "", 'odd "name')).toEqual([1]);
    expect(await people("isn't null", "", 'odd "name')).toEqual([2, 3]);
    expect(await people("is", "", 'odd "name')).toEqual([2]);
    // In any column.
    expect(await people("contains", "ZO", "")).toEqual([1]);
    expect(await people("is", "3", "")).toEqual([3]);
    expect(await people(">=", "2", "id")).toEqual([2, 3]);
    expect((await call(at("shop.db"), { do: "rows", view: view("people", { filters: [{ column: "nope", test: "is", value: "nope" }] }), from: 0, count: 1 })).error).toMatch(/no column/);
    expect((await call(at("shop.db"), { do: "rows", view: view('people" --'), from: 0, count: 1 })).error).toMatch(/no table/);
    // In a column without a type, 5 can be a number or a text.
    expect(await get(at("shop.db"), "count", { view: view("named", { filters: [{ column: "v", test: "is", value: "5" }] }), more: false })).toEqual({ count: 2, done: true });
  });

  it("come from anywhere in a long table, sorted or not", async () => {
    const path = at("many.sqlite");
    const all = Array.from({ length: 60000 }, (_, i) => (i + 1) * 3).filter((id) => id % 30);
    expect(await ids(path, view("t"), 40_000, 3)).toEqual(all.slice(40_000, 40_003)); // before anything is counted
    expect(await get(path, "count", { view: view("t"), more: false })).toEqual({ count: all.length, done: true });
    for (const from of [0, 9_999, 10_000, 31_234, all.length - 2]) expect(await ids(path, view("t"), from, 3)).toEqual(all.slice(from, from + 3));
    const filters: View["filters"] = [{ column: "s", test: "contains", value: "9" }];
    const nine = all.filter((id) => String(id / 3).includes("9"));
    expect(await get(path, "count", { view: view("t", { filters }), more: false })).toEqual({ count: nine.length, done: true });
    expect(await ids(path, view("t", { filters }), 12_345, 4)).toEqual(nine.slice(12_345, 12_349));
    const n = (id: number) => ((id / 3) * 7919) % 60000;
    const down = [...all].sort((a, b) => n(b) - n(a) || a - b);
    for (const from of [0, 5, 33_333]) expect(await ids(path, view("t", { sort: { column: "n", down: true } }), from, 5)).toEqual(down.slice(from, from + 5));
  });

  it("are there for a view, a table without row numbers, and one with a column of that name", async () => {
    const rows = async (table: string) => (await get(at("shop.db"), "rows", { view: view(table), from: 0, count: 10 })).rows;
    expect(await rows("pairs")).toEqual([["a", "2", "s"], ["b", "1", "r"]]);
    expect(await rows("named")).toEqual([["z", "y", 5], ["w", "v", "5"]]);
    expect(await rows("words")).toEqual([["hello there"], ["good bye"]]);
    expect((await rows("rich"))[0]).toEqual(["Zoë", 5.5]);
    expect(await get(at("shop.db"), "count", { view: view("rich"), more: false })).toEqual({ count: 2, done: true });
  });
});

describe("queries", () => {
  it("run one after another, and the last one's rows are shown", async () => {
    const { rows, columns, steps } = await get(at("shop.db"), "run", { statements: ["SELECT 1 UNION SELECT 2", "SELECT id, id FROM people WHERE id < 3"] });
    expect(columns).toEqual(["id", "id"]);
    expect(rows).toEqual([[1, 1], [2, 2]]);
    expect(steps.map(({ count }) => count)).toEqual([2, 2]);
    const long = await get(at("many.sqlite"), "run", { statements: ["SELECT * FROM t"] });
    expect([long.rows.length, long.steps[0]!.more]).toEqual([10_000, true]);
    expect((await get(at("shop.db"), "run", { statements: ["SELECT body FROM words WHERE words MATCH 'hello'"] })).rows).toEqual([["hello there"]]);
  });

  it("filter and sort what a query gives, all of it", async () => {
    const run = async (sql: string, filters: unknown[], sort: unknown = null) => (await get(at("shop.db"), "run", { statements: ["SELECT 9", sql], refine: { filters, sort } as never })).rows;
    const three = "SELECT 1 AS n, 'b' AS t UNION ALL SELECT 2, 'a' UNION ALL SELECT 3, NULL -- the end";
    expect(await run(three, [], { column: 1, down: true })).toEqual([[1, "b"], [2, "a"], [3, null]]);
    expect(await run(three, [{ column: "n", test: ">", value: "1" }], { column: 0, down: true })).toEqual([[3, null], [2, "a"]]);
    expect(await run(three, [{ column: "t", test: "is null", value: "" }])).toEqual([[3, null]]);
    expect(await run(three, [{ column: "", test: "contains", value: "a" }])).toEqual([[2, "a"]]);
    // Two columns with one name: the sort goes by the place.
    expect(await run("WITH x AS (SELECT 1 AS id, 5 AS other UNION ALL SELECT 2, 4) SELECT id, other AS id FROM x", [], { column: 1, down: false })).toEqual([[2, 4], [1, 5]]);
    // What is past the rows that are shown counts, too.
    const last = await get(at("many.sqlite"), "run", { statements: ["SELECT rowid AS n FROM t ORDER BY rowid"], refine: { filters: [], sort: { column: 0, down: true } } });
    expect(last.rows[0]![0]).toBeGreaterThan(10_000);
    expect(await call(at("shop.db"), { do: "run", statements: ["SELECT 1 AS n"], refine: { filters: [{ column: "gone", test: "is", value: "1" }], sort: null } })).toMatchObject({ error: expect.stringContaining("gone") });
    expect((await get(at("shop.db"), "value", { of: { sql: three, refine: { filters: [], sort: { column: 0, down: true } } }, row: 0, column: 0 })).cell).toBe(3);
  });

  it("say which statement is wrong", async () => {
    expect(await call(at("shop.db"), { do: "run", statements: ["SELECT 1", "SELEC 2"] })).toMatchObject({ at: 1, error: 'near "SELEC": syntax error' });
  });

  it("show how SQLite finds the rows", async () => {
    const { steps } = await get(at("shop.db"), "plan", { sql: "SELECT * FROM people JOIN orders ON person = people.id ORDER BY name" });
    expect(steps.length).toBeGreaterThan(1);
    expect(steps[0]!.text).toMatch(/SCAN|SEARCH/);
  });

  it("can't change anything, or read another file", async () => {
    const before = readFileSync(at("shop.db"));
    for (const sql of [
      "DELETE FROM people",
      "INSERT INTO people (name) VALUES ('x')",
      "UPDATE people SET name = 'x'",
      "DROP TABLE people",
      "CREATE TABLE x (a)",
      "CREATE TEMP TABLE x (a)",
      `ATTACH '${at("many.sqlite")}' AS other`,
      `VACUUM INTO '${at("copy.db")}'`,
      "VACUUM",
      "PRAGMA query_only = OFF",
      "PRAGMA journal_mode = DELETE",
      "PRAGMA user_version = 5",
      "BEGIN IMMEDIATE",
      "REINDEX",
      "SELECT load_extension('x')",
      "WITH a AS (SELECT 1) DELETE FROM people",
    ]) expect((await call(at("shop.db"), { do: "run", statements: [sql] })).error, sql).toMatch(/only reads|no such function/);
    for (const sql of ["PRAGMA user_version", "PRAGMA table_info(people)", "PRAGMA integrity_check", "EXPLAIN SELECT 1"]) expect((await call(at("shop.db"), { do: "run", statements: [sql] })).error, sql).toBeUndefined();
    expect(existsSync(at("copy.db"))).toBe(false);
    expect(readFileSync(at("shop.db")).equals(before)).toBe(true);
  });

  it("that take too long are stopped, and the next question is still answered", async () => {
    const { slowMs } = LIMITS;
    LIMITS.slowMs = 700;
    try {
      const start = Date.now();
      const slow = call(at("shop.db"), { do: "run", statements: ["WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT count(*) FROM c"] });
      const next = get(at("shop.db"), "count", { view: view("people"), more: false });
      expect((await slow).error).toMatch(/took longer/);
      expect(await next).toEqual({ count: 3, done: true });
      expect(Date.now() - start).toBeLessThan(3000);
      LIMITS.slowMs = slowMs;
      const other = call(at("shop.db"), { do: "run", statements: ["WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT count(*) FROM c"] });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(await host.harness.behavior.callRpc("database_stop", { host: "host_1", path: at("shop.db") })).toEqual({ stopped: true });
      expect((await other).error).toBe("Stopped.");
    } finally {
      LIMITS.slowMs = slowMs;
    }
  });
});

describe("an export", () => {
  it("gives every row once, whole, over many answers", async () => {
    const got: unknown[] = [];
    let part = await get(at("many.sqlite"), "export", { of: { view: view("t", { sort: { column: "n", down: false } }) } });
    let parts = 1;
    got.push(...part.rows.map(([, n]) => n));
    while (part.next !== null) {
      await get(at("many.sqlite"), "count", { view: view("t"), more: false }); // something else in between
      part = await get(at("many.sqlite"), "export", { next: part.next });
      got.push(...part.rows.map(([, n]) => n));
      parts += 1;
    }
    expect(parts).toBeGreaterThan(5);
    expect(got.length).toBe(54_000);
    expect(got).toEqual([...(got as number[])].sort((a, b) => a - b));
    const { rows, cut } = await get(at("shop.db"), "export", { of: { sql: "SELECT note, data FROM orders" } });
    expect(rows[0]).toEqual(["x".repeat(5000), { b: png.toString("hex"), size: png.length, image: "image/png" }]);
    expect(cut).toBe(0);
    expect((await call(at("shop.db"), { do: "export", next: 77 })).error).toMatch(/Start it again/);
  });
});

describe("a database another program writes to", () => {
  it("shows the newest rows, and leaves no files beside it", async () => {
    const path = at("live.db");
    const db = new Database(path);
    db.pragma("journal_mode = WAL");
    db.exec("CREATE TABLE t (a); INSERT INTO t VALUES (1)");
    const count = () => get(path, "count", { view: view("t"), more: false });
    expect((await get(path, "overview", {})).log).toBe(true);
    expect(await count()).toEqual({ count: 1, done: true });
    db.exec("INSERT INTO t VALUES (2)");
    expect(await count()).toEqual({ count: 2, done: true });
    db.pragma("wal_checkpoint(TRUNCATE)");
    expect(await count()).toEqual({ count: 2, done: true });
    db.exec("INSERT INTO t VALUES (3)");
    expect((await get(path, "rows", { view: view("t"), from: 0, count: 9 })).rows).toEqual([[1], [2], [3]]);
    db.close(); // nothing of ours keeps the log from being put away
    expect(readdirSync(root).filter((name) => name.startsWith("live"))).toEqual(["live.db"]);
    const before = statSync(path).mtimeMs;
    expect(await count()).toEqual({ count: 3, done: true });
    expect(readdirSync(root).filter((name) => name.startsWith("live"))).toEqual(["live.db"]);
    expect(statSync(path).mtimeMs).toBe(before);
  });

  it("isn't changed by being read, so reading can't lead to reading again", { timeout: 20_000 }, async () => {
    const path = at("read.db");
    const db = new Database(path);
    db.pragma("journal_mode = WAL");
    db.exec("CREATE TABLE t (a); INSERT INTO t VALUES (1)");
    const done = new AbortController();
    let told = 0;
    const watching = watchFile(path, () => void (told += 1), done.signal);
    await expect.poll(() => told).toBe(1);
    for (let i = 0; i < 5; i++) {
      await get(path, "overview", {});
      await get(path, "rows", { view: view("t"), from: 0, count: 9 });
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    expect(told).toBe(1);
    db.exec("INSERT INTO t VALUES (2)");
    await expect.poll(() => told, { timeout: 4000 }).toBe(2);
    done.abort();
    await watching;
    db.close();
  });

  it.skipIf(process.getuid?.() === 0)("says so when its newest rows can't be read in a locked folder", async () => {
    const path = at("live.db");
    const db = new Database(path);
    db.exec("INSERT INTO t VALUES (4)");
    const locked = mkdtempSync(join(tmpdir(), "markwright-locked-"));
    for (const end of ["", "-wal"]) copyFileSync(path + end, join(locked, `x.db${end}`));
    db.close();
    chmodSync(locked, 0o555);
    try {
      expect((await call(join(locked, "x.db"), { do: "overview" })).error).toMatch(/-wal/);
    } finally {
      chmodSync(locked, 0o755);
      rmSync(locked, { recursive: true });
    }
  });
});

describe("only databases on this machine", () => {
  it("are read", async () => {
    writeFileSync(at("plain.db"), "not a database at all, only text ".repeat(50));
    writeFileSync(at("empty.db"), "");
    writeFileSync(at("secret.txt"), "x");
    const overview: Ask = { do: "overview" };
    expect((await call(at("plain.db"), overview)).error).toMatch(/isn't an SQLite database, or it is encrypted/);
    expect((await get(at("empty.db"), "overview", {})).entries).toEqual([]);
    expect(statSync(at("empty.db")).size).toBe(0);
    expect((await call(at("shop.db"), overview, "host_2")).error).toMatch(/another machine/);
    for (const path of ["shop.db", at("secret.txt"), `${root}/../${root.split("/").pop()}/shop.db`, `${at("shop.db")}\0.db`, "file:///x.db", `${at("shop.db")}-wal`]) expect((await call(path, overview)).error, path).toMatch(/isn't the path/);
    expect((await call(at("none.db"), overview)).error).toMatch(/isn't there/);
    expect((await call(root.replace(/$/, "/dir.db"), overview)).error).toMatch(/isn't there/);
    await host.harness.behavior.setSettings({ openDatabases: false });
    expect((await call(at("shop.db"), overview)).error).toMatch(/turned off/);
    await host.harness.behavior.setSettings({ openDatabases: true });
  });
});

it("the reader still runs after a build that shortens and keeps names", { timeout: 20_000 }, async () => {
  const out = at("built.mjs");
  await build({ entryPoints: ["files/database/server.ts"], bundle: true, minify: true, keepNames: true, platform: "node", format: "esm", outfile: out, external: ["@get-bb/*"], logLevel: "error" });
  const script = `import { program } from ${JSON.stringify(new URL(`file://${encodeURI(root).replace(/#/g, "%23").replace(/\?/g, "%3F")}/built.mjs`).href)}; import { fork } from "node:child_process"; import { writeFileSync } from "node:fs";
    writeFileSync(${JSON.stringify(at("child.cjs"))}, program(${JSON.stringify(at("shop.db"))}));
    const child = fork(${JSON.stringify(at("child.cjs"))}); child.on("message", (reply) => { console.log(JSON.stringify(reply)); child.kill(); }); child.send({ do: "count", view: { table: "people", filters: [], sort: null }, more: false });`;
  const { stdout, stderr } = spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", script], { encoding: "utf8" });
  expect(stdout.trim(), stderr).toBe('{"answer":{"count":3,"done":true}}');
});
