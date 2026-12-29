// The colours of SQL, its statements, and what can come next while it is typed.
import type { Part, Syntax } from "../../opener/source-lines";
import type { TableInfo } from "./contract";

const WORDS = "ABORT ACTION ADD AFTER ALL ALTER ALWAYS ANALYZE AND AS ASC BEFORE BEGIN BETWEEN BY CASCADE CASE CAST CHECK COLLATE COLUMN COMMIT CONFLICT CONSTRAINT CREATE CROSS CURRENT CURRENT_DATE CURRENT_TIME CURRENT_TIMESTAMP DEFAULT DEFERRABLE DEFERRED DELETE DESC DISTINCT DO DROP EACH ELSE END ESCAPE EXCEPT EXCLUDE EXISTS EXPLAIN FILTER FIRST FOLLOWING FOR FOREIGN FROM FULL GENERATED GLOB GROUP HAVING IF IGNORE IMMEDIATE IN INDEX INDEXED INITIALLY INNER INSERT INSTEAD INTERSECT INTO IS ISNULL JOIN KEY LAST LEFT LIKE LIMIT MATCH MATERIALIZED NATURAL NO NOT NOTHING NOTNULL NULL NULLS OF OFFSET ON OR ORDER OUTER OVER PARTITION PLAN PRAGMA PRECEDING PRIMARY QUERY RANGE RECURSIVE REFERENCES REGEXP REPLACE RESTRICT RETURNING RIGHT ROLLBACK ROW ROWS SELECT SET STORED STRICT TABLE TEMP THEN TO TRANSACTION TRIGGER UNBOUNDED UNION UNIQUE UPDATE USING VALUES VIEW VIRTUAL WHEN WHERE WINDOW WITH WITHOUT".split(" ");
const KNOWN = new Set(WORDS);
const FUNCTIONS = "abs avg char coalesce count date datetime format group_concat hex ifnull iif instr json json_array_length json_each json_extract json_group_array json_object json_type julianday last_insert_rowid length lower ltrim max min nullif printf random replace round row_number rtrim strftime substr sum time total trim typeof unicode unixepoch upper".split(" ");

const PIECE = /('(?:[^']|'')*'?)|("(?:[^"]|"")*"?|`(?:[^`]|``)*`?|\[[^\]]*\]?)|(--.*|\/\*.*?(?:\*\/|$))|(\b\d[\w.]*)|([A-Za-z_][\w$]*)/g;
/** Such as "/*" when a comment goes on. */
export const sql: Syntax = {
  stateAfter(line, state) {
    let open = state;
    for (let at = 0; at < line.length; at += 1) {
      if (open) {
        const end = line.indexOf(open === "/*" ? "*/" : open, at);
        if (end < 0) return open;
        at = end + (open === "/*" ? 1 : 0);
        open = "";
      } else if (line.startsWith("--", at)) return "";
      else if (line.startsWith("/*", at)) {
        open = "/*";
        at += 1;
      } else if (/['"`]/.test(line[at]!)) open = line[at]!;
    }
    return open;
  },
  partsOf(line, state) {
    if (!line) return [];
    if (line.length > 20_000) return [[line, ""]];
    const parts: Part[] = [];
    let at = 0;
    if (state) {
      const close = state === "/*" ? "*/" : state;
      const end = line.indexOf(close);
      const kind = state === "/*" ? "meta" : "tag";
      if (end < 0) return [[line, kind]];
      at = end + close.length;
      parts.push([line.slice(0, at), kind]);
    }
    PIECE.lastIndex = at;
    for (let match = PIECE.exec(line); match; match = PIECE.exec(line)) {
      if (match.index > at) parts.push([line.slice(at, match.index), ""]);
      const [word, text, name, comment, number, plain] = match;
      parts.push([word, text ? "tag" : name ? "link" : comment ? "meta" : number ? "code" : plain && KNOWN.has(plain.toUpperCase()) ? "strong" : ""]);
      at = match.index + word.length;
    }
    if (at < line.length) parts.push([line.slice(at), ""]);
    return parts;
  },
};

export interface Statement {
  text: string;
  at: number;
}
/** Splits at each `;` that isn't in a text, a name or a comment. */
export function statementsOf(text: string): Statement[] {
  const found: Statement[] = [];
  let start = 0;
  let has = false;
  const add = (end: number) => {
    const piece = text.slice(start, end);
    const lead = /^\s*/.exec(piece)![0].length;
    if (has) found.push({ text: piece.trim(), at: start + lead });
    start = end + 1;
    has = false;
  };
  for (const { 0: piece, index } of text.matchAll(/'(?:[^']|'')*'?|"(?:[^"]|"")*"?|`(?:[^`]|``)*`?|\[[^\]]*\]?|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|;|[^\s]/g)) {
    if (piece === ";") add(index);
    else if (!piece.startsWith("--") && !piece.startsWith("/*")) has = true;
  }
  add(text.length);
  return found;
}

/** Where in a statement SQLite says it went wrong. It names the word, but not its place, so this is the first such one. */
export function placeOfError(statement: string, message: string): [from: number, to: number] | null {
  const word = /near "([^]+?)": syntax error/.exec(message)?.[1] ?? /(?:no such (?:column|table|function)|ambiguous column name): (?:\w+\.)?([^\s]+)/.exec(message)?.[1];
  if (!word) return null;
  const at = statement.search(new RegExp(`${/^\w/.test(word) ? "(?<![\\w$])" : ""}${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${/\w$/.test(word) ? "(?![\\w$])" : ""}`, "i"));
  return at < 0 ? null : [at, at + word.length];
}

export interface Completion {
  label: string;
  insert: string;
  note: string;
}
const PLAIN = /^[A-Za-z_][\w$]*$/;
export const nameInSql = (name: string) => (PLAIN.test(name) && !KNOWN.has(name.toUpperCase()) ? name : `"${name.replace(/"/g, '""')}"`);

/** What fits at `at`, and how many letters before it are replaced. `asked`: also when nothing was typed yet. */
export function completionsAt(text: string, at: number, tables: Readonly<Record<string, TableInfo>>, asked: boolean): { from: number; items: Completion[] } | null {
  const before = text.slice(Math.max(0, at - 20_000), at);
  const { 0: whole, 1: owner, 2: word } = /(?:([\w$]+|"[^"]+")\.)?([\w$]*)$/.exec(before)!;
  if (!asked && !owner && word!.length < 1) return null;
  if (/^\d/.test(whole)) return null;
  // Not in a text or in a comment.
  const { state } = before.split("\n").reduce(({ state }, line, i, all) => (i === all.length - 1 ? { state: state || (/^(?:[^'"-]|'[^']*'|"[^"]*"|-(?!-))*$/.test(line.slice(0, line.length - whole.length)) ? "" : "in") } : { state: sql.stateAfter(line, state, false) }), { state: "" });
  if (state) return null;
  const start = at - word!.length;
  const begins = word!.toLowerCase();
  const names = Object.keys(tables);
  const statement = statementsOf(text).find((one) => one.at <= at && one.at + one.text.length >= at - 1)?.text ?? "";
  const columnsOf = (table: string): Completion[] => tables[table]!.columns.map(({ name, type }) => ({ label: name, insert: nameInSql(name), note: `${type.toLowerCase()} · ${table}`.replace(/^ · /, "") }));
  const like = (all: Completion[]) => {
    const seen = new Set<string>();
    const fits = all.filter(({ label, note }) => {
      const key = `${label}\n${note}`;
      return label.toLowerCase().includes(begins) && label.toLowerCase() !== begins && !seen.has(key) && seen.add(key);
    });
    // What begins like it goes first.
    return [...fits.filter(({ label }) => label.toLowerCase().startsWith(begins)), ...fits.filter(({ label }) => !label.toLowerCase().startsWith(begins))].slice(0, 40);
  };
  if (owner) {
    const own = owner.replace(/"/g, "").toLowerCase();
    let table = names.find((name) => name.toLowerCase() === own);
    for (const [, name, alias] of statement.matchAll(/\b(?:FROM|JOIN|,)\s*("[^"]+"|[\w$]+)\s+(?:AS\s+)?([\w$]+)/gi)) if (alias!.toLowerCase() === own) table = names.find((one) => one.toLowerCase() === name!.replace(/"/g, "").toLowerCase());
    return table ? { from: start, items: like(columnsOf(table)) } : null;
  }
  const used = names.filter((name) => new RegExp(`(?<![\\w$])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w$])`, "i").test(statement));
  const tableNames = names.map((name): Completion => ({ label: name, insert: nameInSql(name), note: "table" }));
  const wantsTable = /\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\s+$/i.test(before.slice(0, before.length - word!.length));
  const items = like(wantsTable ? tableNames : [...used.flatMap(columnsOf), ...tableNames, ...(begins ? WORDS.map((label): Completion => ({ label, insert: label, note: "" })) : []), ...(begins ? FUNCTIONS.map((label): Completion => ({ label, insert: `${label}(`, note: "function" })) : [])]);
  return items.length ? { from: start, items } : null;
}

/** Queries to begin with, from the tables there are: one that looks, one that joins, and one that counts. */
export function startersFor(tables: Readonly<Record<string, TableInfo>>): { label: string; icon: "table" | "link" | "sum"; sql: string }[] {
  const names = Object.keys(tables).filter((name) => !name.startsWith("sqlite_"));
  const linked = names.flatMap((name) => tables[name]!.links.filter(({ table, columns, to }) => table !== name && tables[table] && to.length === columns.length && to.every(Boolean)).map((link) => ({ name, ...link })))[0];
  const first = linked?.table ?? names[0];
  if (!first) return [];
  const at = (table: string, column: string) => `${nameInSql(table)}.${nameInSql(column)}`;
  return [
    { label: `Look at ${first}`, icon: "table", sql: `SELECT *\nFROM ${nameInSql(first)}\nLIMIT 100;` },
    ...(linked ? [{ label: `Join ${linked.name} and ${linked.table}`, icon: "link" as const, sql: `SELECT *\nFROM ${nameInSql(linked.name)}\nJOIN ${nameInSql(linked.table)} ON ${linked.columns.map((column, i) => `${at(linked.table, linked.to[i]!)} = ${at(linked.name, column)}`).join(" AND ")}\nLIMIT 100;` }] : []),
    // Counting many tables could take long.
    ...(names.length <= 12 ? [{ label: "Count the rows of each table", icon: "sum" as const, sql: `${names.map((name) => `SELECT '${name.replace(/'/g, "''")}' AS name, count(*) AS rows FROM ${nameInSql(name)}`).join("\nUNION ALL ")};` }] : []),
  ];
}
