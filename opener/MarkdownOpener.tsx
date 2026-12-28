import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import {
  experimental_Diff as Diff,
  experimental_FileLink as FileLink,
  experimental_Icon as Icon,
  experimental_useTabVisible,
  useBbNavigate,
  useComposer,
  useRpc,
  useSettings,
  useSdk,
  type PluginFileOpenerProps,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { isKept, keep } from "../editor/focus-mode";
import type { SavedImage, SaveImages } from "../editor/images";
import { toolOf } from "./docs-tool";
import { SectionEditor, SectionList, type ChosenSection } from "./SectionEditor";
import { canPreview, SourceEditor } from "./SourceEditor";
import { useCommands } from "./commands";
import { ExportBar } from "./ExportBar";
import { useCommitted } from "./use-committed";
import { saveImage } from "./images";
import { linksOf } from "./links";
import { RichEditor, type SuggestionEvent } from "../editor/RichEditor";
import { GATE_MESSAGES, openFile } from "../fidelity/document";
import type { Quote } from "../fidelity/quote";
import { AgentPanel, useAgentFile } from "./AgentPanel";
import { Banner } from "./Banner";
import { importedFile } from "./agent-file";
import { describeChange, patchOf } from "./changes";
import type { HistoryContract } from "../history/store";
import { useAuthors } from "./use-authors";
import { useNotes } from "../notes/use-notes";
import { useSuggestion } from "../suggestions/use-suggestion";
import { useFileWatch } from "../watch/use-file-watch";
import { useDocumentSession, type SaveStatus, type Writer } from "./document-session";
import { EarlierVersions } from "./EarlierVersions";
import { MAX_QUOTE, NoteList, notesMessage, placeText, quoted } from "./Notes";
import { dirname, fileAt, joinRelative, MARKDOWN_FILE, resolveFile, shownPath, type ResolvedFile } from "./resolve-file";

const STATUS_TEXT: Record<SaveStatus, string> = {
  saved: "Saved",
  unsaved: "Unsaved",
  saving: "Saving…",
  conflict: "Changed on disk",
  failed: "Save failed",
  held: "Not saved",
};

const action = "rounded border border-border px-2 py-0.5 text-xs hover:bg-state-hover";

const BESIDE_KEY = "markwright:side-by-side";
const AUTHORS_KEY = "markwright:show-authors";
function readShowAuthors(): boolean {
  try {
    return localStorage.getItem(AUTHORS_KEY) === "1";
  } catch {
    return false;
  }
}
function writeShowAuthors(show: boolean) {
  try {
    if (show) localStorage.setItem(AUTHORS_KEY, "1");
    else localStorage.removeItem(AUTHORS_KEY);
  } catch {
    // then it is only for now
  }
}

/** Asks where to save a copy of a file that is gone, and says where it went. */
function SaveCopy(props: { file: ResolvedFile; save(to: ResolvedFile, anyway: boolean): Promise<"saved" | "exists" | "inexact">; onOpen(copy: ResolvedFile): void }) {
  const [path, setPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [anyway, setAnyway] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copy, setCopy] = useState<ResolvedFile | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const to = fileAt(props.file, path!);
      const result = await props.save(to, anyway);
      if (result === "saved") {
        setCopy(to);
        setPath(null);
        toast(`Saved a copy as ${to.absPath.split("/").pop()}.`);
        props.onOpen(to);
      } else {
        setAnyway(result === "inexact");
        setError(result === "exists" ? "There is already a file with that name." : "One change can't be written exactly as you see it here.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
    setBusy(false);
  };

  if (path === null) {
    return (
      <>
        {copy ? (
          <span role="status">
            Saved a copy:{" "}
            <button type="button" className="underline" onClick={() => props.onOpen(copy)}>
              {shownPath(copy)}
            </button>
          </span>
        ) : null}
        <button type="button" className={action} onClick={() => setPath(shownPath(props.file).replace(MARKDOWN_FILE, "-copy.$1"))}>
          {copy ? "Save another copy" : "Save a copy"}
        </button>
      </>
    );
  }
  return (
    <form
      className="flex min-w-0 basis-full flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void submit();
      }}
    >
      <input
        autoFocus
        aria-label="Save the copy as"
        value={path}
        spellCheck={false}
        aria-invalid={error !== null}
        onChange={(event) => {
          setPath(event.target.value);
          setError(null);
        }}
        onKeyDown={(event) => event.key === "Escape" && setPath(null)}
        className="min-w-40 flex-1 rounded border border-border bg-transparent px-2 py-0.5 text-sm outline-none focus:border-ring"
      />
      <button type="submit" className={action} disabled={busy}>
        {anyway ? "Save copy anyway" : "Save copy"}
      </button>
      <button type="button" className={action} onClick={() => setPath(null)}>
        Cancel
      </button>
      {error ? <span role="alert" className="basis-full text-xs text-destructive">{error}</span> : null}
    </form>
  );
}

/** Hands out the chat box of this panel. On its own, because it renders again with every key typed there. */
function ChatBox({ box }: { box: MutableRefObject<ReturnType<typeof useComposer> | null> }) {
  const composer = useComposer();
  useEffect(() => {
    box.current = composer;
  }, [box, composer]);
  return null;
}

/** Whether this panel tab is showing. Hosts without the hook count as always showing. */
function useTabVisible(): boolean {
  try {
    return experimental_useTabVisible();
  } catch {
    return true;
  }
}

/** The document as a small card in the chat. */
export interface CardOptions {
  /** It is on the screen. */
  visible: boolean;
  loading: ReactNode;
  problem(text: string): ReactNode;
}

export function MarkdownOpener({ path, source, Original, card }: PluginFileOpenerProps & { card?: CardOptions }) {
  const sdk = useSdk();
  const navigate = useBbNavigate();
  const [file, setFile] = useState<ResolvedFile | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [previewBase, setPreviewBase] = useState<string | null | undefined>(undefined);
  const [exporting, setExporting] = useState(false);
  /** The part of a file over 4 MB that is open. */
  const [section, setSection] = useState<ChosenSection | null>(null);
  const [beside, setBeside] = useState(() => isKept(BESIDE_KEY));
  const [mode, setMode] = useState<"rich" | "source">("rich");
  /** The text the source view starts with, until the session loads another one. */
  const [sourceSeed, setSourceSeed] = useState({ mountId: -1, text: "" });
  const [comparing, setComparing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** The editor (its `mountId`) where ⌘Z just took back what another program wrote. It may be off the screen, and the file loses it, too. */
  const [undone, setUndone] = useState<number | null>(null);
  /** Lines beside the text show who changed it last. */
  const [showAuthors, setShowAuthors] = useState(() => !card && readShowAuthors());
  /** Which changes are shown: those of the last save, all since the file was opened, or since an earlier version. */
  const [changes, setChanges] = useState<"save" | "opened" | "earlier" | null>(null);

  useEffect(() => {
    let cancelled = false;
    setFile(null);
    setProblem(null);
    setChanges(null);
    resolveFile(sdk, source, path).then(
      (resolved) => !cancelled && setFile(resolved),
      (cause: unknown) => !cancelled && setProblem(cause instanceof Error ? cause.message : String(cause)),
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sdk, path, source.kind, source.environmentId, source.threadId, source.experimental_hostId]);

  // A preview URL serves the file's siblings, so relative images can display.
  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    setPreviewBase(undefined);
    sdk.files.createPreview({ hostId: file.hostId, rootPath: file.rootPath }).then(
      (preview) => !cancelled && setPreviewBase(preview.baseUrl),
      () => !cancelled && setPreviewBase(null),
    );
    return () => {
      cancelled = true;
    };
  }, [sdk, file]);

  const tabVisible = useTabVisible();
  const visible = card ? card.visible : tabVisible; // for bb, a card is in no tab
  const settings = useSettings();
  const autosave = !settings.isLoading && settings.values?.autosave !== false;
  const rpc = useRpc<HistoryContract>();
  const fileChanged = useRef(() => {});
  const live = useFileWatch(file, visible, () => fileChanged.current());
  const session = useDocumentSession(sdk, file, autosave, {
    visible,
    live,
    editingSource: mode === "source" || section !== null,
    projectId: source.projectId,
    keepVersion: ({ hostId, absPath }, text, kind, before) => rpc.call("history_add", { host: hostId, path: absPath, kind, text, before }),
  });
  fileChanged.current = session.fileChanged;
  const { phase, status, conflict, draft, held, history } = session;
  const committed = useCommitted(sdk, card ? null : file, visible && phase.kind === "ready" && !phase.gate && mode === "rich");
  const { suggestion, settle, remove } = useSuggestion(card ? null : file);
  const { notes, ...noteStore } = useNotes(card ? null : file);
  const authors = useAuthors(file, history, showAuthors && phase.kind === "ready" && !phase.gate && mode === "rich", session.kept, (cause) => setNotice(`Couldn't find out who changed what: ${cause instanceof Error ? cause.message : String(cause)}`));
  const toggleAuthors = () => {
    setShowAuthors(!showAuthors);
    writeShowAuthors(!showAuthors);
  };
  const [showNotes, setShowNotes] = useState(false);
  const agentFile = useAgentFile(sdk, card ? null : file, history.now, visible);
  const [showAgentFile, setShowAgentFile] = useState(false);
  /** The suggestion the editor couldn't read. */
  const [unreadable, setUnreadable] = useState<number | null>(null);
  const onSuggestion = (event: SuggestionEvent) => {
    if (!suggestion) return;
    if (event.kind === "settled") settle(suggestion.id, event.settled);
    else if (event.kind === "unreadable") setUnreadable(suggestion.id);
    else {
      remove(suggestion.id);
      if (event.lost) setNotice(`${event.lost} suggested ${event.lost === 1 ? "change was" : "changes were"} left out: you have changed that part of the file since.`);
    }
  };
  // By hand, a draft is simply the text not saved yet: go on with it, or new typing would replace it.
  const goOn = !settings.isLoading && !autosave && phase.kind === "ready" && status === "saved" && draft !== null && !draft.discarded;
  useEffect(() => {
    if (goOn) session.restoreDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goOn]);
  // Restored text that rich editing refuses: only the source view can edit it. The rich
  // editor before it is gone, and a save would still take that one's text.
  const sourceOnly = phase.kind === "ready" && phase.gate !== null && phase.startDirty;
  useEffect(() => {
    if (sourceOnly) setMode("source");
  }, [sourceOnly]);
  // The file was loaded again, and the section may be another one there.
  const mountId = phase.kind === "ready" ? phase.mountId : null;
  useEffect(() => setSection((now) => (now?.mountId === mountId ? now : null)), [mountId]);
  const lastSave = useMemo(() => (history.beforeSave === null ? null : describeChange(history.beforeSave, history.now)), [history]);
  const shownFrom = changes === "save" ? history.beforeSave : history.opened;
  const patch = useMemo(() => (changes && changes !== "earlier" && shownFrom !== null && shownFrom !== history.now ? patchOf(shownFrom, history.now, path) : null), [changes, shownFrom, history.now, path]);

  const previewRef = useRef(previewBase);
  previewRef.current = previewBase;
  const resolveImageSrc = useCallback(
    (src: string) => {
      const base = previewRef.current;
      if (!base || !file || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(src) || src.startsWith("/")) return src;
      const folder = file.dir === file.rootPath ? "" : file.dir.slice(file.rootPath.length + 1);
      const relative = joinRelative(folder, src.split(/[?#]/)[0]!);
      if (relative === null) return src;
      return `${base.replace(/\/?$/, "/")}${relative.split("/").map(encodeURIComponent).join("/")}`;
    },
    [file],
  );

  const links = useMemo(() => (card || !file ? undefined : linksOf(sdk, file)), [sdk, file, !card]);

  const addImages: SaveImages = async (files, insert) => {
    setNotice(null);
    const images: SavedImage[] = [];
    const problems: string[] = [];
    for (const image of files) {
      try {
        images.push(await saveImage(sdk, file!, image));
      } catch (cause) {
        problems.push(`Couldn't add ${image.name}: ${cause instanceof Error ? cause.message : String(cause)}`);
      }
    }
    if (images.length && !insert(images)) problems.push(`Saved ${images.map(({ src }) => src).join(", ")}, but the document was loaded again meanwhile, so it isn't in the text.`);
    if (problems.length) setNotice(problems.join(" "));
  };

  const openTarget = useCallback(
    (target: ResolvedFile["target"]) => void navigate.experimental_openFilePreview({ target, location: null, opener: MARKDOWN_FILE.test(target.path) ? "rich-markdown" : undefined }),
    [navigate],
  );

  const openLink = useCallback(
    (href: string) => {
      if (/^(https?:|mailto:)/i.test(href)) {
        navigate.openUrl(href);
        return;
      }
      if (!file || /^[a-z][a-z0-9+.-]*:/i.test(href)) return; // other schemes (tel:, vscode: …) are not files
      const relative = decodeURIComponent(href.split("#")[0]!.split("?")[0]!);
      if (!relative) return;
      const base = file.target.kind === "host" ? dirname(file.target.path) : dirname(`/${file.target.path}`).slice(1);
      const joined = relative.startsWith("/") ? relative.replace(/^\/+/, "") : joinRelative(base.replace(/^\//, ""), relative);
      if (joined === null) return;
      const targetPath = file.target.kind === "host" ? `/${joined.replace(/^\/+/, "")}` : joined;
      openTarget({ ...file.target, path: targetPath });
    },
    [file, navigate, openTarget],
  );

  const openImport = (path: string) => {
    const other = file && importedFile(file, path);
    if (other) openTarget(other.target);
  };

  const openCopy = useCallback(
    (copy: ResolvedFile) => void navigate.experimental_openFilePreview({ target: copy.target, location: null, opener: "rich-markdown" }),
    [navigate],
  );

  const keptIn = session.draftKept ? "Your text is kept in this tab and in a local draft." : "Your text is kept in this tab only, so don't close it yet.";

  const saveNow = () => void session.save();
  /** The text to compare with, once another takes its place here. */
  const replaced = useRef<string | null>(null);
  const replace = (run: () => void) => {
    replaced.current = mode === "rich" ? (session.writer.current?.getText() ?? null) : null;
    run();
  };

  /** A note for what is done, with the way back to `before`. It goes with the file. */
  const undoable = (words: string, before: string) => {
    if (noted.current !== undefined) toast.dismiss(noted.current); // without one, it would be all of bb's
    noted.current = toast(words, { action: { label: "Undo", onClick: () => replace(() => void session.restoreVersion(before)) } });
  };
  const noted = useRef<string | number>(undefined);
  useEffect(() => () => void (noted.current !== undefined && toast.dismiss(noted.current)), [file]);

  const openInTab = async () => {
    await session.flush(); // the tab starts from the file, or from the draft
    if (!navigate.experimental_openFilePreview({ target: file!.target, location: null, opener: "rich-markdown" })) setNotice("bb couldn't open this file in a tab here.");
  };

  const chatBox = useRef<ReturnType<typeof useComposer> | null>(null);
  // Only a workspace is where the agent works. Elsewhere it needs the full path.
  const chatPath = file?.target.kind === "workspace" ? shownPath(file) : (file?.absPath ?? "");
  const waits = !autosave || status === "conflict" || status === "failed" || status === "held";
  /** Whether the file won't have this text when the agent looks. */
  const isUnsaved = (text: string | null) => text === null || (waits && text !== history.now);
  const intoChat = (message: string, focus: boolean): boolean => {
    if (!chatBox.current) return false;
    try {
      chatBox.current.insert(message, { at: "end", block: true });
      if (focus) chatBox.current.focus();
    } catch (cause) {
      setNotice(`Couldn't put that in the chat: ${cause instanceof Error ? cause.message : String(cause)}`);
      return false;
    }
    if (!waits) saveNow(); // the lines are those of the file with the last edits
    return true;
  };
  // The empty line ends the quote: what is typed next isn't part of it.
  const toChat = (quote: Quote, text: string | null, ask: boolean) =>
    intoChat(`${placeText(chatPath, quote.lines)}${isUnsaved(text) ? " (not saved yet)" : ""}${quote.text.length <= MAX_QUOTE ? quoted(quote.text) : ""}\n\n`, ask);

  const startTask = async (task: Quote, text: string | null): Promise<"sent" | "added" | null> => {
    if (!waits) await session.save(); // the agent goes to the file at once
    const box = chatBox.current;
    const unsaved = text === null || (text !== history.now && !session.isSaved());
    // What the user has begun to write isn't sent with it. And a new thread may be for another project.
    const send = !!box?.isEmpty && box.scope.kind === "thread" && !unsaved;
    const message = `Do this task from ${placeText(chatPath, task.lines)}${unsaved ? " (not saved yet)" : ""}:\n${task.text.length <= MAX_QUOTE ? quoted(task.text) : ""}\n\nRead the rest of that file first, but do only this task. When it is done and you have checked it, tick its box in the file.\n\n`;
    if (!intoChat(message, !send)) return null;
    if (!send) return "added";
    try {
      // To bb, the box is empty and can't be sent until it is drawn with the new text.
      for (let left = 40; box.isSubmittingBlocked && left > 0; left -= 1) await new Promise((resolve) => setTimeout(resolve, 25));
      await box.submit({ experimental_mode: "queue-if-active" });
      return "sent";
    } catch (cause) {
      setNotice(`The task is in the chat box, but it wasn't sent: ${cause instanceof Error ? cause.message : String(cause)}`);
      return "added";
    }
  };

  const noteFailed = (cause: unknown) => setNotice(`Couldn't change the note: ${cause instanceof Error ? cause.message : String(cause)}`);
  const sendNotes = async () => {
    const ids = notes.filter(({ state }) => state === "new").map(({ id }) => id);
    const read = await session.writer.current?.quoteNotes?.(ids);
    if (read && intoChat(notesMessage(chatPath, isUnsaved(read.text), notes, read.quotes), true)) await noteStore.mark(ids, "chat").catch(noteFailed);
  };

  const toSource = () => {
    if (phase.kind !== "ready") return;
    setSourceSeed({ mountId: phase.mountId, text: phase.gate && !section ? phase.text : (session.writer.current?.getText() ?? phase.text) });
    setSection(null);
    setMode("source");
  };
  const mdx = !!file && (/\.mdx$/i.test(file.absPath) || !!toolOf(file)?.allMdx);
  const closeSection = async () => {
    await session.flush();
    const text = session.writer.current?.getText();
    setSection(null);
    if (text !== undefined) session.remount(text, !session.isSaved(), openFile(text, file!.absPath, toolOf(file)?.allMdx));
  };
  const toRich = () => {
    const text = session.writer.current?.getText() ?? sourceSeed.text;
    const opened = openFile(text, file!.absPath, toolOf(file)?.allMdx);
    if (!opened.ok) {
      setNotice(`Rich editing is off because ${GATE_MESSAGES[opened.reason]}. Keep editing the source.`);
      return;
    }
    setNotice(null);
    session.remount(text, true, opened);
    setMode("rich");
  };

  const isUsed = useCommands(visible && !card && phase.kind === "ready", {
    can: (command) => (command === "source" ? !sourceOnly || mode === "source" : command === "save" ? !session.isSaved() : mode === "rich" && (section !== null || (phase.kind === "ready" && !phase.gate))),
    run: (command) => {
      if (command === "save") saveNow();
      else if (command !== "source") session.writer.current?.command?.(command);
      else if (mode === "rich") toSource();
      else toRich();
    },
  });

  const header = useMemo(
    () => (file ? <FileLink target={file.target} className="truncate text-sm font-medium hover:underline">{path.split("/").pop()}</FileLink> : <span className="truncate text-sm">{path}</span>),
    [file, path],
  );

  if (card && (problem || phase.kind === "error")) return card.problem(problem ?? (phase.kind === "error" ? phase.message : ""));
  if (problem || phase.kind === "error") {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <Banner tone="error">Markwright couldn't open this file: {problem ?? (phase.kind === "error" ? phase.message : "")}</Banner>
        <div className="min-h-0 flex-1 overflow-auto">
          <Original />
        </div>
      </div>
    );
  }
  if (!file || phase.kind === "loading" || previewBase === undefined) {
    if (card) return card.loading;
    return (
      <div className="bbmd-loading mx-auto max-w-3xl px-12 pt-16" role="status">
        <span className="sr-only">Loading…</span>
        {[40, 92, 86, 60, 90, 72].map((width, i) => (
          <div key={i} aria-hidden style={{ width: `${width}%`, height: i ? 12 : 24 }} />
        ))}
      </div>
    );
  }

  const gated = section ? null : phase.gate;
  /** The editor asks about each place both changed. The source view can only take a whole version. */
  const asks = mode === "rich" && conflict !== null && conflict.asks;

  return (
    <div
      onPointerDownCapture={isUsed}
      onFocusCapture={isUsed}
      className={card ? "bbmd-app flex max-h-[28rem] flex-col" : "bbmd-app flex h-full min-h-0 flex-col bg-background"}
      onPointerEnter={() => {
        session.look();
        agentFile?.look();
      }}
      onKeyDownCapture={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          saveNow();
        }
      }}
    >
      <div className={`flex items-center gap-2 border-b border-border ${card ? "px-3 py-1.5" : "px-4 py-2"}`}>
        <div className="min-w-20 flex-1">{header}</div>
        {/* Always the same elements, for the same reason as Save below. */}
        <span aria-live="polite" className="flex min-w-0">
          <button
            type="button"
            disabled={history.beforeSave === null && history.opened === history.now}
            aria-expanded={changes !== null}
            title={status === "saved" && lastSave ? `Saved: ${lastSave.summary}\n${lastSave.example}\n\nClick to see what changed` : "See what changed"}
            onClick={() => setChanges((shown) => (shown ? null : history.beforeSave === null ? "opened" : "save"))}
            className={`truncate rounded text-xs enabled:hover:underline ${status === "failed" ? "bbmd-shake" : ""} ${status === "conflict" || status === "failed" || status === "held" ? "text-destructive" : "text-muted-foreground"}`}
          >
            {/* One picture that changes, so nothing is added to the page. */}
            <svg aria-hidden viewBox="0 0 12 12" className="bbmd-state" data-state={gated && mode === "rich" ? "none" : status}>
              <circle cx="6" cy="6" r="3" />
              <path d="M2.5 6.5 5 9l4.5-5.5" pathLength="1" />
            </svg>
            {gated && mode === "rich" ? "Read-only preview" : status === "saved" && lastSave ? `Saved: ${lastSave.summary}` : status === "conflict" && conflict?.diskText === null ? "File is missing" : STATUS_TEXT[status]}
          </button>
        </span>
        {/* Hidden, not removed, while saved: on a long page, every element added or removed makes bb restyle the whole page. */}
        <button type="button" className={`${action} bbmd-appear`} onClick={saveNow} title="Save (⌘S)" hidden={status !== "unsaved" && status !== "failed"}>
          Save
        </button>
        <button type="button" className={`${action} bbmd-appear`} onClick={session.discard} title="Throw away your unsaved changes" hidden={autosave || (status !== "unsaved" && status !== "failed" && status !== "held")}>
          Discard
        </button>
        <button type="button" className={`${action} shrink-0`} aria-expanded={showNotes} title="Your notes for the agent" hidden={notes.length === 0} onClick={() => setShowNotes((shown) => !shown)}>
          Notes {notes.filter(({ state }) => state !== "done").length || "✓"}
        </button>
        <button type="button" className={`${action} shrink-0`} aria-expanded={showAgentFile} title="What to know about this file for agents" hidden={!agentFile} onClick={() => setShowAgentFile((shown) => !shown)}>
          Agent file {agentFile?.warnings ? `⚠ ${agentFile.warnings}` : "✓"}
        </button>
        <button type="button" className={action} aria-label="History" hidden={!!card} aria-expanded={changes === "earlier"} title="History: see earlier versions of this file" onClick={() => setChanges((shown) => (shown === "earlier" ? null : "earlier"))}>
          <svg aria-hidden viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" className="h-4 w-3">
            <circle cx="8" cy="8" r="6.5" />
            <path d="M8 4.5V8l2.5 1.5" />
          </svg>
        </button>
        <div role="group" aria-label="View" className={`${card && mode === "rich" ? "hidden" : "flex"} shrink-0 overflow-hidden rounded border border-border text-xs`}>
          <button type="button" aria-pressed={mode === "rich"} onClick={() => (mode === "source" ? toRich() : undefined)} className="px-2 py-0.5 aria-pressed:bg-state-active">
            Rich
          </button>
          <button type="button" aria-pressed={mode === "source"} onClick={() => (mode === "rich" ? toSource() : undefined)} className="px-2 py-0.5 aria-pressed:bg-state-active">
            Source
          </button>
        </div>
        {mode === "source" && !card && canPreview(phase.text) ? (
          <button type="button" className={`${action} aria-pressed:bg-state-active`} aria-pressed={beside} title="Show how it looks, beside the source" onClick={() => { setBeside(!beside); keep(BESIDE_KEY, !beside); }}>
            Side by side
          </button>
        ) : null}
        {card ? (
          <button type="button" className={`${action} shrink-0`} onClick={() => void openInTab()}>
            Open in tab
          </button>
        ) : null}
        <button type="button" className={`${action} shrink-0`} hidden={!!card} aria-expanded={exporting} title="Copy as rich text, or save as HTML, for Word or as PDF" onClick={() => setExporting((shown) => !shown)}>
          Export
        </button>
        <button type="button" className={action} hidden={!!card} title="Open in your editor" onClick={() => navigate.experimental_openFileExternally({ target: file.target, location: null })}>
          <Icon name="ArrowUpRight" aria-hidden className="bbmd-icon" />
        </button>
      </div>

      {exporting ? <ExportBar sdk={sdk} file={file} mdx={mdx} text={() => session.writer.current?.getText() ?? phase.text} selected={() => (mode === "rich" ? (session.writer.current?.selected?.() ?? null) : null)} onClose={() => setExporting(false)} /> : null}

      {changes ? (
        <div className="max-h-[40vh] shrink-0 overflow-auto border-b border-border" role="region" aria-label="What changed">
          <div className="flex items-center gap-2 px-4 py-2 text-xs">
            <div role="group" aria-label="Changes" className="flex overflow-hidden rounded border border-border">
              <button type="button" aria-pressed={changes === "save"} disabled={history.beforeSave === null} onClick={() => setChanges("save")} className="px-2 py-0.5 disabled:opacity-50 aria-pressed:bg-state-active">
                Last save
              </button>
              <button type="button" aria-pressed={changes === "opened"} onClick={() => setChanges("opened")} className="px-2 py-0.5 aria-pressed:bg-state-active">
                Since I opened this file
              </button>
              <button type="button" aria-pressed={changes === "earlier"} onClick={() => setChanges("earlier")} className="px-2 py-0.5 aria-pressed:bg-state-active">
                Earlier versions
              </button>
            </div>
            <span className="flex-1" />
            <button type="button" className={`${action} disabled:opacity-50 aria-pressed:bg-state-active`} hidden={!!card} aria-pressed={showAuthors} disabled={mode === "source" || gated !== null} title="A line beside each block shows who changed it last" onClick={toggleAuthors}>
              Who changed what
            </button>
            <button type="button" className={action} onClick={() => setChanges(null)}>
              Close
            </button>
          </div>
          {changes === "earlier" ? (
            <EarlierVersions
              key={`${file.hostId}:${file.absPath}`}
              file={file}
              now={history.now}
              blocked={conflict !== null}
              onRestore={(text) => {
                setChanges(null);
                setComparing(false);
                replace(() => void session.restoreVersion(text));
                toast("Went back to an earlier version.");
              }}
            />
          ) : patch ? <Diff patch={patch} path={path} /> : <p className="px-4 pb-2 text-xs text-muted-foreground">{shownFrom === null ? "The file was changed outside Markwright since the last save." : "Nothing has changed."}</p>}
        </div>
      ) : null}

      {showAgentFile && agentFile ? <AgentPanel facts={agentFile.facts} imports={agentFile.imports} onOpen={openImport} onClose={() => setShowAgentFile(false)} /> : null}

      {showNotes && notes.length ? (
        <NoteList
          notes={notes}
          blocked={mode === "rich" && !gated ? null : "Switch to Rich to send your notes."}
          onSend={sendNotes}
          onGo={(id) => setNotice(session.writer.current?.goToNote?.(id) ? null : "The text of this note has changed or is gone.")}
          onMark={(id, state) => void noteStore.mark([id], state).catch(noteFailed)}
          onRemove={(id) => void noteStore.remove(id).catch(noteFailed)}
          onClose={() => setShowNotes(false)}
        />
      ) : null}

      {conflict ? (
        <Banner tone="warning">
          <span className="font-medium">{conflict.diskText === null ? "This file was moved or deleted, so nothing is being saved." : asks ? "You and another program changed the same text." : "This file changed on disk while you were editing."}</span>
          {asks ? "Choose for each place: yours is blue, theirs is green. Nothing is saved until then." : null}
          {conflict.diskText !== null ? (
            <>
              <button type="button" className={action} onClick={() => setComparing((value) => !value)}>
                {comparing ? "Hide changes" : "Compare"}
              </button>
              {asks ? null : (
                <button type="button" className={action} onClick={() => {
                  const mine = session.writer.current?.getText() ?? conflict.mine;
                  setComparing(false);
                  session.takeTheirs();
                  undoable("Took the version on disk.", mine);
                }}>
                  Use theirs
                </button>
              )}
            </>
          ) : null}
          {conflict.diskText === null ? <SaveCopy file={file} save={session.saveCopy} onOpen={openCopy} /> : null}
          {asks ? null : (
            <button type="button" className={action} onClick={() => { setComparing(false); session.keepMine(); }}>
              {conflict.diskText === null ? "Put it back here" : "Keep mine"}
            </button>
          )}
        </Banner>
      ) : null}
      {conflict && comparing && conflict.diskText !== null ? (
        <div className="max-h-[40vh] overflow-auto border-b border-border">
          <p className="px-4 pt-2 text-xs text-muted-foreground">Lines marked + are your unsaved version; − is what's on disk now.</p>
          <Diff patch={patchOf(conflict.diskText, conflict.mine, path)} path={path} />
        </div>
      ) : null}
      {held && mode === "rich" ? (
        <Banner tone="warning">
          <span className="font-medium">{held.problem ? `This change would break the file for sites that build it: ${held.problem}.` : "This change can't be saved exactly: Markdown would read it differently."}</span> {keptIn}
          {conflict ? null : (
            <button type="button" className={action} onClick={() => setComparing((value) => !value)}>
              {comparing ? "Hide changes" : "Show me"}
            </button>
          )}
          <button type="button" className={action} onClick={() => session.writer.current?.undo?.()}>
            Undo
          </button>
          <button type="button" className={action} onClick={() => { setComparing(false); toSource(); }}>
            Edit source
          </button>
          <button type="button" className={action} title={held.problem ? "Write it as it is. A site that uses this file may not build until it is corrected." : "The block you edited may lose formatting. The rest of the file stays as it is."} onClick={() => { setComparing(false); session.saveAnyway(); }}>
            Save anyway
          </button>
        </Banner>
      ) : null}
      {held && !conflict && comparing && mode === "rich" ? (
        <div className="max-h-[40vh] overflow-auto border-b border-border">
          <p className="px-4 pt-2 text-xs text-muted-foreground">Lines marked + are what would be written; − is what's in the file now.</p>
          {held.before === held.text ? <p className="px-4 py-2 text-sm">The file would stay as it is.</p> : <Diff patch={patchOf(held.before, held.text, path)} path={path} />}
        </div>
      ) : null}
      {draft && !conflict && !held ? (
        <Banner tone="info">
          {draft.discarded ? "Your unsaved changes were thrown away." : "Unsaved changes from an earlier session were kept."}
          <button type="button" className={action} onClick={() => {
            const shown = session.writer.current?.getText() ?? phase.text;
            replace(() => void (session.restoreDraft() && undoable("Draft restored.", shown)));
          }}>
            {draft.discarded ? "Bring them back" : "Restore"}
          </button>
          <button type="button" className={action} onClick={session.discardDraft}>
            {draft.discarded ? "OK" : "Discard"}
          </button>
        </Banner>
      ) : null}
      {status === "failed" ? <Banner tone="error">Couldn't save. {keptIn} <button type="button" className={action} onClick={saveNow}>Retry</button></Banner> : null}
      {!autosave && status === "unsaved" && !session.draftKept ? <Banner tone="warning">{keptIn} Save to keep it.</Banner> : null}
      {notice ? <Banner tone="info">{notice}</Banner> : null}
      {undone === phase.mountId && mode === "rich" ? <Banner tone="info">You undid a change from outside Markwright. ⇧⌘Z brings it back.</Banner> : null}
      {showAuthors && mode === "rich" && !gated ? (
        <Banner tone="info">
          <span>
            Who changed it last: <span className="bbmd-by-you mx-2">you</span> <span className="bbmd-by-outside mx-2">outside Markwright</span>
          </span>
          <span className="text-xs text-muted-foreground">Point at a block to see when. Without a line, it is as Markwright first saw it.</span>
          <button type="button" className={action} onClick={toggleAuthors}>
            Hide
          </button>
        </Banner>
      ) : null}
      {suggestion && (mode === "source" || gated || unreadable === suggestion.id) ? (
        <Banner tone="info">
          An agent suggested changes to this file. {mode === "source" && !gated ? "Switch to Rich to see them." : "They can't be shown, because rich editing doesn't open one of the versions."}
          <button type="button" className={action} onClick={() => remove(suggestion.id)}>
            Dismiss
          </button>
        </Banner>
      ) : null}
      {gated && mode === "rich" ? (
        <Banner tone="info">
          Rich editing is off because {GATE_MESSAGES[gated]}.
          <button type="button" className={action} onClick={toSource}>
            Edit source
          </button>
        </Banner>
      ) : null}

      {section && mode === "rich" ? (
        <Banner tone="info">
          <span className="min-w-0 truncate">Only “{section.title}” is open. The rest of the file stays as it is.</span>
          <button type="button" className={action} onClick={() => void closeSection()}>
            All sections
          </button>
        </Banner>
      ) : null}
      {gated === "too-large" && mode === "rich" && !card ? <SectionList text={phase.text} mdx={mdx} mountId={phase.mountId} onChoose={setSection} /> : null}

      {card ? null : <ChatBox box={chatBox} />}
      <div data-mode={mode} className="bbmd-view min-h-0 flex-1 overflow-y-auto">
        {mode === "source" ? (
          <SourceEditor key={`s${phase.mountId}`} text={sourceSeed.mountId === phase.mountId ? sourceSeed.text : phase.text} writer={session.writer} onDirty={session.markDirty} beside={beside} />
        ) : section ? (
          <SectionEditor key={`p${section.mountId}`} chosen={section} writer={session.writer} resolveImageSrc={resolveImageSrc} onImages={addImages} links={links} tool={toolOf(file)?.tool} onDirty={session.markDirty} onOpenLink={openLink} onOpenImport={openImport} onMerge={session.mergeAgain} />
        ) : !phase.opened.ok ? (
          <Original />
        ) : (
          <RichEditor key={`r${phase.mountId}`} text={phase.text} opened={phase.opened} before={replaced} resolveImageSrc={resolveImageSrc} onImages={addImages} links={links} tool={toolOf(file)?.tool} writer={session.writer} onDirty={session.markDirty} onOpenLink={openLink} imports={agentFile?.imports} onOpenImport={openImport} suggestion={suggestion} unsaved={phase.startDirty} onSuggestion={onSuggestion} onMerge={session.mergeAgain} authors={authors} onOutsideUndone={(now) => setUndone(now ? phase.mountId : null)} compact={!!card} confetti={settings.values?.confetti !== false} committed={committed} {...(card ? {} : { onChat: toChat, onTask: startTask, notes, onNote: noteStore.add })} />
        )}
      </div>
    </div>
  );
}
