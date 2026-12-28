import { isTop, placeIn, scrollToTop, topOf } from "./place";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import {
  experimental_Diff as Diff,
  experimental_FileLink as FileLink,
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
import { Icon } from "../editor/icons";
import type { SavedImage, SaveImages } from "../editor/images";
import { toolOf } from "./docs-tool";
import { SectionEditor, SectionList, type ChosenSection } from "./SectionEditor";
import { canPreview } from "./SourceEditor";
import { MARKDOWN } from "./source-lines";
import { useFinder } from "../files/kit/finder";
import { SourcePane } from "../files/kit/SourcePane";
import { nextKey } from "../editor/query";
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
import { Segments } from "./Panel";
import { ChangesPanel, ChatBox, ConflictBanner, DraftBanner, keptIn, Loading, SaveProblem, SaveState, useTabVisible, type Changes } from "./shell";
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

const action = "bbmd-tool bbmd-lined";
const square = "bbmd-tool bbmd-square";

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
  const place = useMemo(() => file && placeIn(file), [file]);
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
  const [changes, setChanges] = useState<Changes | null>(null);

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
  const frame = useRef<HTMLDivElement>(null);
  const finder = useFinder(frame);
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
  // The user goes on where they were. A section is a page of its own.
  const page = useRef<HTMLDivElement>(null);
  const isWhole = !card && mode === "rich" && section === null && phase.kind === "ready" && !phase.gate;
  useLayoutEffect(() => {
    const scroller = page.current;
    const text = scroller?.querySelector<HTMLElement>(".ProseMirror");
    if (!isWhole || !place || !scroller || !text) return;
    const top = place.was("top", isTop);
    if (top) scrollToTop(scroller, text, top);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => void (timer ??= setTimeout(() => {
      timer = undefined;
      if (text.isConnected) place.keep({ top: topOf(scroller, text) ?? undefined });
    }, 300));
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      scroller.removeEventListener("scroll", onScroll);
    };
  }, [isWhole, place, mountId]);
  useEffect(() => setSection((now) => (now?.mountId === mountId ? now : null)), [mountId]);
  const lastSave = useMemo(() => (history.beforeSave === null ? null : describeChange(history.beforeSave, history.now)), [history]);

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
    can: (command) => (command === "source" ? !sourceOnly || mode === "source" : command === "save" ? !session.isSaved() : (command === "find" && mode === "source") || mode === "rich" && (section !== null || (phase.kind === "ready" && !phase.gate))),
    run: (command) => {
      if (command === "save") saveNow();
      else if (command !== "source") session.writer.current?.command?.(command);
      else if (mode === "rich") toSource();
      else toRich();
    },
  });

  const header = useMemo(
    () => (file ? <FileLink target={file.target} className="truncate text-[13.5px] font-semibold hover:underline">{path.split("/").pop()}</FileLink> : <span className="truncate text-sm">{path}</span>),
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
  if (!file || phase.kind === "loading" || previewBase === undefined) return card ? card.loading : <Loading />;

  const gated = section ? null : phase.gate;
  /** The editor asks about each place both changed. The source view merges other lines, and for the same lines takes a whole version. */
  const asks = mode === "rich" && conflict !== null && conflict.asks;

  return (
    <div
      ref={frame}
      onPointerDownCapture={isUsed}
      onFocusCapture={isUsed}
      className={card ? "bbmd-app flex max-h-[28rem] flex-col" : "bbmd-app flex h-full min-h-0 flex-col bg-background"}
      onPointerEnter={() => {
        session.look();
        agentFile?.look();
      }}
      onKeyDownCapture={(event) => {
        if (!card && finder.onKey(event)) return;
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          saveNow();
        }
      }}
      onKeyDown={(event) => {
        // With Find closed, "the next match" opens it with what it had.
        if (card || !nextKey(event) || event.defaultPrevented) return;
        event.preventDefault();
        session.writer.current?.command?.("find");
      }}
    >
      <div data-tools className={`bbmd-head flex items-center gap-1.5 border-b border-border ${card ? "px-3 py-1.5" : "py-2 pl-4 pr-3"}`}>
        <div className="bbmd-head-name flex min-w-20 flex-1 items-center gap-2">
          {card ? null : <Icon name={agentFile ? "template-agents" : "file"} className="text-muted-foreground" />}
          {header}
        </div>
        <SaveState session={session} autosave={autosave} readOnly={gated !== null && mode === "rich"} lastSave={lastSave} open={changes !== null} onChanges={() => setChanges((shown) => (shown ? null : history.beforeSave === null ? "opened" : "save"))} />
        <button type="button" className="bbmd-tool shrink-0" aria-expanded={showNotes} title="Your notes for the agent" hidden={notes.length === 0} onClick={() => setShowNotes((shown) => !shown)}>
          <Icon name="note" />
          Notes {notes.filter(({ state }) => state !== "done").length || "✓"}
        </button>
        <button type="button" className="bbmd-tool shrink-0" aria-expanded={showAgentFile} title="What to know about this file for agents" hidden={!agentFile} onClick={() => setShowAgentFile((shown) => !shown)}>
          Agent file {agentFile?.warnings ? `⚠ ${agentFile.warnings}` : "✓"}
        </button>
        <Segments
          label="View"
          value={mode}
          hidden={!!card && mode === "rich"}
          items={[
            { value: "rich", label: "Rich" },
            { value: "source", label: "Source" },
          ]}
          onChoose={(view) => (view === "rich" ? toRich() : toSource())}
        />
        {mode === "source" && !card && canPreview(phase.text) ? (
          <button type="button" className="bbmd-tool shrink-0" aria-pressed={beside} aria-label="Side by side" title="Show how it looks, beside the source" onClick={() => { setBeside(!beside); keep(BESIDE_KEY, !beside); }}>
            <Icon name="mermaid-class" className="bbmd-turned" />
            <span className="bbmd-wide">Side by side</span>
          </button>
        ) : null}
        {card ? (
          <button type="button" className={`${action} shrink-0`} onClick={() => void openInTab()}>
            Open in tab
          </button>
        ) : null}
        {card ? null : finder.button}
        <button type="button" className={square} aria-label="History" hidden={!!card} aria-expanded={changes === "earlier"} title="History: see earlier versions of this file" onClick={() => setChanges((shown) => (shown === "earlier" ? null : "earlier"))}>
          <Icon name="history" />
        </button>
        <button type="button" className={`${square} bbmd-head-less`} aria-label="Export" hidden={!!card} aria-expanded={exporting} title="Export: copy as rich text, or save as HTML, for Word or as PDF" onClick={() => setExporting((shown) => !shown)}>
          <Icon name="export" />
        </button>
        <button type="button" className={`${square} bbmd-head-less`} aria-label="Open in your editor" hidden={!!card} title="Open in your editor" onClick={() => navigate.experimental_openFileExternally({ target: file.target, location: null })}>
          <Icon name="open" className="bbmd-go" />
        </button>
      </div>

      {exporting ? <ExportBar sdk={sdk} file={file} mdx={mdx} text={() => session.writer.current?.getText() ?? phase.text} selected={() => (mode === "rich" ? (session.writer.current?.selected?.() ?? null) : null)} onClose={() => setExporting(false)} /> : null}

      {changes ? (
        <ChangesPanel shown={changes} onShow={setChanges} file={file} path={path} session={session} onRestore={(text) => {
          setChanges(null);
          setComparing(false);
          replace(() => void session.restoreVersion(text));
          toast("Went back to an earlier version.");
        }}>
          <button type="button" aria-label="Who changed what" className="bbmd-tool" hidden={!!card} aria-pressed={showAuthors} disabled={mode === "source" || gated !== null} title="A line beside each block shows who changed it last" onClick={toggleAuthors}>
            <Icon name="you" />
            <span className="bbmd-wide">Who changed what</span>
          </button>
        </ChangesPanel>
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

      <ConflictBanner file={file} path={path} session={session} asks={asks} comparing={comparing} onCompare={setComparing} onOpenCopy={openCopy} onTook={(mine) => undoable("Took the version on disk.", mine)} />
      {held && mode === "rich" ? (
        <Banner tone="warning">
          <span className="font-medium">{held.problem ? `This change would break the file for sites that build it: ${held.problem}.` : "This change can't be saved exactly: Markdown would read it differently."}</span> {keptIn(session)}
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
      {held ? null : <DraftBanner session={session} onRestore={() => {
        const shown = session.writer.current?.getText() ?? phase.text;
        replace(() => void (session.restoreDraft() && undoable("Draft restored.", shown)));
      }} />}
      <SaveProblem session={session} autosave={autosave} />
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
      <div ref={page} data-mode={mode} className="bbmd-view min-h-0 flex-1 overflow-y-auto">
        {mode === "source" ? (
          <SourcePane
            key={`s${phase.mountId}`}
            label="Markdown source"
            syntax={MARKDOWN}
            text={sourceSeed.mountId === phase.mountId ? sourceSeed.text : phase.text}
            writer={session.writer}
            onDirty={session.markDirty}
            beside={beside && !card}
            place={place!}
            onChat={card ? undefined : (where, text, ask) => {
              const [first, last = first] = where.match(/\d+/g)!.map(Number);
              return toChat({ text, lines: [first!, last!] }, session.writer.current!.getText(), ask);
            }}
          />
        ) : section ? finder.around(
          <SectionEditor key={`p${section.mountId}`} chosen={section} writer={session.writer} resolveImageSrc={resolveImageSrc} onImages={addImages} links={links} tool={toolOf(file)?.tool} onDirty={session.markDirty} onOpenLink={openLink} onOpenImport={openImport} onMerge={session.mergeAgain} />,
        ) : !phase.opened.ok ? (
          <Original />
        ) : finder.around(
          <RichEditor key={`r${phase.mountId}`} text={phase.text} opened={phase.opened} before={replaced} resolveImageSrc={resolveImageSrc} onImages={addImages} links={links} tool={toolOf(file)?.tool} writer={session.writer} onDirty={session.markDirty} onOpenLink={openLink} imports={agentFile?.imports} onOpenImport={openImport} suggestion={suggestion} unsaved={phase.startDirty} onSuggestion={onSuggestion} onMerge={session.mergeAgain} authors={authors} onOutsideUndone={(now) => setUndone(now ? phase.mountId : null)} compact={!!card} confetti={settings.values?.confetti !== false} committed={committed} {...(card ? {} : { onChat: toChat, onTask: startTask, notes, onNote: noteStore.add })} />,
        )}
      </div>
      {finder.list}
    </div>
  );
}
