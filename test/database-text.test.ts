// What the database viewer works out in the page: statements, completion, and values as text.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import type { TableInfo } from "../files/database/contract";
import { completionsAt, nameInSql, placeOfError, startersFor, statementsOf } from "../files/database/sql";
import { shown, write } from "../files/database/values";
import { iconOfColumn, iconOfType } from "../files/kit/column-icon";
import { passes } from "../files/kit/filter";

const tables = {
  books: { columns: [{ name: "id", type: "INTEGER" }, { name: "author_id", type: "INTEGER" }, { name: "odd name", type: "TEXT" }] },
  authors: { columns: [{ name: "id", type: "INTEGER" }, { name: "name", type: "TEXT" }] },
} as unknown as Record<string, TableInfo>;

describe("SQL", () => {
  it("is split at the ends of statements only", () => {
    const text = "select ';' ; -- a; b\n select \"x;y\" /* ; */;;\n  -- only a note";
    const found = statementsOf(text);
    expect(found.map((one) => one.text)).toEqual(["select ';'", "-- a; b\n select \"x;y\" /* ; */"]);
    for (const one of found) expect(text.startsWith(one.text, one.at)).toBe(true);
  });
  it("begins with queries that run on the tables there are", () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE "order" (id INTEGER PRIMARY KEY, "who's" INTEGER); CREATE TABLE people (id INTEGER PRIMARY KEY); INSERT INTO people VALUES (7); INSERT INTO "order" VALUES (1, 7)`);
    const link = { columns: ["who's"], table: "people", to: ["id"], onUpdate: "", onDelete: "" };
    const starters = startersFor({ order: { columns: [], indexes: [], links: [link] }, people: { columns: [], indexes: [], links: [] } });
    expect(starters.map(({ label, sql }) => [label, db.prepare(sql).all().length])).toEqual([["Look at people", 1], ["Join order and people", 1], ["Count the rows of each table", 2]]);
    expect(startersFor({})).toEqual([]);
  });
  it("shows where it is wrong", () => {
    expect(placeOfError("select a, nope from t", "no such column: nope")).toEqual([10, 14]);
    expect(placeOfError("select * form t", 'near "form": syntax error')).toEqual([9, 13]);
    expect(placeOfError("select 1", "database is locked")).toBeNull();
  });
  it("offers names that fit", () => {
    const offered = (text: string) => completionsAt(text, text.length, tables, false)?.items.map(({ insert }) => insert) ?? null;
    expect(offered("select * from books b join authors a on a.id = b.au")).toEqual(["author_id"]);
    expect(offered("select books.od")).toEqual(['"odd name"']);
    expect(offered("select * from au")).toEqual(["authors"]);
    expect(offered("select 'au")).toBeNull();
    expect(offered("select 1 -- au")).toBeNull();
    expect(["order", "a b", 'q"q', "plain"].map(nameInSql)).toEqual(['"order"', '"a b"', '"q""q"', "plain"]);
  });
});

describe("values", () => {
  const columns = ["n", "say \"x\"", "b"];
  const rows = [[{ n: "9007199254740993" }, "it's, \"so\"\nnew", { b: "00ff", size: 2 }], [null, "", 1.5]];
  it("are copied whole in each format", () => {
    expect(write("CSV", columns, rows, "t")).toBe('n,"say ""x""",b\n9007199254740993,"it\'s, ""so""\nnew",00ff\n,,1.5');
    expect(write("INSERT", columns, rows, 'a"b')).toBe(`INSERT INTO "a""b" ("n", "say ""x""", "b") VALUES (9007199254740993, 'it''s, "so"\nnew', X'00ff');\nINSERT INTO "a""b" ("n", "say ""x""", "b") VALUES (NULL, '', 1.5);`);
    const json = write("JSON", columns, rows, "t");
    expect(json).toContain('"n": 9007199254740993,');
    expect(JSON.parse(json)[1]).toEqual({ n: null, 'say "x"': "", b: 1.5 });
  });
  it("tell nothing from an empty text", () => {
    expect([shown(null), shown("")]).toEqual([{ text: "NULL", look: "nothing" }, { text: "" }]);
    expect(passes({ column: "a", test: "is null", value: "" }, null)).toBe(true);
    expect(passes({ column: "a", test: "is null", value: "" }, "")).toBe(false);
  });
});

it("has a picture for what a column holds", () => {
  expect(["INTEGER", "bigint", "VARCHAR(20)", "TEXT", "double precision", "DECIMAL(10,2)", "BLOB", "datetime", "BOOLEAN", "jsonb", ""].map(iconOfType)).toEqual(["number", "number", "letters", "letters", "number", "number", "bytes", "date", "boolean", "json", undefined]);
  expect(iconOfColumn({ type: "INTEGER", key: 1 })).toBe("primary-key");
  expect(iconOfColumn({ type: "INTEGER", key: 0, link: {} })).toBe("link");
});
