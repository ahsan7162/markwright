// The window around the editor of a file that isn't Markdown: it loads the file and the editor, saves, keeps the
// history, and says when something else changed the file. The same as ../opener/MarkdownOpener.tsx does for Markdown.
import { Component, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { experimental_FileLink as FileLink, useBbNavigate, useComposer, useRpc, useSdk, useSettings, type PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Icon, type IconName } from "../editor/icons";
import type { HistoryContract } from "../history/store";
import { Banner } from "../opener/Banner";
import { describeChange } from "../opener/changes";
import { useCommands } from "../opener/commands";
import { useDocumentSession } from "../opener/document-session";
import { MAX_QUOTE, quoted } from "../opener/Notes";
import { Segments } from "../opener/Panel";
import { resolveFile, shownPath, type ResolvedFile } from "../opener/resolve-file";
import { ChangesPanel, ChatBox, ConflictBanner, DraftBanner, Loading, SaveProblem, SaveState, useTabVisible, type Changes } from "../opener/shell";
import { useFileWatch } from "../watch/use-file-watch";
import type { FileEditor } from "./editor";
import { Finder, MoreToolsContext, type MoreTools } from "./kit/finder";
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
  if (settings.isLoading || !seen) return <Loading />;
  if (!kind || settings.values?.[kind.setting] === false) return <props.Original />;
  const key = `${props.source.kind}:${props.source.environmentId ?? props.source.threadId ?? ""}:${props.path}`;
  return kind.id === "database" ? <OpenDatabase key={key} {...props} /> : <OpenFile key={key} {...props} load={EDITORS[kind.id]} icon={KIND_ICON[kind.id]} autosave={settings.values?.autosave !== false} visible={visible} />;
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
  return value ? <value.DatabaseViewer {...props} /> : <Loading />;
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

function OpenFile({ path, source, Original, load, icon, autosave, visible }: PluginFileOpenerProps & { load(): Promise<FileEditor>; icon: IconName; autosave: boolean; visible: boolean }) {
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
  const [view, setView] = useState<string | null>(null);
  const chatBox = useRef<ReturnType<typeof useComposer> | null>(null);
  const [finding, setFinding] = useState(false);
  const [moreTools] = useState((): MoreTools => new Set());
  const frame = useRef<HTMLDivElement>(null);
  const findButton = useRef<HTMLButtonElement>(null);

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

  const onChat = (place: string, text: string, ask: boolean): boolean => {
    if (!chatBox.current || !file) return false;
    const where = `${file.target.kind === "workspace" ? shownPath(file) : file.absPath}${place ? ` (${place})` : ""}`;
    try {
      chatBox.current.insert(`${where}${!session.isSaved() && !autosave ? " (not saved yet)" : ""}${text.length <= MAX_QUOTE ? quoted(text) : ""}\n\n`, { at: "end", block: true });
      if (ask) chatBox.current.focus();
    } catch (cause) {
      setNotice(`Couldn't put that in the chat: ${said(cause)}`);
      return false;
    }
    if (autosave) void session.save(); // the agent finds it in the file
    return true;
  };

  const problem = loaded.problem ?? (phase.kind === "error" ? phase.message : null);
  if (problem) return <Problem text={problem} Original={Original} />;
  if (!file || !editor || phase.kind !== "ready") return <Loading />;
  const failed = (reason: string) => <Problem text={reason} Original={Original} />;
  return (
    <div
      ref={frame}
      onPointerDownCapture={isUsed}
      onFocusCapture={isUsed}
      className="bbmd-app flex h-full min-h-0 flex-col bg-background"
      onPointerEnter={session.look}
      onKeyDownCapture={(event) => {
        if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
        if (event.key.toLowerCase() === "s") void session.save();
        else if (event.key === "/") setFinding(!finding);
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <div className="flex items-center gap-1.5 border-b border-border py-2 pl-4 pr-3">
        <div className="flex min-w-20 flex-1 items-center gap-2">
          <Icon name={icon} className="text-muted-foreground" />
          <FileLink target={file.target} className="truncate text-[13.5px] font-semibold hover:underline">{path.split("/").pop()}</FileLink>
        </div>
        <SaveState session={session} autosave={autosave} lastSave={lastSave} open={changes !== null} onChanges={() => setChanges((shown) => (shown ? null : history.beforeSave === null ? "opened" : "save"))} />
        {views.length > 1 ? <Segments label="View" value={shownView} items={views} onChoose={setView} /> : null}
<button ref={findButton} type="button" className={square} aria-label="Find a tool" aria-expanded={finding} title="Find a tool by its name, and see its shortcut (⌘/)" onClick={() => setFinding(!finding)}>
          <Icon name="command" />
        </button>
        <button type="button" className={square} aria-label="History" aria-expanded={changes === "earlier"} title="History: see earlier versions of this file" onClick={() => setChanges((shown) => (shown === "earlier" ? null : "earlier"))}>
          <Icon name="history" />
        </button>
        <button type="button" className={square} aria-label="Open in your editor" title="Open in the app your computer uses for it" onClick={() => navigate.experimental_openFileExternally({ target: file.target, location: null })}>
          <Icon name="open" className="bbmd-go" />
        </button>
      </div>
      {changes ? (
        <ChangesPanel shown={changes} onShow={setChanges} file={file} path={path} session={session} toText={toText} onRestore={(text) => {
          setChanges(null);
          setComparing(false);
          void session.restoreVersion(text);
          toast("Went back to an earlier version.");
        }} />
      ) : null}
      <ConflictBanner file={file} path={path} session={session} comparing={comparing} onCompare={setComparing} onOpenCopy={openCopy} onTook={(mine) => undoable("Took the version on disk.", mine)} toText={toText} />
      <DraftBanner session={session} onRestore={() => {
        const shown = session.writer.current?.getText() ?? phase.text;
        if (session.restoreDraft()) undoable("Draft restored.", shown);
      }} />
      <SaveProblem session={session} autosave={autosave} />
      {notice ? <Banner tone="info">{notice} <button type="button" className="bbmd-tool" onClick={() => setNotice(null)}>OK</button></Banner> : null}
      <ChatBox box={chatBox} />
      <div className="bbmd-file min-h-0 flex-1">
        <Guard key={phase.mountId} failed={failed}>
          <MoreToolsContext.Provider value={moreTools}>
          <editor.Editor text={phase.text} file={file} sdk={sdk} writer={session.writer} onDirty={session.markDirty} view={shownView} onView={setView} onChat={onChat} onNotice={setNotice} />
          </MoreToolsContext.Provider>
        </Guard>
      </div>
      {finding ? <Finder root={frame.current!} more={moreTools} at={findButton.current!} onClose={() => setFinding(false)} /> : null}
    </div>
  );
}
