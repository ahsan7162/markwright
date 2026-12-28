// What the page and the server agree on to look into a database. The page checks answers with it, so it has no zod.
import { schema } from "../../watch/contract";
import type { Filter } from "../kit/filter";

/**
 * One value: null, a text, or a number. A number JavaScript can't hold, or one that looks like another kind, is its
 * digits (`n`). A long text is cut off (`t`), and of a blob there are the first bytes (`b`, in hex). `size` is in bytes.
 */
export type Cell = null | string | number | { n: string } | { t: string; size: number } | { b: string; size: number; image?: string };

export { TESTS, type Filter } from "../kit/filter";
/** Rows of a table: which, and in which order. */
export interface View {
  table: string;
  filters: Filter[];
  sort: { column: string; down: boolean } | null;
}

/** A statement, and which of its rows, in which order. Without `refine` it is run as it is. */
export interface Result {
  sql: string;
  refine?: { filters: Filter[]; /** The place of the column: two can have one name. */ sort: { column: number; down: boolean } | null };
}

export interface Entry {
  name: string;
  type: "table" | "view" | "index" | "trigger";
  /** The table an index or a trigger is on. */
  table: string;
  sql: string | null;
  /** Made by SQLite or by a part of it, for itself. */
  inner: boolean;
}
export interface Column {
  name: string;
  type: string;
  notNull: boolean;
  default: string | null;
  /** Its place in the primary key, from 1. 0: it isn't in it. */
  key: number;
  generated: "" | "virtual" | "stored";
  /** The table and column its values are from. */
  link?: { table: string; column: string };
}
export interface TableInfo {
  columns: Column[];
  indexes: { name: string; unique: boolean; columns: string[]; from: string; where: boolean }[];
  links: { columns: string[]; table: string; to: string[]; onUpdate: string; onDelete: string }[];
}
export interface Overview {
  entries: Entry[];
  size: number;
  encoding: string;
  version: number;
  /** Its newest changes are in a file beside it. */
  log: boolean;
}
export interface Rows {
  columns: string[];
  rows: Cell[][];
}
export interface Ran extends Rows {
  /** For each statement: how many rows it gave, and how long it took. */
  steps: { count: number; more: boolean; ms: number }[];
}

export interface Asks {
  overview: [{}, Overview];
  /** `null`: all tables, for the diagram and to complete names. */
  table: [{ name: string | null }, { tables: Record<string, TableInfo> }];
  /** `full`: values are only cut off when they are huge, to copy them. */
  rows: [{ view: View; from: number; count: number; full?: boolean }, Rows];
  /** Counts for a moment. `more`: goes on where it stopped. `done`: that is all. */
  count: [{ view: View; more: boolean }, { count: number; done: boolean }];
  /** One value, as much of it as can be shown. A blob is in base64. */
  value: [{ of: { view: View } | Result; row: number; column: number }, { cell: Cell; base64?: string }];
  /** Runs statements one after another. The rows are the last one's, and `refine` is for it. */
  run: [{ statements: string[]; refine?: Result["refine"] }, Ran];
  plan: [{ sql: string }, { steps: { id: number; parent: number; text: string }[] }];
  /** All rows, a part at each call. The first call has what to export, the others only `next`. */
  export: [{ of?: { view: View } | Result; next?: number }, Rows & { next: number | null; cut: number }];
}
export type Ask = { [Name in keyof Asks]: { do: Name } & Asks[Name][0] }[keyof Asks];
export type Answer<Name extends keyof Asks> = Asks[Name][1];

export const databaseContract = {
  database_ask: {
    input: schema<{ host: string; path: string; ask: Ask }>(({ host, path, ask }) => typeof host === "string" && typeof path === "string" && typeof ask === "object" && ask !== null && typeof ask.do === "string"),
    output: schema<{ answer?: unknown; error?: string; /** In `run`: the statement that failed. */ at?: number }>((value) => "answer" in value || typeof value.error === "string"),
  },
  /** Stops what is running for this file. */
  database_stop: {
    input: schema<{ host: string; path: string }>(({ host, path }) => typeof host === "string" && typeof path === "string"),
    output: schema<{ stopped: boolean }>(({ stopped }) => typeof stopped === "boolean"),
  },
};
