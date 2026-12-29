// The rows of one table or view. Sorting, filtering and counting are the database's work.
import { useEffect, useMemo, useRef, useState } from "react";
import { Tool } from "../../editor/Tool";
import { iconOfColumn } from "../kit/column-icon";
import { Bar, Divider } from "../kit/bar";
import { isSet } from "../kit/filter";
import { Filters } from "../kit/Filters";
import { useMoreTools } from "../kit/finder";
import { oneCell, type Range } from "../kit/Grid";
import { Drop, Menu, type At, type Entry } from "../kit/popup";
import { Cells, type ColumnOf } from "./Cells";
import { plural, textOf } from "./values";
import type { Cell, Filter, TableInfo, View } from "./contract";
import { useViewRows, type AskFor } from "./rows";

export interface DataProps {
  ask: AskFor;
  view: View;
  /** Another view of this table, or of another one. `step`: ← goes back to the one before. */
  onView(view: View, step: boolean): void;
  info: TableInfo | undefined;
  /** All tables, for those that point here. Empty until they are read. */
  tables: Readonly<Record<string, TableInfo>>;
  version: number;
  detail: boolean;
  onDetail(open: boolean): void;
  /** A new number puts the caret in a filter. */
  finding: number;
  exporting: boolean;
  onExport(format: "CSV" | "JSON"): void;
  onChat(place: string, text: string, ask: boolean): void;
  onNotice(text: string | null): void;
}

export function Data({ ask, view, onView, info, tables, version, detail, onDetail, finding, exporting, onExport, onChat, onNotice }: DataProps) {
  const key = JSON.stringify({ ...view, filters: view.filters.filter(isSet) });
  /** What the database is asked. */
  const asked = useMemo((): View => JSON.parse(key), [key]);
  const { shown, busy, problem, onVisible } = useViewRows(ask, asked, version);
  const [range, setRange] = useState<Range | null>(null);
  const [head, setHead] = useState<{ column: number; at: At } | null>(null);
  const [focus, setFocus] = useState(0);
  const names = shown?.view.table === view.table ? shown.columns : (info?.columns.map(({ name }) => name) ?? []);
  const columns = useMemo(() => names.map((name): ColumnOf => {
    const column = info?.columns.find((one) => one.name === name);
    const facts = [column?.type, column?.key ? "primary key" : "", column?.notNull ? "not null" : "", column?.link ? `from ${column.link.table}.${column.link.column}` : ""].filter(Boolean).join(", ");
    return { name, type: `${column?.key ? "key " : ""}${column?.type ?? ""}`, icon: column && iconOfColumn(column), tip: `${name}${facts ? `: ${facts}` : ""}`, link: column?.link && `Go to the row in ${column.link.table}` };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [names.join("\n"), info]);

  const before = useRef(key);
  if (before.current !== key) {
    before.current = key;
    setRange(null);
  }
  const { filters, sort } = view;
  const addFilter = (filter: Filter) => {
    onView({ ...view, filters: [...filters, filter] }, false);
    setFocus(focus + 1);
  };
  const seen = useRef(finding);
  useEffect(() => {
    if (finding === seen.current) return;
    seen.current = finding;
    const last = filters.at(-1);
    if (last?.column === "") setFocus(focus + 1);
    else addFilter({ column: "", test: "contains", value: "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finding]);
  const setSort = (column: string, down: boolean | null) => onView({ ...view, sort: down === null ? null : { column, down } }, false);
  const go = (table: string, column: string, cell: Cell) => onView({ table, filters: [{ column, test: "is", value: textOf(cell) }], sort: null }, true);

  const headMenu = (column: number): Entry[] => {
    const name = names[column]!;
    return [
      { label: "Sort A to Z", icon: "sort-down", on: sort?.column === name && !sort.down, run: () => setSort(name, false) },
      { label: "Sort Z to A", icon: "sort-up", on: sort?.column === name && sort.down, run: () => setSort(name, true) },
      sort && { label: "Don't sort", run: () => setSort(name, null) },
      "-",
      { label: "Filter…", icon: "filter", run: () => addFilter({ column: name, test: "contains", value: "" }) },
      { label: "Only rows with a value", run: () => addFilter({ column: name, test: "isn't null", value: "" }) },
      { label: "Only rows without one", run: () => addFilter({ column: name, test: "is null", value: "" }) },
    ];
  };
  useMoreTools(() => {
    const column = range?.toColumn ?? 0;
    return names[column] === undefined ? [] : [{ label: names[column], items: headMenu(column) }];
  });
  const cellItems = (cell: Cell, column: number): Entry[] => {
    const name = names[column]!;
    const { link } = info?.columns.find((one) => one.name === name) ?? {};
    const pointing = cell === null ? [] : Object.entries(tables).flatMap(([table, { links }]) => links.filter((one) => one.table.toLowerCase() === view.table.toLowerCase() && one.columns.length === 1 && one.to[0]?.toLowerCase() === name.toLowerCase()).map((one) => ({ table, column: one.columns[0]! })));
    const simple = cell === null || typeof cell !== "object" || "n" in cell;
    return [
      link !== undefined && cell !== null && { label: `Go to the row in ${link.table}`, icon: "goto", run: () => go(link.table, link.column, cell) },
      ...pointing.slice(0, 8).map((one): Entry => ({ label: `Rows of ${one.table} that point here`, icon: "goto", run: () => go(one.table, one.column, cell) })),
      simple && { label: "Only rows with this value", icon: "filter", run: () => addFilter({ column: name, test: cell === null ? "is null" : "is", value: textOf(cell) }) },
      simple && { label: "Only rows without it", run: () => addFilter({ column: name, test: cell === null ? "isn't null" : "isn't", value: textOf(cell) }) },
    ];
  };

  const count = shown?.count ?? 0;
  const ready = shown?.view.table === view.table;
  return (
    <div className="bbmd-pane">
      <Bar label="Data" end={
        <>
          <Drop icon="export" title="Export the rows" disabled={exporting || !ready} items={[{ label: "All rows as CSV…", run: () => onExport("CSV") }, { label: "All rows as JSON…", run: () => onExport("JSON") }]} />
          <Tool icon="side-panel" title="Show the value beside the table (Enter)" active={detail} run={() => onDetail(!detail)} />
        </>
      }>
        <Tool icon="search" title="Find in any column (⌘F)" run={() => addFilter({ column: "", test: "contains", value: "" })} />
        <Tool icon="filter" title="Filter the rows" active={filters.length > 0} disabled={!names.length} run={() => addFilter({ column: names[range?.toColumn ?? 0] ?? names[0]!, test: "contains", value: "" })} />
        <Divider />
        <span className="bbmd-db-count" role="status">{ready ? shown.done ? plural(count, "row") : count > 1000 ? `over ${plural(count, "row")}` : "Counting…" : ""}</span>
      </Bar>
      <Filters filters={filters} columns={names} focus={focus} onChange={(next) => onView({ ...view, filters: next }, false)} />
      {problem ? <p role="alert" className="bbmd-db-problem">{problem}</p> : null}
      <div className="bbmd-pane-body" aria-busy={busy} data-busy={(busy && !ready) || undefined}>
        {ready || problem === null ? (
          <Cells
            key={view.table}
            label={`Rows of ${view.table}`}
            table={view.table}
            columns={columns}
            count={ready ? count : 0}
            countText={shown?.done ? undefined : `over ${count.toLocaleString("en")}`}
            rows={ready ? shown.rows : EMPTY}
            version={shown}
            from={shown ? JSON.stringify(shown.view) : undefined}
            range={range ?? (ready && count ? oneCell(0, 0) : null)}
            onRange={setRange}
            full={async (from, count) => (await ask("rows", { view: asked, from, count, full: true })).rows}
            whole={(row, column) => ask("value", { of: { view: asked }, row, column })}
            onVisible={onVisible}
            sort={sort && { column: names.indexOf(sort.column), down: sort.down }}
            onSort={(column) => setSort(names[column]!, sort?.column !== names[column] ? false : sort!.down ? null : true)}
            onHead={(column, at) => setHead({ column, at })}
            onLink={(cell, column) => {
              const link = info?.columns.find((one) => one.name === names[column])?.link;
              if (link) go(link.table, link.column, cell);
            }}
            items={cellItems}
            detail={detail}
            onDetail={onDetail}
            onChat={onChat}
            onNotice={onNotice}
            empty={busy && !ready ? "Loading…" : filters.length ? "No row passes the filters." : "There are no rows."}
          />
        ) : null}
      </div>
      {head ? <Menu at={head.at} items={headMenu(head.column)} label={names[head.column]!} onClose={() => setHead(null)} /> : null}
    </div>
  );
}
const EMPTY: ReadonlyMap<number, Cell[]> = new Map();
