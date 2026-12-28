// What reads a database. It runs in a process of its own (server.ts starts it), as SQLite can't be interrupted from
// JavaScript: a query that takes too long is stopped by ending the process. The server is built to one file, so this
// function goes there as text. It can use nothing from outside itself.
import type { Answer, Ask, Asks, Cell, Column, Filter, Result, TableInfo, View } from "./contract";

export function reader(path: string, parent: number) {
  const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite") | undefined;
  const { closeSync, openSync, readSync, realpathSync, statSync } = process.getBuiltinModule("node:fs");
  const { pathToFileURL } = process.getBuiltinModule("node:url");
  type Database = InstanceType<typeof import("node:sqlite").DatabaseSync>;
  type Value = null | string | number | bigint | Uint8Array;

  /** Longer texts are cut off in the grid, and blobs after so many bytes. */
  const SHOWN = 1000;
  const SHOWN_BYTES = 64;
  /** Of a value with more bytes, only its size is shown: SQLite has to read all of it to give its start. */
  const UNREAD = 1024 * 1024;
  const FULL = 5 * 1024 * 1024;
  const FULL_BYTES = 1024 * 1024;
  /** An answer with more characters than this stops early: the page asks again for the rest. */
  const ANSWER = 4 * 1024 * 1024;
  /** Rows of a query that are shown. */
  const RAN = 10_000;
  /** The place of every so many rows is kept, to get to any row at once. */
  const STEP = 10_000;
  const COUNT_MS = 1500;
  /** The order of more sorted rows than this isn't kept: each takes 8 bytes. */
  const SORTED = 6_000_000;
  const UNSURE = 1_000_000;

  const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
  const sizeOf = (file: string) => statSync(file, { throwIfNoEntry: false })?.size ?? 0;

  /** Opens it anew for each question, so nothing here is in the way of the program that writes to it. */
  function open(): { db: Database; log: boolean; size: number } {
    // Without an authorizer, a query could attach any other file and read that.
    if (!sqlite || !("setAuthorizer" in sqlite.DatabaseSync.prototype)) throw new Error("This version of bb can't read SQLite databases. Update bb.");
    const real = realpathSync(path);
    const head = Buffer.alloc(100);
    const file = openSync(real, "r");
    const got = readSync(file, head, 0, 100, 0);
    closeSync(file);
    if (got && head.toString("latin1", 0, 16) !== "SQLite format 3\0") throw new Error("This isn't an SQLite database, or it is encrypted.");
    const log = sizeOf(`${real}-wal`) > 0;
    const url = pathToFileURL(real);
    // SQLite would make two files beside a database with a log (WAL). Without a log, nothing is written to it now.
    if (!log && got && (head[18] === 2 || head[19] === 2)) url.searchParams.set("immutable", "1");
    let db: Database;
    try {
      db = new sqlite.DatabaseSync(url, { readOnly: true, timeout: 2000 });
      db.exec("PRAGMA query_only = ON; PRAGMA trusted_schema = OFF");
      db.prepare("SELECT count(*) FROM sqlite_schema").get();
    } catch (cause) {
      const { errcode, message } = cause as { errcode?: number; message: string };
      if (errcode === 26) throw new Error("This isn't an SQLite database, or it is encrypted.");
      if (log && (errcode === 14 || (errcode ?? 0) % 256 === 8)) throw new Error("The newest changes are in the file ending in -wal beside this database. SQLite can only read them in a folder it can write to, and it can't write to this one.");
      if ((errcode ?? 0) % 256 === 8) throw new Error("A program stopped while it was writing to this database. Open it with that program once, so that it can put it right.");
      throw new Error(message);
    }
    const constants = sqlite.constants as unknown as Record<"SQLITE_SELECT" | "SQLITE_READ" | "SQLITE_RECURSIVE" | "SQLITE_FUNCTION" | "SQLITE_PRAGMA" | "SQLITE_OK" | "SQLITE_DENY", number>;
    const reads = new Set(["table_info", "table_xinfo", "table_list", "index_list", "index_info", "index_xinfo", "foreign_key_list", "foreign_key_check", "database_list", "collation_list", "function_list", "module_list", "pragma_list", "compile_options", "integrity_check", "quick_check"]);
    const settings = new Set(["schema_version", "user_version", "application_id", "data_version", "page_count", "page_size", "freelist_count", "encoding", "journal_mode", "auto_vacuum", "foreign_keys", "cache_size"]);
    (db as unknown as { setAuthorizer(allows: (action: number, one: string | null, two: string | null) => number): void }).setAuthorizer((action, one, two) => {
      const allowed =
        action === constants.SQLITE_SELECT ||
        action === constants.SQLITE_READ ||
        action === constants.SQLITE_RECURSIVE ||
        (action === constants.SQLITE_FUNCTION && two?.toLowerCase() !== "load_extension") ||
        (action === constants.SQLITE_PRAGMA && (reads.has(one!.toLowerCase()) || (settings.has(one!.toLowerCase()) && two === null)));
      return allowed ? constants.SQLITE_OK : constants.SQLITE_DENY;
    });
    return { db, log, size: sizeOf(real) };
  }

  const prepare = (db: Database, sql: string) => {
    const statement = db.prepare(sql);
    statement.setReadBigInts(true);
    statement.setReturnArrays(true);
    return statement;
  };
  const each = (db: Database, sql: string, ...values: (string | number | bigint)[]) => prepare(db, sql).iterate(...values) as unknown as IterableIterator<Value[]>;
  const all = (db: Database, sql: string, ...values: (string | number | bigint)[]) => [...each(db, sql, ...values)];

  const imageOf = (bytes: Uint8Array) => {
    const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(12, bytes.length)).toString("latin1");
    return head.startsWith("\x89PNG\r\n") ? "image/png" : head.startsWith("\xff\xd8\xff") ? "image/jpeg" : /^GIF8[79]a/.test(head) ? "image/gif" : head.startsWith("RIFF") && head.slice(8) === "WEBP" ? "image/webp" : undefined;
  };
  /** `size`: of the whole value, when SQL has cut it off already. */
  const encode = (value: Value, full: boolean, size?: number): Cell => {
    if (value === null) return null;
    if (typeof value === "string") {
      const most = full ? FULL : SHOWN;
      // SQLite counts letters, and some of those are two here.
      return value.length > most || (size !== undefined && (!value || value.length >= most)) ? { t: value.slice(0, most), size: size ?? Buffer.byteLength(value) } : value;
    }
    if (typeof value === "bigint") return value >= Number.MIN_SAFE_INTEGER && value <= Number.MAX_SAFE_INTEGER ? Number(value) : { n: String(value) };
    if (typeof value === "number") return Number.isInteger(value) ? { n: Math.abs(value) < 1e21 ? `${value}.0` : String(value) } : Number.isFinite(value) ? value : { n: value > 0 ? "Infinity" : "-Infinity" };
    const image = imageOf(value);
    const shown = value.subarray(0, full ? FULL_BYTES : SHOWN_BYTES);
    return { b: Buffer.from(shown.buffer, shown.byteOffset, shown.length).toString("hex"), size: size ?? value.length, ...(image ? { image } : {}) };
  };
  const lengthOf = (cell: Cell) => (cell === null ? 4 : typeof cell === "string" ? cell.length + 2 : typeof cell === "number" ? 8 : "t" in cell ? cell.t.length + 20 : "b" in cell ? cell.b.length + 20 : cell.n.length + 8);

  function columnsOf(db: Database, table: string): Column[] {
    const columns = all(db, `PRAGMA table_xinfo(${quote(table)})`)
      .filter((row) => row[6] !== 1n)
      .map((row): Column => ({ name: String(row[1]), type: String(row[2]), notNull: row[3] === 1n, default: row[4] === null ? null : String(row[4]), key: Number(row[5]), generated: row[6] === 2n ? "virtual" : row[6] === 3n ? "stored" : "" }));
    if (!columns.length) throw new Error(`There is no table “${table}” any more.`);
    return columns;
  }
  const kindOf = (db: Database, table: string) => {
    const row = all(db, "SELECT type, wr FROM pragma_table_list WHERE schema = 'main' AND name = ?", table)[0];
    return { type: String(row?.[0] ?? ""), keyed: row?.[1] === 1n };
  };

  function infoOf(db: Database, table: string): TableInfo {
    const columns = columnsOf(db, table);
    const links: TableInfo["links"] = [];
    let last: Value = null;
    for (const [id, , other, from, to, onUpdate, onDelete] of all(db, `PRAGMA foreign_key_list(${quote(table)})`)) {
      if (id !== last) links.push({ columns: [], table: String(other), to: [], onUpdate: String(onUpdate), onDelete: String(onDelete) });
      last = id!;
      const link = links[links.length - 1]!;
      link.columns.push(String(from));
      if (to !== null) link.to.push(String(to));
    }
    for (const link of links) {
      // Without a column, it is the other table's primary key.
      if (!link.to.length) {
        link.to = all(db, "SELECT name FROM pragma_table_xinfo(?) WHERE pk > 0 ORDER BY pk", link.table).map(([name]) => String(name));
      }
      if (link.columns.length !== 1 || !link.to[0]) continue;
      const column = columns.find(({ name }) => name.toLowerCase() === link.columns[0]!.toLowerCase());
      if (column) column.link ??= { table: link.table, column: link.to[0] };
    }
    const indexes = all(db, `PRAGMA index_list(${quote(table)})`).map(([, name, unique, from, partial]) => ({
      name: String(name),
      unique: unique === 1n,
      from: String(from),
      where: partial === 1n,
      columns: all(db, `PRAGMA index_xinfo(${quote(String(name))})`).filter((row) => row[5] === 1n).map((row) => `${row[2] === null ? "(expression)" : String(row[2])}${row[3] === 1n ? " (down)" : ""}`),
    }));
    return { columns, indexes, links };
  }

  // Rows of a table

  /** What is known of the rows of a view. It holds until the file changes. */
  interface Known {
    /** The row number at each STEP. */
    steps: bigint[];
    count: number;
    done: boolean;
    /** All row numbers, in the order of the view. Null: there are too many. */
    sorted?: BigInt64Array | null;
  }
  let stamp = "";
  let known = new Map<string, Known>();
  const knownOf = (view: View): Known => {
    const key = JSON.stringify(view);
    let one = known.get(key);
    if (!one) {
      if (known.size > 20) known = new Map([...known].slice(-5));
      known.set(key, (one = { steps: [], count: 0, done: false }));
    }
    return one;
  };

  interface Plan {
    columns: Column[];
    where: string;
    values: (string | number | bigint)[];
    order: string;
    /** What the number of a row is called. Null: the rows have none. */
    row: string | null;
  }
  // SQLite takes a name it doesn't know for a text, so each is looked up.
  const named = <One extends { name: string }>(columns: readonly One[], name: string): One => {
    const column = columns.find((one) => one.name === name);
    if (!column) throw new Error(`There is no column “${name}” any more.`);
    return column;
  };
  function whereOf(columns: readonly Pick<Column, "name" | "type">[], filters: readonly Filter[]): Pick<Plan, "where" | "values"> {
    const values: Plan["values"] = [];
    const testOf = (column: Pick<Column, "name" | "type">, { test, value }: Filter) => {
      const it = quote(column.name);
      if (test === "is null") return `${it} IS NULL`;
      if (test === "isn't null") return `${it} IS NOT NULL`;
      if (test === "contains" || test === "starts with") {
        values.push(`${test === "contains" ? "%" : ""}${value.replace(/[\\%_]/g, "\\$&")}%`);
        return `${it} LIKE ? ESCAPE '\\'`;
      }
      const number = /^\s*[-+]?\d+\s*$/.test(value) ? BigInt(value.trim().replace("+", "")) : /^\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?\s*$/i.test(value) ? Number(value) : null;
      const long = typeof number === "bigint" && (number > 9223372036854775807n || number < -9223372036854775808n);
      // A column for text has "5" as text, and one without a type can have both.
      const asText = /CHAR|CLOB|TEXT/i.test(column.type) && !/INT/i.test(column.type);
      if (number === null || long || asText) values.push(value);
      else if (test === "is" || test === "isn't") {
        values.push(number, value);
        return test === "is" ? `${it} IN (?, ?)` : `(${it} NOT IN (?, ?) OR ${it} IS NULL)`;
      } else values.push(number);
      return test === "isn't" ? `${it} IS NOT ?` : `${it} ${test === "is" ? "=" : test} ?`;
    };
    // No column stands for any of them.
    const tests = filters.map((filter) => (filter.column ? testOf(named(columns, filter.column), filter) : `(${columns.map((column) => testOf(column, filter)).join(" OR ")})`));
    return { where: tests.length ? tests.join(" AND ") : "1", values };
  }
  function planOf(db: Database, view: View): Plan {
    const columns = columnsOf(db, view.table);
    const { type, keyed } = kindOf(db, view.table);
    const { where, values } = whereOf(columns, view.filters);
    const row = type !== "table" || keyed ? null : (["rowid", "_rowid_", "oid"].find((name) => !columns.some((one) => one.name.toLowerCase() === name)) ?? null);
    const sort = view.sort ? `${quote(named(columns, view.sort.column).name)}${view.sort.down ? " DESC" : ""}` : "";
    return { columns, where, values, order: sort, row };
  }

  /** All values, or with `short` no more of them than is shown, and then the size of those that were cut off. */
  const picked = ({ columns }: Plan, short: boolean) => {
    if (!short || columns.length > 900) return columns.map(({ name }) => quote(name)).join(", ");
    return columns.map(({ name }) => {
      const it = quote(name);
      const long = `typeof(${it}) IN ('text', 'blob') AND octet_length(${it}) > `;
      return `CASE WHEN ${long}${UNREAD} THEN CASE typeof(${it}) WHEN 'blob' THEN x'' ELSE '' END WHEN ${long}${SHOWN} THEN substr(${it}, 1, ${SHOWN}) ELSE ${it} END, CASE WHEN ${long}${SHOWN} THEN octet_length(${it}) END`;
    }).join(", ");
  };

  function rowsOf(db: Database, view: View, from: number, count: number, full: boolean): { columns: string[]; rows: Cell[][] } {
    const plan = planOf(db, view);
    const { where, values, order, row } = plan;
    const short = !full && plan.columns.length <= 900;
    const select = `SELECT ${picked(plan, short)} FROM ${quote(view.table)}`;
    const rows: Cell[][] = [];
    let length = 0;
    const take = (source: Iterable<Value[]>) => {
      for (const values of source) {
        const cells = short ? plan.columns.map((_, i) => encode(values[2 * i]!, false, values[2 * i + 1] === null ? undefined : Number(values[2 * i + 1]))) : values.map((value) => encode(value, full));
        rows.push(cells);
        for (const cell of cells) length += lengthOf(cell);
        if (length > ANSWER) return;
      }
    };
    if (!row) take(each(db, `${select} WHERE ${where}${order ? ` ORDER BY ${order}` : ""} LIMIT ? OFFSET ?`, ...values, count, from));
    else if (order) {
      const sorted = from ? sortedOf(db, view, plan) : knownOf(view).sorted;
      if (sorted) {
        const one = prepare(db, `${select} WHERE ${row} = ?`);
        const numbers = sorted.subarray(from, from + count);
        take((function* () {
          for (const number of numbers) {
            const found = one.get(number) as unknown as Value[] | undefined;
            if (found) yield found;
          }
        })());
      } else take(each(db, `${select} WHERE ${where} ORDER BY ${order}, ${row} LIMIT ? OFFSET ?`, ...values, count, from));
    } else {
      const { steps } = knownOf({ ...view, sort: null });
      const step = Math.min(Math.floor(from / STEP), steps.length - 1);
      take(each(db, `${select} WHERE ${where}${step > 0 ? ` AND ${row} >= ?` : ""} ORDER BY ${row} LIMIT ? OFFSET ?`, ...values, ...(step > 0 ? [steps[step]!] : []), count, from - Math.max(0, step) * STEP));
    }
    return { columns: plan.columns.map(({ name }) => name), rows };
  }

  /** The order of all rows, so that SQLite sorts them once and not for each part that is shown. */
  function sortedOf(db: Database, view: View, { where, values, order, row }: Plan): BigInt64Array | null {
    const mine = knownOf(view);
    if (mine.sorted !== undefined) return mine.sorted;
    let numbers = new BigInt64Array(1 << 16);
    let length = 0;
    // No LIMIT: with one, SQLite sorts in a way that takes ten times as long.
    for (const [number] of each(db, `SELECT ${row} FROM ${quote(view.table)} WHERE ${where} ORDER BY ${order}, ${row}`, ...values)) {
      if (length === SORTED) return (mine.sorted = null);
      if (length === numbers.length) {
        const more = new BigInt64Array(length * 2);
        more.set(numbers);
        numbers = more;
      }
      numbers[length] = number as bigint;
      length += 1;
    }
    return (mine.sorted = numbers.slice(0, length));
  }

  function countOf(db: Database, view: View, more: boolean): Answer<"count"> {
    const own = knownOf({ ...view, sort: null });
    if (own.done || (own.count && !more)) return { count: own.count, done: own.done };
    const { where, values, row } = planOf(db, view);
    const table = quote(view.table);
    if (!row) {
      const most = own.count + UNSURE;
      own.count = Number(all(db, `SELECT count(*) FROM (SELECT 1 FROM ${table} WHERE ${where} LIMIT ?)`, ...values, most + 1)[0]![0]);
      own.done = own.count <= most;
      own.count = Math.min(own.count, most);
      return { count: own.count, done: own.done };
    }
    const until = performance.now() + COUNT_MS;
    const step = prepare(db, `SELECT count(*), min(n), max(n) FROM (SELECT ${row} AS n FROM ${table} WHERE ${where} AND ${row} >= ? ORDER BY ${row} LIMIT ${STEP})`);
    let from: bigint = own.steps.length ? (step.get(...values, own.steps[own.steps.length - 1]!) as unknown as bigint[])[2]! + 1n : -9223372036854775808n;
    do {
      const [count, first, last] = step.get(...values, from) as unknown as [bigint, bigint | null, bigint | null];
      if (count) own.steps.push(first!);
      own.count += Number(count);
      own.done = count < STEP || last === 9223372036854775807n;
      if (!own.done) from = last! + 1n;
    } while (!own.done && performance.now() < until);
    return { count: own.count, done: own.done };
  }

  // Exports go on over many questions, with the database as it was at the first one.
  let exporting: { id: number; db: Database; columns: string[]; rows: IterableIterator<Value[]> } | null = null;
  let exports = 0;
  const endExport = () => {
    const { db } = exporting ?? {};
    exporting = null;
    db?.close();
  };

  /** A statement that gives rows. */
  const query = (db: Database, { sql, refine }: Result) => {
    const statement = prepare(db, sql);
    const columns = statement.columns().map(({ name }) => String(name ?? ""));
    if (!refine || (!refine.filters.length && !refine.sort)) return { columns, rows: statement.iterate() as unknown as IterableIterator<Value[]> };
    // Its columns get names of their own: two of a result can have the same one.
    const own = columns.map((_, i) => ({ name: `c${i}`, type: "" }));
    const { where, values } = whereOf(own, refine.filters.map((filter) => ({ ...filter, column: filter.column && own[columns.indexOf(named(columns.map((name) => ({ name })), filter.column).name)]!.name })));
    const order = refine.sort && own[refine.sort.column] ? ` ORDER BY ${own[refine.sort.column]!.name}${refine.sort.down ? " DESC" : ""}` : "";
    // On a line of its own, as the statement can end with a comment.
    return { columns, rows: each(db, `WITH result(${own.map(({ name }) => name).join(", ")}) AS (\n${sql}\n) SELECT * FROM result WHERE ${where}${order}`, ...values) };
  };

  const does: { [Name in keyof Asks]: (db: Database, ask: Asks[Name][0], file: { log: boolean; size: number }) => Asks[Name][1] } = {
    overview(db, _, { log, size }) {
      const inner = new Set(all(db, "SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'shadow'").map(([name]) => String(name)));
      const entries = all(db, "SELECT name, type, tbl_name, sql FROM sqlite_schema ORDER BY name COLLATE NOCASE").map(([name, type, table, sql]) => ({
        name: String(name),
        type: type as "table",
        table: String(table),
        sql: sql === null ? null : String(sql).slice(0, 200_000),
        inner: String(name).startsWith("sqlite_") || inner.has(String(name)) || inner.has(String(table)),
      }));
      return { entries, size, log, encoding: String(all(db, "PRAGMA encoding")[0]![0]), version: Number(all(db, "PRAGMA user_version")[0]![0]) };
    },
    table(db, { name }) {
      const names = name !== null ? [name] : all(db, "SELECT name FROM pragma_table_list WHERE schema = 'main' AND type IN ('table', 'view', 'virtual') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name").map(([one]) => String(one));
      const tables: Record<string, TableInfo> = Object.create(null);
      for (const one of names) {
        try {
          tables[one] = infoOf(db, one);
        } catch (cause) {
          if (name !== null) throw cause; // else only this one, such as a view on a table that is gone
        }
      }
      return { tables };
    },
    rows: (db, { view, from, count, full }) => rowsOf(db, view, from, Math.min(count, 5000), !!full),
    count: (db, { view, more }) => countOf(db, view, more),
    value(db, { of, row, column }) {
      let value: Value | undefined;
      if ("sql" in of) {
        let at = 0;
        for (const values of query(db, of).rows) if (at++ === row) {
          value = values[column];
          break;
        }
      } else {
        const plan = planOf(db, of.view);
        const only = { ...plan, columns: [plan.columns[column]!] };
        const { row: number, order, where, values } = only;
        const it = `SELECT ${picked(only, false)} FROM ${quote(of.view.table)}`;
        const sorted = number && order ? sortedOf(db, of.view, plan) : null;
        const step = Math.min(Math.floor(row / STEP), knownOf({ ...of.view, sort: null }).steps.length - 1);
        const found = sorted
          ? all(db, `${it} WHERE ${number} = ?`, sorted[row] ?? 0n)
          : number && !order && step > 0
            ? all(db, `${it} WHERE ${where} AND ${number} >= ? ORDER BY ${number} LIMIT 1 OFFSET ?`, ...values, knownOf({ ...of.view, sort: null }).steps[step]!, row - step * STEP)
            : all(db, `${it} WHERE ${where}${order || number ? ` ORDER BY ${[order, number].filter(Boolean).join(", ")}` : ""} LIMIT 1 OFFSET ?`, ...values, row);
        value = found[0]?.[0];
      }
      if (value === undefined) throw new Error("This row isn't there any more.");
      if (!(value instanceof Uint8Array)) return { cell: encode(value, true) };
      return { cell: encode(value.subarray(0, 4096), true, value.length), ...(value.length <= FULL ? { base64: Buffer.from(value.buffer, value.byteOffset, value.length).toString("base64") } : {}) };
    },
    run(db, { statements, refine }) {
      const steps: { count: number; more: boolean; ms: number }[] = [];
      let columns: string[] = [];
      const rows: Cell[][] = [];
      statements.forEach((sql, i) => {
        const start = performance.now();
        const last = i === statements.length - 1;
        let [count, length, more] = [0, 0, false];
        try {
          const result = query(db, { sql, ...(last && refine ? { refine } : {}) });
          if (last) columns = result.columns;
          for (const values of result.rows) {
            if (last) {
              if (count === RAN || length > 2 * ANSWER) {
                more = true;
                break;
              }
              const cells = values.map((value) => encode(value, false));
              for (const cell of cells) length += lengthOf(cell);
              rows.push(cells);
            } else if (count === UNSURE) {
              more = true;
              break;
            }
            count += 1;
          }
        } catch (cause) {
          throw Object.assign(cause as Error, { at: i });
        }
        steps.push({ count, more, ms: performance.now() - start });
      });
      return { columns, rows, steps };
    },
    plan: (db, { sql }) => ({ steps: all(db, `EXPLAIN QUERY PLAN ${sql}`).map(([id, parent, , text]) => ({ id: Number(id), parent: Number(parent), text: String(text) })) }),
    export(db, { of, next }) {
      if (of) {
        endExport();
        let source: { columns: string[]; rows: IterableIterator<Value[]> };
        const own = open().db;
        if ("sql" in of) source = query(own, of);
        else {
          const plan = planOf(own, of.view);
          const order = [plan.order, plan.row].filter(Boolean).join(", ");
          source = { columns: plan.columns.map(({ name }) => name), rows: each(own, `SELECT ${picked(plan, false)} FROM ${quote(of.view.table)} WHERE ${plan.where}${order ? ` ORDER BY ${order}` : ""}`, ...plan.values) };
        }
        exporting = { id: (exports += 1), db: own, ...source };
      } else if (!exporting || exporting.id !== next) throw new Error("The export stopped. Start it again.");
      const { id, columns, rows: source } = exporting!;
      const rows: Cell[][] = [];
      let [length, cut] = [0, 0];
      while (length < ANSWER / 2 && rows.length < 5000) {
        const { value, done } = source.next();
        if (done) {
          endExport();
          return { columns, rows, next: null, cut };
        }
        const cells = (value as Value[]).map((one) => encode(one, true));
        for (const cell of cells) {
          length += lengthOf(cell);
          if (cell !== null && typeof cell === "object" && ("t" in cell || ("b" in cell && cell.size * 2 > cell.b.length))) cut += 1;
        }
        rows.push(cells);
      }
      return { columns, rows, next: id, cut };
    },
  };

  let watched = false;
  process.on("message", (ask: Ask) => {
    let reply: { answer?: unknown; error?: string; at?: number };
    let db: Database | null = null;
    try {
      // Any query can take long. If bb ends meanwhile, nothing else would end this process.
      if (!watched) {
        const { Worker } = process.getBuiltinModule("node:worker_threads");
        new Worker(`setInterval(() => { try { process.kill(${parent}, 0); } catch { process.kill(process.pid, "SIGKILL"); } }, 2000)`, { eval: true }).unref();
        watched = true;
      }
      const real = realpathSync(path);
      const now = [real, `${real}-wal`].map((file) => {
        const stat = statSync(file, { bigint: true, throwIfNoEntry: false });
        return stat ? `${stat.ino} ${stat.size} ${stat.mtimeNs}` : "";
      }).join();
      if (now !== stamp) known.clear();
      stamp = now;
      const file = open();
      db = file.db;
      reply = { answer: does[ask.do](db, ask as never, file) };
    } catch (cause) {
      const { message, code, at } = cause as { message: string; code?: string; at?: number };
      const error = code === "ENOENT" ? "The file isn't there. It may have been moved or deleted." : code === "EACCES" || code === "EPERM" ? "bb isn't allowed to read this file." : /not authorized|authorization denied/.test(message) ? "This only reads: nothing in the database can be changed here." : message;
      reply = { error, ...(at !== undefined ? { at } : {}) };
    }
    try {
      db?.close();
    } catch {
      // It is closed with this process at the latest.
    }
    process.send!(reply);
  });
  process.on("disconnect", () => process.exit());
}
