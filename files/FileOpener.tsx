// The window around the editor of a file that isn't Markdown: it loads the file and the editor, saves, keeps the
// history, and says when something else changed the file. The same as ../opener/MarkdownOpener.tsx does for Markdown.
import { Component, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { experimental_FileLink as FileLink, useBbNavigate, useComposer, useRpc, useSdk, useSettings, type PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Icon, type IconName } from "../editor/icons";
import { nextKey } from "../editor/query";
import type { HistoryContract } from "../history/store";
import { Banner } from "../opener/Banner";
import { describeChange } from "../opener/changes";
import { useCommands } from "../opener/commands";
import { useDocumentSession } from "../opener/document-session";
import { isText, placeIn } from "../opener/place";
import { Segments } from "../opener/Panel";
import { resolveFile, type ResolvedFile } from "../opener/resolve-file";
import { ChangesPanel, ChatBox, ConflictBanner, DraftBanner, KindTile, Loading, OutsideBanner, SaveProblem, SaveState, useTabVisible, type Changes } from "../opener/shell";
import { useFileWatch } from "../watch/use-file-watch";
import type { FileEditor } from "./editor";
import { useAsk } from "./kit/ask";
import { useFinder } from "./kit/finder";
import { isBinary, kindOf, type KindId } from "./kinds";

/** Each is a file of its own in dist/chunks, read when the first such file is opened. */
const EDITORS: Record<Exclude<KindId, "database">, () => Promise<FileEditor>> = {
  text: () => import("./text/TextEditor"),
  json: () => import("./json/JsonEditor"),
  sheet: () => import("./sheet/SheetEditor"),
  document: () => import("./document/DocumentEditor"),
  slides: () => import("./slides/SlidesEditor"),
};
export const KIND_ICON: Record<KindId, IconName> = { text: "file", json: "json", sheet: "table", document: "word", slides: "slides", database: "database" };

const square = "bbmd-tool bbmd-square";
const said = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

export function FileOpener(props: PluginFileOpenerProps) {
  const settings = useSettings();
  const kind = kindOf(props.path);
  // Nothing is read for a tab that was never looked at, such as those open when bb starts.
  const visible = useTabVisible();
  const [seen, setSeen] = useState(visible);
  if (visible && !seen) setSeen(true);
  if (settings.isLoading || !seen) return <Loading kind={kind?.id} />;
  if (!kind || settings.values?.[kind.setting] === false) return <props.Original />;
  const key = `${props.source.kind}:${props.source.environmentId ?? props.source.threadId ?? ""}:${props.path}`;
  return kind.id === "database" ? <OpenDatabase key={key} {...props} /> : <OpenFile key={key} {...props} load={EDITORS[kind.id]} kind={kind.id} autosave={settings.values?.autosave !== false} visible={visible} />;
}

/** What `load` brings, or why it can't. */
function useLoaded<T>(load: () => Promise<T>): { value: T | null; problem: string | null } {
  const [state, setState] = useState<{ value: T | null; problem: string | null }>({ value: null, problem: null });
  useEffect(() => {
    let gone = false;
    load().then((value) => !gone && setState({ value, problem: null }), (cause) => !gone && setState({ value: null, problem: said(cause) }));
    return () => void (gone = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return state;
}

function OpenDatabase(props: PluginFileOpenerProps) {
  const { value, problem } = useLoaded(() => import("./database/DatabaseViewer"));
  if (problem) return <Problem text={problem} Original={props.Original} />;
  return value ? <value.DatabaseViewer {...props} /> : <Loading kind="database" />;
}

export const Problem = ({ text, Original }: { text: string; Original: ComponentType }) => (
  <div className="flex h-full min-h-0 flex-col">
    <Banner tone="error">Markwright couldn't open this file: {text}</Banner>
    <div className="min-h-0 flex-1 overflow-auto"><Original /></div>
  </div>
);

/** An editor that can't go on doesn't take the panel with it. */
class Guard extends Component<{ children: ReactNode; failed(reason: string): ReactNode }, { reason: string | null }> {
  state = { reason: null as string | null };
  static getDerivedStateFromError = (cause: unknown) => ({ reason: said(cause) });
  render() {
    return this.state.reason === null ? this.props.children : this.props.failed(this.state.reason);
  }
}

function OpenFile({ path, source, Original, load, kind, autosave, visible }: PluginFileOpenerProps & { load(): Promise<FileEditor>; kind: KindId; autosave: boolean; visible: boolean }) {
  const sdk = useSdk();
  const navigate = useBbNavigate();
  const rpc = useRpc<HistoryContract>();
  const loaded = useLoaded(async () => {
    const [editor, file] = await Promise.all([load(), resolveFile(sdk, source, path, true)]);
    return { editor, file };
  });
  const file = loaded.value?.file ?? null;
  const editor = loaded.value?.editor;
  const toText = editor?.toText;
  const fileChanged = useRef(() => {});
  const live = useFileWatch(file, visible, () => fileChanged.current());
  const format = useMemo(() => ({ binary: isBinary(path) }), [path]);
  const session = useDocumentSession(sdk, file, autosave, {
    visible,
    live,
    format,
    projectId: source.projectId,
    keepVersion: ({ hostId, absPath }, text, kind, before) => rpc.call("history_add", { host: hostId, path: absPath, kind, text, before }),
  });
  fileChanged.current = session.fileChanged;
  const { phase, status, draft, history } = session;
  const [changes, setChanges] = useState<Changes | null>(null);
  const [comparing, setComparing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const place = useMemo(() => file && placeIn(file), [file]);
  const [chosenView, setChosenView] = useState<string | null>(null);
  const view = chosenView ?? place?.was("view", isText);
  const setView = (next: string) => {
    setChosenView(next);
    place?.keep({ view: next });
  };
  const chatBox = useRef<ReturnType<typeof useComposer> | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const finder = useFinder(frame);

  // What comes in with a move does so once, not again when the file is read again.
  const ready = phase.kind === "ready" && !!editor;
  const [arriving, setArriving] = useState(true);
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => setArriving(false), 1200);
    return () => clearTimeout(timer);
  }, [ready]);

  // By hand, a draft is simply the text not saved yet: go on with it, or new typing would replace it.
  const goOn = !autosave && phase.kind === "ready" && status === "saved" && draft !== null && !draft.discarded;
  useEffect(() => {
    if (goOn) session.restoreDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goOn]);
  const lastSave = useMemo(() => {
    if (history.beforeSave === null) return null;
    try {
      return toText ? describeChange(toText(history.beforeSave), toText(history.now)) : describeChange(history.beforeSave, history.now);
    } catch {
      return null;
    }
  }, [history, toText]);
  const views = useMemo(() => (phase.kind === "ready" && editor?.views ? editor.views(path, phase.text) : []), [editor, path, phase]);
  const shownView = views.some(({ value }) => value === view) ? view! : (views[0]?.value ?? "");

  const isUsed = useCommands(visible && phase.kind === "ready", {
    can: (command) => (command === "save" ? !session.isSaved() : command === "source" ? views.length > 1 : command === "find"),
    run: (command) => {
      if (command === "save") void session.save();
      else if (command === "source") setView(views[(views.findIndex(({ value }) => value === shownView) + 1) % views.length]!.value);
      else session.writer.current?.command?.(command);
    },
  });
  const openCopy = useCallback((copy: ResolvedFile) => void navigate.experimental_openFilePreview({ target: copy.target, location: null, opener: "files" }), [navigate]);
  const undoable = (words: string, before: string) => toast(words, { action: { label: "Undo", onClick: () => void session.restoreVersion(before) } });

  const asking = useAsk({
    file,
    chatBox,
    unsaved: () => !session.isSaved() && !autosave,
    onSent: () => void (autosave && session.save()), // the agent finds it in the file
    goTo: (where) => session.writer.current?.goTo?.(where) ?? false,
    onNotice: setNotice,
  });

  // A log that grows is no news: Follow shows it.
  const grew = session.outside !== null && (kindOf(path)?.id === "text" || /\.(jsonl|ndjson)$/i.test(path)) && session.outside.now.startsWith(session.outside.before);
  const problem = loaded.problem ?? (phase.kind === "error" ? phase.message : null);
  if (problem) return <Problem text={problem} Original={Original} />;
  if (!file || !editor || !place || phase.kind !== "ready") return <Loading kind={kind} />;
  const failed = (reason: string) => <Problem text={reason} Original={Original} />;
  return (
    <div
      ref={frame}
      data-arriving={arriving || undefined}
      onPointerDownCapture={isUsed}
      onFocusCapture={isUsed}
      className="bbmd-app flex h-full min-h-0 flex-col bg-background"
      onPointerEnter={session.look}
      onKeyDownCapture={(event) => {
        if (finder.onKey(event) || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
        event.preventDefault();
        void session.save();
      }}
      onKeyDown={(event) => {
        // With Find closed, "the next match" opens it with what it had.
        if (!nextKey(event) || event.defaultPrevented) return;
        event.preventDefault();
        session.writer.current?.command?.("find");
      }}
    >
      <div data-tools className="bbmd-head flex items-center gap-1.5 border-b border-border py-2 pl-4 pr-3">
        <div className="bbmd-head-name flex min-w-20 flex-1 items-center gap-2">
          <KindTile kind={kind} icon={KIND_ICON[kind]} />
          <FileLink target={file.target} className="truncate text-[13.5px] font-semibold hover:underline">{path.split("/").pop()}</FileLink>
        </div>
        <SaveState session={session} autosave={autosave} lastSave={lastSave} open={changes !== null} onChanges={() => setChanges((shown) => (shown ? null : history.beforeSave === null ? "opened" : "save"))} />
        {views.length > 1 ? <Segments label="View" value={shownView} items={views} onChoose={setView} /> : null}
        {asking.button}
        {finder.button}
        <button type="button" className={square} aria-label="History" aria-expanded={changes === "earlier"} title="History: see earlier versions of this file" onClick={() => setChanges((shown) => (shown === "earlier" ? null : "earlier"))}>
          <Icon name="history" />
        </button>
        <button type="button" className={`${square} bbmd-head-less`} aria-label="Open in your editor" title="Open in the app your computer uses for it" onClick={() => navigate.experimental_openFileExternally({ target: file.target, location: null })}>
          <Icon name="open" className="bbmd-go" />
        </button>
      </div>
      {changes ? (
        <ChangesPanel shown={changes} onShow={setChanges} file={file} path={path} session={session} toText={toText} offersOutside={!grew} onRestore={(text) => {
          setChanges(null);
          setComparing(false);
          void session.restoreVersion(text);
          toast("Went back to an earlier version.");
        }} />
      ) : null}
      {asking.list}
      <ConflictBanner file={file} path={path} session={session} comparing={comparing} onCompare={setComparing} onOpenCopy={openCopy} onTook={(mine) => undoable("Took the version on disk.", mine)} toText={toText} />
      {grew ? null : <OutsideBanner session={session} onSee={() => setChanges("outside")} onUndo={(before) => {
        setChanges(null);
        session.dismissOutside();
        void session.restoreVersion(before);
        toast("Took back what was changed outside. History still has it.");
      }} />}
      <DraftBanner session={session} onRestore={() => {
        const shown = session.writer.current?.getText() ?? phase.text;
        if (session.restoreDraft()) undoable("Draft restored.", shown);
      }} />
      <SaveProblem session={session} autosave={autosave} />
      {notice ? <Banner tone="info">{notice} <button type="button" className="bbmd-tool" onClick={() => setNotice(null)}>OK</button></Banner> : null}
      <ChatBox box={chatBox} />
      <div className="bbmd-file min-h-0 flex-1">
        <Guard key={phase.mountId} failed={failed}>
          {finder.around(<editor.Editor text={phase.text} file={file} sdk={sdk} place={place} writer={session.writer} onDirty={session.markDirty} view={shownView} onView={setView} onChat={asking.onChat} onNotice={setNotice} />)}
        </Guard>
      </div>
      {asking.box}
      {finder.list}
    </div>
  );
}
