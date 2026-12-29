// Looks into a SQLite database: its tables and their rows, what they are made of, and what a query gives. It only
// reads. The server does all of that in a process of its own (server.ts), so the size of the file doesn't matter.
import { useAsk } from "../kit/ask";
import { isFlag, isText, placeIn } from "../../opener/place";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { experimental_FileLink as FileLink, experimental_saveFile as saveFile, useBbNavigate, useComposer, useRpc, useSdk, type PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";
import { useGlide } from "../../editor/glide";
import { Icon, type IconName } from "../../editor/icons";
import { Banner } from "../../opener/Banner";
import { useCommands } from "../../opener/commands";
import { Segments } from "../../opener/Panel";
import { resolveFile, shownPath, type ResolvedFile } from "../../opener/resolve-file";
import { ChatBox, KindTile, Loading, useTabVisible } from "../../opener/shell";
import { useFileWatch } from "../../watch/use-file-watch";
import { useFinder } from "../kit/finder";
import { later } from "../kit/later";
import { isCut, plural, sizeText, writerOf } from "./values";
import type { Answer, Asks, databaseContract, Entry, Overview, Result, TableInfo, View } from "./contract";
import { Data } from "./Data";
import { AskError, Query } from "./Query";
import type { AskFor } from "./rows";
import { Structure } from "./Structure";
import "./database.css";

const Diagram = later(() => import("./Diagram").then((module) => module.Diagram));

const square = "bbmd-tool bbmd-square";
/** An export is made in the memory of this window. */
const MOST_ROWS = 1_000_000;
const MOST_LETTERS = 100_000_000;
const isTab = (value: unknown): value is Tab => TABS.some((one) => one.value === value);
/** The filters may be on columns that are gone: the viewer says so, and they can be taken off. */
const isView = (value: unknown): value is View => typeof value === "object" && value !== null && isText((value as View).table) && Array.isArray((value as View).filters);
const TABS = [{ value: "data", label: "Data" }, { value: "structure", label: "Structure" }, { value: "sql", label: "SQL" }] as const;
type Tab = (typeof TABS)[number]["value"];
const KIND: Record<Entry["type"], { label: string; icon: IconName }> = {
  table: { label: "Tables", icon: "table" },
  view: { label: "Views", icon: "eye" },
  index: { label: "Indexes", icon: "sort-down" },
  trigger: { label: "Triggers", icon: "goto" },
};
const said = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const plain = (table: string): View => ({ table, filters: [], sort: null });

export function DatabaseViewer({ path, source, Original }: PluginFileOpenerProps) {
  const sdk = useSdk();
  const [file, setFile] = useState<ResolvedFile | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    resolveFile(sdk, source, path, true).then((found) => !gone && setFile(found), (cause) => !gone && setProblem(said(cause)));
    return () => void (gone = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);
  if (problem) return <div className="flex h-full min-h-0 flex-col"><Banner tone="error">Markwright couldn't open this file: {problem}</Banner><div className="min-h-0 flex-1 overflow-auto"><Original /></div></div>;
  return file ? <Viewer key={file.absPath} file={file} path={path} /> : <Loading kind="database" />;
}

function Viewer({ file, path }: { file: ResolvedFile; path: string }) {
  const navigate = useBbNavigate();
  const rpc = useRpc<typeof databaseContract>();
  const visible = useTabVisible();
  const call = useRef(rpc);
  call.current = rpc;
  const { hostId: host, absPath } = file;
  const place = useMemo(() => placeIn(file), [file]);
  const waiting = useRef(0);
  const ask: AskFor = useCallback(async <Name extends keyof Asks>(what: Name, more: Asks[Name][0]) => {
    waiting.current += 1;
    try {
      const reply = await call.current.call("database_ask", { host, path: absPath, ask: { do: what, ...more } as never });
      if (reply.error !== undefined) throw Object.assign(new AskError(reply.error), { at: reply.at });
      return reply.answer as Answer<Name>;
    } finally {
      waiting.current -= 1;
    }
  }, [host, absPath]);
  const stop = useCallback(() => void call.current.call("database_stop", { host, path: absPath }).catch(() => {}), [host, absPath]);

  const [overview, setOverview] = useState<Overview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [tables, setTables] = useState<Record<string, TableInfo>>({});
  /** All of `tables` are there, not only those that were looked at. */
  const [whole, setWhole] = useState(false);
  const [tableProblem, setTableProblem] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<Tab>(() => place.was("tab", isTab) ?? "data");
  const [picture, setPicture] = useState(false);
  /** The index or trigger whose SQL is shown. */
  const [part, setPart] = useState<Entry | null>(null);
  const [trail, setTrail] = useState<{ views: View[]; at: number }>({ views: [], at: -1 });
  const view = trail.views[trail.at] ?? null;
  const [detail, setDetail] = useState(() => place.was("detail", isFlag) ?? false);
  const [finding, setFinding] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState<boolean | null>(null);
  const query = useRef(place.was("sql", isText) ?? "");
  useEffect(() => place.keep({ tab, detail, table: view ?? undefined }), [place, tab, detail, view]);
  const [exporting, setExporting] = useState<{ rows: number } | null>(null);
  const cancelled = useRef(false);
  const chatBox = useRef<ReturnType<typeof useComposer> | null>(null);

  useEffect(() => {
    const width = box.current?.clientWidth ?? 0;
    setSide(width === 0 || width > 700);
    return () => void (cancelled.current = true);
  }, []);

  // Reading what is in it, at first and when the file changes

  const refresh = useRef({ at: 0, took: 0, timer: undefined as ReturnType<typeof setTimeout> | undefined });
  const read = useCallback(async () => {
    const start = Date.now();
    try {
      const next = await ask("overview", {});
      setProblem(null);
      setOverview((old) => (old && JSON.stringify(old.entries) === JSON.stringify(next.entries) ? { ...next, entries: old.entries } : next));
      setVersion((old) => old + 1);
      setTrail((old) => {
        const was = place.was("table", isView);
        const there = old.views.filter(({ table }) => next.entries.some(({ name }) => name === table));
        const first = next.entries.find(({ type, inner }) => type === "table" && !inner) ?? next.entries.find(({ type }) => type === "view" || type === "table");
        return there.length === old.views.length && there.length ? old : there.length ? { views: there, at: there.length - 1 } : first ? { views: [was && next.entries.some(({ name }) => name === was.table) ? was : plain(first.name)], at: 0 } : { views: [], at: -1 };
      });
    } catch (cause) {
      setProblem(said(cause));
    }
    refresh.current = { ...refresh.current, at: Date.now(), took: Date.now() - start };
  }, [ask, place]);
  /** A program can write many times a second. */
  const readSoon = useCallback(() => {
    const { at, took, timer } = refresh.current;
    if (timer !== undefined) return;
    refresh.current.timer = setTimeout(() => {
      refresh.current.timer = undefined;
      void read();
    }, Math.max(150, at + Math.max(1000, took * 10) - Date.now()));
  }, [read]);
  useEffect(() => () => clearTimeout(refresh.current.timer), []);
  // While the tab is hidden nobody says that the file changed, so it is read again when it shows.
  useEffect(() => {
    if (visible) void read();
  }, [visible, read]);
  useFileWatch(file, visible, readSoon);

  const table = view?.table;
  const { entries } = overview ?? {};
  // The shape of the table on screen. It is only read again when the SQL of the database changed.
  useEffect(() => setWhole(false), [entries]);
  useEffect(() => {
    if (table === undefined || !entries) return;
    let gone = false;
    setTableProblem(null);
    ask("table", { name: table }).then(({ tables: found }) => !gone && setTables((old) => ({ ...old, ...found })), (cause) => !gone && setTableProblem(said(cause)));
    return () => void (gone = true);
  }, [ask, table, entries]);
  // Names to complete, the picture, and which tables point to a row need all of them.
  const wantsAll = tab === "sql" || (tab === "structure" && picture) || (tab === "data" && table !== undefined && tables[table] !== undefined);
  useEffect(() => {
    if (!wantsAll || whole || !entries) return;
    let gone = false;
    ask("table", { name: null }).then(({ tables: found }) => {
      if (gone) return;
      setTables(found);
      setWhole(true);
    }, () => {});
    return () => void (gone = true);
  }, [ask, wantsAll, whole, entries]);

  // How many rows each table has, one after another, and only while nothing else is asked.
  const listed = useMemo(() => (entries ?? []).filter(({ type, inner }) => type === "table" && !inner).slice(0, 200), [entries]);
  const seen = side === true;
  useEffect(() => {
    if (!seen || !visible || !version) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const next = async (i: number) => {
      if (gone || i >= listed.length) return;
      if (waiting.current) return void (timer = setTimeout(() => void next(i), 250));
      const { name } = listed[i]!;
      try {
        const { count, done } = await ask("count", { view: plain(name), more: false });
        const text = `${done ? "" : "> "}${count >= 1e6 ? `${(count / 1e6).toFixed(count >= 1e7 ? 0 : 1)}M` : count.toLocaleString("en")}`;
        if (!gone) setCounts((old) => (old[name] === text ? old : { ...old, [name]: text }));
      } catch {
        // It has no number then.
      }
      void next(i + 1);
    };
    timer = setTimeout(() => void next(0), 300);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [ask, listed, seen, visible, version]);

  const onView = useCallback((next: View, step: boolean) => {
    setTab("data");
    setPart(null);
    setTrail((old) => (step || !old.views.length ? { views: [...old.views.slice(0, old.at + 1), next].slice(-50), at: Math.min(old.at + 1, 49) } : { ...old, views: old.views.map((one, i) => (i === old.at ? next : one)) }));
  }, []);
  const openTable = (name: string, to: Tab = tab === "sql" ? "data" : tab) => {
    if (name !== table) onView(plain(name), true);
    setPart(null);
    setPicture(false);
    setTab(to);
    if ((box.current?.clientWidth ?? 1000) <= 700) setSide(false);
  };
  const openEntry = (entry: Entry) => {
    if (entry.type === "table" || entry.type === "view") return openTable(entry.name);
    if (entry.table !== table) openTable(entry.table, "structure");
    setTab("structure");
    setPicture(false);
    setPart(entry);
  };

  const asking = useAsk({
    file,
    chatBox,
    unsaved: () => false,
    goTo: (where) => {
      const entry = entries?.find(({ name, type }) => (type === "table" || type === "view") && where.startsWith(`${name}, `));
      if (entry) openTable(entry.name, "data");
      return entry !== undefined;
    },
    onNotice: setNotice,
  });
  const { onChat } = asking;

  const onExport = async (of: { view: View } | Result, format: "CSV" | "JSON") => {
    cancelled.current = false;
    setExporting({ rows: 0 });
    setNotice(null);
    try {
      const parts: string[] = [];
      let [rows, letters, cut, next] = [0, 0, 0, null as number | null];
      let more = false;
      let write: ReturnType<typeof writerOf> | null = null;
      do {
        const page: Answer<"export"> = await ask("export", next === null ? { of } : { next });
        if (cancelled.current) return;
        write ??= writerOf(format, page.columns, "");
        const text = page.rows.map(write.row).join(write.between);
        parts.push(rows ? (page.rows.length ? write.between : "") : write.start, text);
        rows += page.rows.length;
        letters += text.length;
        cut += page.cut;
        ({ next } = page);
        more = next !== null && (rows >= MOST_ROWS || letters >= MOST_LETTERS);
        setExporting({ rows });
      } while (next !== null && !more);
      parts.push(write.end || "\n");
      const name = `${absPath.split("/").pop()!.replace(/\.[^.]+$/, "")}-${"view" in of ? of.view.table.replace(/[^\w.-]+/g, "-") : "result"}.${format.toLowerCase()}`;
      const saved = await saveFile({ fileName: name, blob: new Blob(parts, { type: format === "CSV" ? "text/csv" : "application/json" }) });
      setNotice(saved !== "started" ? "Couldn't save the file." : `${more ? `Only the first ${plural(rows, "row")} are in the file: an export can't be larger.` : `Saved ${plural(rows, "row")} to your downloads.`}${cut ? ` ${plural(cut, "value")} ${cut === 1 ? "was" : "were"} too long and cut off.` : ""}`);
    } catch (cause) {
      setNotice(`Couldn't export: ${said(cause)}`);
    } finally {
      setExporting(null);
    }
  };

  const isUsed = useCommands(visible && overview !== null, {
    can: (command) => command === "find" && tab === "data",
    run: () => setFinding((old) => old + 1),
  });

  const finder = useFinder(box);
  const step = (by: number) => {
    setTrail((old) => ({ ...old, at: old.at + by }));
    setPart(null);
    setTab("data");
  };
  const entry = entries?.find(({ name }) => name === table);
  return (
    <div ref={box} onPointerDownCapture={isUsed} onFocusCapture={isUsed} onKeyDownCapture={finder.onKey} className="bbmd-app bbmd-db flex h-full min-h-0 flex-col bg-background" onKeyDown={(event) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === "f" && tab === "data") setFinding((old) => old + 1);
      else if (event.altKey && event.key === "ArrowLeft" && trail.at > 0) step(-1);
      else if (event.altKey && event.key === "ArrowRight" && trail.at < trail.views.length - 1) step(1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    }}>
      <div data-tools className="bbmd-head flex items-center gap-1.5 border-b border-border py-2 pl-3 pr-3">
        <button type="button" className={square} aria-label="Tables" aria-expanded={side === true} title="Show or hide the list of tables" onClick={() => setSide(!side)}><Icon name="outline" /></button>
        <div className="bbmd-head-name flex min-w-20 flex-1 items-center gap-2">
          <KindTile kind="database" icon="database" />
          <FileLink target={file.target} className="truncate text-[13.5px] font-semibold hover:underline">{path.split("/").pop()}</FileLink>
          <span className="bbmd-db-label bbmd-head-less" title="Nothing here can change the database">Read-only</span>
        </div>
        <Segments label="View" value={tab} items={TABS} onChoose={(next) => { setTab(next); setPart(null); }} />
        {asking.button}
        {finder.button}
        <button type="button" className={square} aria-label="Refresh" title="Read it again" onClick={() => void read()}><Icon name="refresh" /></button>
        <button type="button" className={`${square} bbmd-head-less`} aria-label="Open in your editor" title="Open in the app your computer uses for it" onClick={() => navigate.experimental_openFileExternally({ target: file.target, location: null })}><Icon name="open" className="bbmd-go" /></button>
      </div>
      {problem ? <Banner tone="error">{problem} <button type="button" className="bbmd-tool" onClick={() => void read()}>Try again</button></Banner> : null}
      {exporting ? <Banner tone="info">Exporting: {plural(exporting.rows, "row")} so far <button type="button" className="bbmd-tool" onClick={() => { cancelled.current = true; setExporting(null); }}>Cancel</button></Banner> : null}
      {notice ? <Banner tone="info">{notice} <button type="button" className="bbmd-tool" onClick={() => setNotice(null)}>OK</button></Banner> : null}
      <ChatBox box={chatBox} />
      {asking.list}
      {!overview ? (problem ? <div className="flex-1" /> : <Loading kind="database" />) : (
        <div className="bbmd-db-body">
          {side ? <Side entries={overview.entries} counts={counts} chosen={part?.name ?? table ?? null} onOpen={openEntry} foot={`${sizeText(overview.size)} · ${overview.encoding}${overview.log ? " · WAL" : ""}`} /> : null}
          {finder.around(<main className="bbmd-db-main">
            {tab !== "sql" && (view || picture) ? (
              <div className="bbmd-db-place">
                <button type="button" className={square} aria-label="Back" title="Back (⌥←)" disabled={trail.at <= 0} onClick={() => step(-1)}><Icon name="back" /></button>
                <button type="button" className={square} aria-label="Forward" title="Forward (⌥→)" disabled={trail.at >= trail.views.length - 1} onClick={() => step(1)}><Icon name="forward" /></button>
                <strong>{part && tab === "structure" ? part.name : picture && tab === "structure" ? "All tables" : table}</strong>
                {tab === "structure" ? <button type="button" className="bbmd-tool" aria-pressed={picture} onClick={() => { setPicture(!picture); setPart(null); }}>Diagram</button> : null}
              </div>
            ) : null}
            {tab === "sql" ? (
              <Query ask={ask} stop={stop} storage={`markwright:sql:${host}:${absPath}`} text={query} onText={(sql) => place.keep({ sql })} tables={tables} detail={detail} onDetail={setDetail} exporting={exporting !== null} onExport={(format, of) => void onExport(of, format)} onChat={onChat} onNotice={setNotice} />
            ) : tab === "structure" && picture ? (
              <Suspense fallback={<Loading />}>{whole ? <Diagram tables={tables} chosen={table ?? null} onTable={openTable} /> : <Loading />}</Suspense>
            ) : !view || !entry ? (
              <p className="bbmd-grid-empty">There are no tables in this database.</p>
            ) : tab === "structure" ? (
              <Structure entry={part ?? entry} info={part ? undefined : tables[entry.name]} entries={overview.entries} problem={part ? null : tableProblem} onTable={(name) => openTable(name)} />
            ) : (
              <Data ask={ask} view={view} onView={onView} info={tables[view.table]} tables={tables} version={version} detail={detail} onDetail={setDetail} finding={finding} exporting={exporting !== null} onExport={(format) => void onExport({ view }, format)} onChat={onChat} onNotice={setNotice} />
            )}
          </main>)}
        </div>
      )}
      {finder.list}
    </div>
  );
}

function Side({ entries, counts, chosen, onOpen, foot }: { entries: readonly Entry[]; counts: Readonly<Record<string, string>>; chosen: string | null; onOpen(entry: Entry): void; foot: string }) {
  const [words, setWords] = useState("");
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set(["index", "trigger", "inner"]));
  const fits = entries.filter(({ name }) => name.toLowerCase().includes(words.trim().toLowerCase()));
  const groups = [
    ...(Object.keys(KIND) as Entry["type"][]).map((type) => ({ id: type as string, label: KIND[type].label, all: fits.filter((entry) => entry.type === type && !entry.inner) })),
    { id: "inner", label: "Made by SQLite", all: fits.filter(({ inner, type }) => inner && (type === "table" || type === "view")) },
  ].filter(({ all }) => all.length);
  const list = useRef<HTMLDivElement>(null);
  /** Where the rows themselves moved, the mark is new, and doesn't slide after them. */
  const room = `${[...closed].join()} ${words} ${entries.length}`;
  const mark = useGlide(list, "[aria-current]", [chosen, room]);
  return (
    <nav aria-label="Tables" className="bbmd-db-side">
      <input type="search" className="bbmd-field" aria-label="Filter the names" placeholder="Filter" spellCheck={false} value={words} onChange={(event) => setWords(event.target.value)} onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") setWords("");
        else if (event.key === "Enter" && groups[0]) onOpen(groups[0].all[0]!);
      }} />
      <div ref={list} className="bbmd-db-list bbmd-glides" onKeyDown={(event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        const all = Array.from(event.currentTarget.querySelectorAll("button"));
        all[all.indexOf(event.target as HTMLButtonElement) + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
      }}>
        <span key={room} ref={mark} aria-hidden className="bbmd-mark" />
        {groups.map(({ id, label, all }) => {
          const open = words.trim() !== "" || !closed.has(id);
          return (
            <section key={id}>
              <button type="button" className="bbmd-db-group" aria-expanded={open} onClick={() => setClosed((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; })}>
                <Icon name="chevron" />{label}<small>{all.length.toLocaleString("en")}</small>
              </button>
              {open ? all.slice(0, 500).map((entry) => (
                <button key={`${entry.type} ${entry.name}`} type="button" className="bbmd-db-entry" aria-current={entry.name === chosen || undefined} title={entry.type === "index" || entry.type === "trigger" ? `${entry.name}, on ${entry.table}` : entry.name} onClick={() => onOpen(entry)}>
                  <Icon name={KIND[entry.type].icon} /><span>{entry.name}</span>{counts[entry.name] !== undefined && entry.type === "table" ? <small>{counts[entry.name]}</small> : null}
                </button>
              )) : null}
              {open && all.length > 500 ? <p>and {(all.length - 500).toLocaleString("en")} more. Use the filter.</p> : null}
            </section>
          );
        })}
        {!groups.length ? <p>{words ? "Nothing has this name." : "Empty."}</p> : null}
      </div>
      <footer>{foot}</footer>
    </nav>
  );
}
