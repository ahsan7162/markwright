// One open file: load, autosave with compare-and-swap, notice outside edits.
// The visible editor (rich or source) registers a Writer; the session never
// touches editor state directly.
import type { EditorCommand } from "../editor/RichEditor";
import { useCallback, useEffect, useRef, useState } from "react";
import type { useSdk } from "@get-bb/plugin-sdk/app";
import { MAX_RICH_BYTES, openFile as readFile, type GateReason, type Opened } from "../fidelity/document";
import type { Quote } from "../fidelity/quote";
import type { VersionKind } from "../history/store";
import { findTool, toolOf } from "./docs-tool";
import type { ResolvedFile } from "./resolve-file";

type Sdk = ReturnType<typeof useSdk>;
type ThreadEvent = Parameters<Extract<Parameters<Sdk["subscribe"]>[0], { event: "thread:changed" }>["callback"]>[0];

export const AUTOSAVE_MS = 800;
/** The first wait between disk checks, and the wait again after anything changes. */
export const POLL_MS = 3000;
/**
 * Each check that finds nothing new doubles the wait, up to this: the longest an
 * outside edit can go unseen while nobody touches the panel and no agent reports
 * it. (0.1.0 read every 3 s.)
 */
export const MAX_POLL_MS = 10_000;
/** The same, while the server tells of each change: then this is only a safety net. */
export const LIVE_POLL_MS = 60_000;
/** An agent's events, and the pointer moving onto the panel, check at most once per this. */
export const NUDGE_MS = 1000;
/** A missing file is read again after this: some programs save by deleting a file and writing it anew. */
export const MISSING_MS = 500;
/** bb neither reads nor writes a larger file. */
export const MAX_WRITE_BYTES = 25 * 1024 * 1024;
/** The same in characters of base64. */
const MAX_BINARY_LENGTH = Math.floor(MAX_WRITE_BYTES / 3) * 4;
/** For a file that isn't Markdown: nothing was parsed, and its own editor says what it can't open. */
const NOT_PARSED: Opened = { ok: false, reason: "too-large" };

export interface WatchOptions {
  /** The panel tab is showing. While it isn't, nothing is read; it checks once when it shows again. */
  visible?: boolean;
  /** The server watches the file, and `fileChanged` is called for each change. */
  live?: boolean;
  /** The source view is open, so even a file rich editing refused is being edited. */
  editingSource?: boolean;
  /** Not a Markdown file. `binary`: its text here is base64. */
  format?: { binary: boolean };
  /** The file's project, to ignore agents working elsewhere. */
  projectId?: string | null;
  /** Keep a version of the file's text in the history. `before`: only if it has no version with this text. */
  keepVersion?: (file: ResolvedFile, text: string, kind: VersionKind, before: boolean) => Promise<unknown>;
}

/**
 * The files Markwright has open in this window, by host and path. One can be open twice: in a tab, and as
 * a card in the chat.
 */
interface Shared {
  /** Each version written here, by its hash, with the hash of the one it replaced. */
  written: Map<string, string | null>;
  /** The newest of them. */
  last: string | null;
  /** The open sessions: each looks at the file when another has written it. */
  sessions: Set<() => void>;
  /** The last save of an editor that is gone already. */
  closing: Promise<unknown> | null;
}
const shared = new Map<string, Shared>();
function sharedOf(file: ResolvedFile): Shared {
  const key = `${file.hostId}:${file.absPath}`;
  let one = shared.get(key);
  if (!one) shared.set(key, (one = { written: new Map(), last: null, sessions: new Set(), closing: null }));
  return one;
}

/**
 * Whether only Markwright changed the file between these two versions. `newest`: the last one written
 * here when `to` was read. An agent can bring back an older one.
 */
function isOwn({ written, last }: Shared, from: string | null, to: string, newest: string | null): boolean {
  if (to !== last && to !== newest) return false;
  const seen = new Set<string>();
  for (let at: string | null | undefined = to; at && !seen.has(at); at = written.get(at)) {
    if (at === from) return true;
    seen.add(at);
  }
  return false;
}

// Thread events after which a file on disk may differ.
const WRITE_EVENTS = new Set(["item/fileChange/outputDelta", "turn/diff/updated", "item/completed", "turn/completed"]);

/** Whether a thread event may mean an agent changed a file. Event types bb doesn't list say no. */
export function mayHaveWritten(event: ThreadEvent, projectId: string | null | undefined): boolean {
  const project = event.metadata?.projectId;
  if (projectId && project && project !== projectId) return false;
  if (event.changes.includes("storage-changed")) return true;
  return event.metadata?.eventTypes?.some((type) => WRITE_EVENTS.has(type)) ?? false;
}

export interface Writer {
  /** The full file text the editor would save now. */
  getText(): string;
  /**
   * The same text, when its proof may take a while off the main thread. Saves use this when
   * it is there. Not `proven`: the text reads back differently from what the editor shows.
   */
  textForSave?(): Promise<{ text: string; proven: boolean; problem?: string }>;
  /** Take the last change back. */
  undo?(): void;
  /** One of bb's command menu (commands.ts). */
  command?(command: EditorCommand): void;
  /**
   * Show new disk text without remounting; false asks the session to remount instead. ⌘Z takes it back
   * when it is new to the user: "outside" is what another program wrote, and what changed is marked;
   * "chosen" is a version the user took instead of theirs.
   */
  applyExternal(text: string, how?: "outside" | "chosen"): boolean;
  /**
   * The file changed from `base` to `theirs` while the text here changed, too. "merged": the text has
   * both now. "asks": both changed the same text, and the user is asked. "can't": nothing was done.
   */
  merge?(base: string, theirs: string): "merged" | "asks" | "can't";
  /** What these notes are on, from the top. Null: that text isn't there any more. `text`: as for `onChat`. */
  quoteNotes?(ids: readonly number[]): Promise<{ text: string | null; quotes: { id: number; quote: Quote | null }[] }>;
  /** What is selected, as Markdown. Null: nothing is. */
  selected?(): string | null;
  /** Show a place, written as in what goes to the chat (`onChat`). */
  goTo?(place: string): boolean;
  /** Select the text a note is on. False: it isn't there any more. */
  goToNote?(id: number): boolean;
  /** The text just written; the editor re-baselines on it. */
  saved(text: string): void;
}

export type Phase =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  /** `opened` is the one parse of `text` for this mount; the rich editor reuses it. */
  | { kind: "ready"; text: string; opened: Opened; gate: GateReason | null; mountId: number; startDirty: boolean };

export type SaveStatus = "saved" | "unsaved" | "saving" | "conflict" | "failed" | "held";

/** A save that wasn't written, because its text reads back differently from what the editor shows. */
export interface Held {
  /** What would be written. */
  text: string;
  /** The file as it is. */
  before: string;
  /** What a site that builds this MDX would say. */
  problem?: string;
}

export interface Conflict {
  /** Null: the file was moved or deleted. */
  diskText: string | null;
  diskSha: string | null;
  mine: string;
  /** What both versions come from. Null: not known, so they can't be merged. */
  base: string | null;
  /** The editor shows what both changed, and asks about each. */
  asks: boolean;
}

/** The file's text over time, to show what changed. */
export interface Outside {
  before: string;
  now: string;
}
export interface History {
  /** When it was opened. */
  opened: string;
  /** Before the last save. Null when there was none, or something else changed the file since. */
  beforeSave: string | null;
  now: string;
}

interface Draft {
  text: string;
  baseSha: string;
  at: number;
  /** Thrown away just now with Discard, and only kept until the next edit or save. */
  discarded?: true;
}

const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const draftKey = (file: ResolvedFile) => `markwright:draft:${file.hostId}:${file.absPath}`;

function readDraft(file: ResolvedFile): Draft | null {
  try {
    const draft = JSON.parse(localStorage.getItem(draftKey(file)) ?? "null") as Draft | null;
    if (!draft || typeof draft.text !== "string" || Date.now() - draft.at > DRAFT_TTL_MS) return null;
    return draft;
  } catch {
    return null;
  }
}

/** Longer texts get no safety copy: localStorage is small, and bb and its plugins share it. */
const MAX_DRAFT_LENGTH = 2 * 1024 * 1024;

/** False when there is no room for the safety copy. The open edits aren't affected. */
function writeDraft(file: ResolvedFile, text: string, baseSha: string | null): boolean {
  if (text.length > MAX_DRAFT_LENGTH) return false;
  try {
    localStorage.setItem(draftKey(file), JSON.stringify({ text, baseSha: baseSha ?? "", at: Date.now() } satisfies Draft));
    return true;
  } catch {
    return false;
  }
}

function clearDraft(file: ResolvedFile) {
  try {
    localStorage.removeItem(draftKey(file));
  } catch {
    // ignore
  }
}

/** bb's answer for a file that isn't there. A lost connection, say, gives another. */
export const isMissing = (cause: unknown) => (cause as { code?: unknown } | null)?.code === "ENOENT";

/** Create a file, and its folders. bb never replaces an existing one when no version is expected. */
const createArgs = (file: ResolvedFile) => ({
  hostId: file.hostId,
  path: file.absPath,
  // A host file's root is its own folder, which may be gone too.
  rootPath: file.target.kind === "host" ? undefined : file.rootPath,
  expectedSha256: null,
  createParents: true,
});

/** `autosave` off: the file is written only by a call to save(). Unsaved text is still kept as a draft. */
export function useDocumentSession(sdk: Sdk, file: ResolvedFile | null, autosave: boolean, watch: WatchOptions = {}) {
  const { visible = true, live = false, editingSource = false, projectId = null, keepVersion, format } = watch;
  const plain = format !== undefined;
  const binary = format?.binary ?? false;
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [conflict, setConflictState] = useState<Conflict | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [held, setHeld] = useState<Held | null>(null);
  /** The unsaved text is in localStorage, too. */
  const [draftKept, setDraftKept] = useState(true);

  const [history, setHistory] = useState<History>({ opened: "", beforeSave: null, now: "" });
  /** What something else wrote and the user has not dealt with. Versions that came one after another count as one. */
  const [outside, setOutside] = useState<Outside | null>(null);
  const tellOutside = useCallback((now: string) => {
    const was = savedText.current;
    setOutside((old) => {
      const before = old?.now === was ? old.before : was;
      return before === now ? null : { before, now };
    });
  }, []);

  const writer = useRef<Writer | null>(null);
  const sha = useRef<string | null>(null); // the disk version our edits are based on
  const savedText = useRef(""); // the text known to be on disk at `sha`
  const dirty = useRef(false);
  const version = useRef(0);
  const saving = useRef<Promise<void> | null>(null);
  const conflictRef = useRef<Conflict | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountId = useRef(0);
  const epoch = useRef(0); // bumps when a save or a choice moves `sha`; a read from before then is stale

  const autosaves = useRef(autosave);
  autosaves.current = autosave;
  const openFile = useRef(file);
  openFile.current = file;

  /** This session's own entry in `Shared.sessions`. */
  const lookNow = useRef<(() => void) | null>(null);

  const keeper = useRef(keepVersion);
  keeper.current = keepVersion;
  const keeping = useRef<Promise<unknown>>(Promise.resolve());
  const lastKept = useRef<{ file: ResolvedFile; text: string } | null>(null);
  const restoring = useRef(false); // the next save writes an earlier version
  /** In the order of the calls, and never in the way of a save: without a history, all else works. */
  const keep = useCallback((of: ResolvedFile, text: string, kind: VersionKind, before = false) => {
    if (text.length > MAX_RICH_BYTES || (lastKept.current?.file === of && lastKept.current.text === text)) return;
    lastKept.current = { file: of, text };
    keeping.current = keeping.current.then(() => keeper.current?.(of, text, kind, before)).catch(() => {});
  }, []);

  const setConflict = (next: Conflict | null) => {
    conflictRef.current = next;
    setConflictState(next);
  };
  const baseNow = () => (conflictRef.current ? conflictRef.current.base : savedText.current);
  /** The version of the file a draft comes from. Null: not the one on disk, so a restore must ask. */
  const draftBase = () => (conflictRef.current?.base === null ? null : sha.current);

  /** The file changed under unsaved edits: go on with both, or let the user choose. True when merged. */
  const meet = useCallback((disk: { content: string; sha256: string }): boolean => {
    const base = baseNow();
    const result = base === null ? "can't" : (writer.current?.merge?.(base, disk.content) ?? "can't");
    setHeld(null);
    if (result !== "merged") {
      const mine = writer.current?.getText() ?? "";
      setConflict({ diskText: disk.content, diskSha: disk.sha256, mine, base, asks: result === "asks" });
      setStatus("conflict");
      if (file) setDraftKept(writeDraft(file, mine, draftBase()));
      return false;
    }
    epoch.current += 1;
    sha.current = disk.sha256;
    tellOutside(disk.content);
    savedText.current = disk.content;
    setHistory(({ opened }) => ({ opened, beforeSave: null, now: disk.content }));
    setConflict(null);
    setStatus("unsaved");
    return true;
  }, [file, tellOutside]);

  /** Keep a version something else wrote. True when it was Markwright, which has kept it already. */
  const keepOutside = useCallback((disk: { content: string; sha256: string }, newest: string | null): boolean => {
    if (!file) return false;
    const known = sharedOf(file);
    if (isOwn(known, sha.current, disk.sha256, newest)) return true;
    known.written.clear();
    keep(file, savedText.current, "outside", true);
    keep(file, disk.content, "outside");
    return false;
  }, [file, keep]);

  const read = useCallback(async () => {
    if (!file) return null;
    const result = await sdk.files.read({ hostId: file.hostId, path: file.absPath, rootPath: file.rootPath });
    if (binary) return { ...result, content: result.contentEncoding === "base64" ? result.content : btoa(result.content) }; // an empty file, say, counts as text
    if (result.contentEncoding !== "utf8") throw new Error("This file isn't UTF-8 text.");
    return result;
  }, [sdk, file, binary]);

  /** The file, "missing", or null when it can't be read now. */
  const readDisk = useCallback(() => read().catch((cause: unknown) => (isMissing(cause) ? ("missing" as const) : null)), [read]);

  /** What the open editor would save. The file's own text when it is only shown. */
  const textToSave = useCallback(async (source: Writer | null): Promise<{ text: string; proven: boolean; problem?: string }> => {
    if (!source) return { text: savedText.current, proven: true };
    return source.textForSave ? source.textForSave() : { text: source.getText(), proven: true };
  }, []);

  // Parse once per mount. A caller that already opened `text` passes the result in.
  const mount = useCallback((text: string, startDirty = false, opened: Opened = plain ? NOT_PARSED : readFile(text, openFile.current?.absPath ?? "", toolOf(openFile.current)?.allMdx)) => {
    mountId.current += 1;
    setPhase({ kind: "ready", text, opened, gate: opened.ok || plain ? null : opened.reason, mountId: mountId.current, startDirty });
  }, [plain]);

  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    setPhase({ kind: "loading" });
    // The same file, closed just now: its last save comes first.
    Promise.resolve(sharedOf(file).closing)
      .then(async () => (cancelled ? null : (await Promise.all([read(), plain ? null : findTool(sdk, file)]))[0]))
      .then((result) => {
        if (cancelled || !result) return;
        sha.current = result.sha256;
        savedText.current = result.content;
        setHistory({ opened: result.content, beforeSave: null, now: result.content });
        setOutside(null);
        dirty.current = false;
        restoring.current = false;
        setStatus("saved");
        setHeld(null);
        setConflict(null);
        const kept = readDraft(file);
        // A held change can leave the file's own text: there is nothing in it to restore.
        if (kept?.text === result.content) clearDraft(file);
        setDraft(kept?.text === result.content ? null : kept);
        mount(result.content);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setPhase({ kind: "error", message: isMissing(cause) ? "The file isn't there. It may have been moved or deleted." : cause instanceof Error ? cause.message : String(cause) });
      });
    return () => {
      cancelled = true;
    };
  }, [file, read, mount]);

  const save = useCallback(
    // `unproven`: write the text even when it reads back differently from what the editor shows.
    async (overwrite?: { expectedSha256: string | null; unproven?: boolean }): Promise<void> => {
      if (saving.current) await saving.current;
      if (!file || (!overwrite && (!writer.current || !dirty.current))) return;
      if (conflictRef.current && !overwrite) return; // autosave pauses until the user picks a side
      epoch.current += 1;
      const at = epoch.current;
      const startVersion = version.current;
      let holding = false;
      const run = (async () => {
        const source = writer.current;
        // Nothing is written until the text's proof has passed, or the user said to.
        const { text, proven, problem } = await textToSave(source);
        // The user chose the disk's version meanwhile: this text is no longer wanted.
        if (epoch.current !== at) return;
        if (!overwrite && proven && text === savedText.current) {
          dirty.current = false;
          restoring.current = false;
          setStatus("saved");
          setHeld(null);
          clearDraft(file);
          return;
        }
        if (!proven && !overwrite?.unproven) {
          if (writer.current !== source) return; // the source view took over: it saves what it shows
          holding = true;
          setDraftKept(writeDraft(file, text, draftBase()));
          setHeld({ text, before: savedText.current, problem });
          setStatus("held");
          return;
        }
        if (text.length > (binary ? MAX_BINARY_LENGTH : MAX_WRITE_BYTES)) {
          setDraftKept(writeDraft(file, text, draftBase()));
          setHeld(null);
          setStatus("failed");
          return;
        }
        setStatus("saving");
        const missing = () => {
          setDraftKept(writeDraft(file, text, draftBase()));
          setHeld(null);
          setConflict({ diskText: null, diskSha: null, mine: text, base: baseNow(), asks: false });
          setStatus("conflict");
        };
        try {
          const expectedSha256 = overwrite ? overwrite.expectedSha256 : sha.current;
          const result = await sdk.files.write({
            ...(expectedSha256 === null ? createArgs(file) : { hostId: file.hostId, path: file.absPath, rootPath: file.rootPath, expectedSha256 }),
            content: text,
            ...(binary ? { contentEncoding: "base64" as const } : {}),
          });
          if (result.outcome === "written") {
            const beforeSave = conflictRef.current?.diskText ?? savedText.current;
            keep(file, beforeSave, "outside", true);
            keep(file, text, restoring.current ? "restored" : "you");
            restoring.current = false;
            const own = sharedOf(file);
            if (result.sha256 !== expectedSha256) own.written.set(result.sha256, expectedSha256);
            own.last = result.sha256;
            own.sessions.forEach((look) => look !== lookNow.current && look());
            sha.current = result.sha256;
            savedText.current = text;
            setHistory(({ opened }) => ({ opened, beforeSave, now: text }));
            setConflict(null);
            setHeld(null);
            clearDraft(file);
            setDraft((kept) => (kept?.discarded ? null : kept));
            // Show what the file now says, or the next save would be held for the same block.
            if (!proven && version.current === startVersion) {
              if (!writer.current?.applyExternal(text)) mount(text);
            } else writer.current?.saved(text);
            if (version.current === startVersion) {
              dirty.current = false;
              setStatus("saved");
            } else {
              setStatus("unsaved");
            }
            return;
          }
          if (result.currentSha256 === null) return missing();
          const newest = sharedOf(file).last;
          const disk = (await read())!;
          keepOutside(disk, newest);
          meet(disk);
        } catch (cause) {
          if (isMissing(cause)) return missing(); // its folder is gone, too
          setDraftKept(writeDraft(file, text, draftBase()));
          setHeld(null);
          setStatus("failed");
        }
      })();
      saving.current = run;
      try {
        await run;
      } finally {
        saving.current = null;
      }
      if (holding && version.current === startVersion) return; // the same text would be held again
      if (dirty.current && !conflictRef.current) schedule();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sdk, file, read, textToSave, mount, keep, keepOutside, meet, binary],
  );

  /** Put the unsaved text where it survives a crash. */
  const keepDraft = useCallback(async () => {
    const at = version.current;
    const base = draftBase();
    if (!file || !dirty.current) return;
    const { text, proven } = await textToSave(writer.current);
    // Saved, thrown away or changed again meanwhile.
    if (version.current !== at || !dirty.current || draftBase() !== base || openFile.current !== file) return;
    if (!conflictRef.current && proven && text === savedText.current) return save(); // nothing to write: it only says so
    setDraftKept(writeDraft(file, text, base));
  }, [file, textToSave, save]);

  /** Unsaved changes go to the file, or only to the draft when the user saves by hand or has yet to choose a version. */
  const flush = useCallback(() => (autosaves.current && !conflictRef.current ? save() : keepDraft()), [save, keepDraft]);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void flush();
    }, AUTOSAVE_MS);
  }, [flush]);

  // The setting was turned on: save what is waiting.
  useEffect(() => {
    if (autosave && dirty.current && !conflictRef.current) schedule();
  }, [autosave, schedule]);

  const markDirty = useCallback(() => {
    dirty.current = true;
    version.current += 1;
    setDraft((kept) => (kept?.discarded ? null : kept));
    if (conflictRef.current) return schedule();
    // Held until a save passes. By hand, the user tries again when they like.
    if (!autosave) setHeld(null);
    setStatus((current) => (current === "saving" || (current === "held" && autosave) ? current : "unsaved"));
    schedule();
  }, [autosave, schedule]);

  // The source view shows exactly what it saves, so there is nothing to hold back.
  useEffect(() => {
    if (!editingSource) return;
    setHeld(null);
    setStatus((current) => (current === "held" ? "unsaved" : current));
  }, [editingSource]);

  // Outside edits: read the file and compare. True when the disk had moved on.
  const checkOnce = useCallback(async (): Promise<boolean> => {
    if (!file || saving.current || document.visibilityState !== "visible") return false;
    const at = epoch.current;
    const wasMissing = conflictRef.current?.diskText === null;
    const newest = sharedOf(file).last;
    let result = await readDisk();
    if (result === "missing" && !wasMissing) {
      await new Promise((resolve) => setTimeout(resolve, MISSING_MS));
      result = await readDisk();
    }
    // A save that ran meanwhile may have written after this read: its result says nothing new.
    if (!result || epoch.current !== at || saving.current || openFile.current !== file) return false;
    if (result === "missing") {
      if (wasMissing) return false;
      const mine = writer.current?.getText() ?? savedText.current;
      if (dirty.current) setDraftKept(writeDraft(file, mine, draftBase()));
      setConflict({ diskText: null, diskSha: null, mine, base: baseNow(), asks: false });
      setHeld(null);
      setStatus("conflict");
      return true;
    }
    const waits = conflictRef.current;
    if (wasMissing && dirty.current && waits?.base === null && result.sha256 === sha.current) {
      // Back, under a draft of another version: that choice is still open.
      setConflict({ ...waits, diskText: result.content, diskSha: result.sha256 });
      return true;
    }
    if (waits && (waits.base === null ? wasMissing && !dirty.current : (wasMissing && !dirty.current) || result.content === savedText.current)) {
      // It is back, or as it was: go on as before.
      if (dirty.current) writer.current?.merge?.(savedText.current, result.content); // asks nothing any more
      setConflict(null);
      setStatus(dirty.current ? "unsaved" : "saved");
      if (dirty.current) schedule();
    }
    if (result.sha256 === sha.current) return wasMissing;
    if (result.content === savedText.current) {
      sha.current = result.sha256;
      return true;
    }
    if (dirty.current) {
      const known = conflictRef.current;
      if (known?.diskSha === result.sha256) {
        // The user is still choosing. "Keep mine" may be held: leave that up.
        setConflict({ ...known, mine: writer.current?.getText() ?? "" });
        setStatus((current) => (current === "held" ? current : "conflict"));
        return true;
      }
      keepOutside(result, newest);
      if (meet(result)) schedule();
      return true;
    }
    const own = keepOutside(result, newest);
    sha.current = result.sha256;
    if (!own) tellOutside(result.content);
    savedText.current = result.content;
    setHistory(({ opened }) => ({ opened, beforeSave: null, now: result.content }));
    if (!writer.current?.applyExternal(result.content, own ? undefined : "outside")) mount(result.content);
    return true;
  }, [file, readDisk, mount, schedule, keepOutside, meet, tellOutside]);

  // One check at a time, so a slow read can never land after a newer one.
  // A request during a check runs once more when it ends.
  const checking = useRef<Promise<boolean> | null>(null);
  const recheck = useRef(false);
  const check = useCallback((): Promise<boolean> => {
    if (checking.current) {
      recheck.current = true;
      return checking.current;
    }
    const run = (async () => {
      let changed = false;
      try {
        do {
          recheck.current = false;
          if (await checkOnce()) changed = true;
        } while (recheck.current);
      } finally {
        checking.current = null;
      }
      return changed;
    })();
    checking.current = run;
    return run;
  }, [checkOnce]);

  // When to check: as soon as the server says the file changed, on a timer that slows down
  // while nothing changes, on window focus, when the pointer comes back onto the panel, and,
  // for a file nobody watches, soon after an agent's thread reports a file change. Nothing while the tab is hidden; one check when it shows
  // again. A file rich editing refused shows bb's own preview, so it gets no timer,
  // only the other checks.
  const ready = phase.kind === "ready";
  const readOnly = phase.kind === "ready" && phase.gate !== null && !editingSource;
  const missed = useRef(false); // the tab was hidden, so a change may have gone unseen
  const onLook = useRef<(() => void) | null>(null);
  const onChanged = useRef<(() => void) | null>(null);
  const wasLive = useRef(false);
  useEffect(() => {
    if (!file || !ready) return;
    const { sessions } = sharedOf(file);
    const look = () => void check();
    lookNow.current = look;
    if (visible) sessions.add(look);
    return () => void sessions.delete(look);
  }, [file, ready, visible, check]);
  useEffect(() => {
    // The watch began or ended: a change may have gone unseen between.
    if (wasLive.current !== live) missed.current = true;
    wasLive.current = live;
    if (!ready) return;
    const poll = visible && !readOnly;
    const longest = live ? LIVE_POLL_MS : MAX_POLL_MS;
    let stopped = false;
    let wait = POLL_MS;
    let next: ReturnType<typeof setTimeout> | null = null;
    let nudge: ReturnType<typeof setTimeout> | null = null;
    let lastNudge = -Infinity;
    let ticket = 0;

    // `fresh`: something suggests activity, so go back to the short wait.
    const run = async (fresh: boolean) => {
      const mine = ++ticket;
      if (next) clearTimeout(next);
      next = null;
      const changed = await check();
      if (stopped || mine !== ticket) return;
      wait = changed || fresh ? POLL_MS : Math.min(wait * 2, longest);
      if (poll) next = setTimeout(() => void run(false), wait);
    };

    const onAgentEvent = (event: ThreadEvent) => {
      if (nudge || !mayHaveWritten(event, projectId)) return;
      const due = lastNudge + NUDGE_MS - Date.now();
      const go = () => {
        nudge = null;
        lastNudge = Date.now();
        void run(true);
      };
      if (due <= 0) go();
      else nudge = setTimeout(go, due);
    };

    // The user is back on the panel, maybe after editing the file somewhere else.
    let lastLook = -Infinity;
    const look = () => {
      if (Date.now() - lastLook < NUDGE_MS) return;
      lastLook = Date.now();
      void run(true);
    };
    onLook.current = visible ? look : null;
    const onChange = () => void run(true);
    onChanged.current = visible ? onChange : null;

    let unsubscribe: (() => void) | null = null;
    if (visible) {
      if (missed.current) {
        missed.current = false;
        void run(true);
      } else if (poll) {
        next = setTimeout(() => void run(false), wait);
      }
      // Older hosts have no realtime events; the timer still catches every change.
      if (!live && typeof sdk.subscribe === "function") {
        try {
          unsubscribe = sdk.subscribe({ event: "thread:changed", callback: onAgentEvent });
        } catch {
          unsubscribe = null;
        }
      }
    } else {
      missed.current = true;
    }

    const onFocus = () => {
      if (visible) void run(true);
    };
    const onHide = () => {
      if (document.visibilityState === "visible") onFocus();
      else if (dirty.current) void flush();
    };
    const onBlur = () => {
      if (dirty.current) void flush();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      stopped = true;
      if (onLook.current === look) onLook.current = null;
      if (onChanged.current === onChange) onChanged.current = null;
      if (next) clearTimeout(next);
      if (nudge) clearTimeout(nudge);
      unsubscribe?.();
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [ready, readOnly, visible, live, projectId, sdk, check, flush]);

  // Unmount: flush what's pending, and keep a draft in case the write fails. By hand, the
  // draft is all: the file isn't changed behind the user's back.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (file && dirty.current && writer.current) {
        // The editor goes away, too, before the save ends: what it needs of it is taken now.
        const text = writer.current.getText();
        const last = writer.current.textForSave?.() ?? Promise.resolve({ text, proven: true });
        last.catch(() => {}); // a save that needs it says so itself
        writer.current = { getText: () => text, textForSave: () => last, applyExternal: () => true, saved: () => {} };
        // A save that would be held leaves only the safety copy. Without one, writing the
        // edited block as well as Markdown can is better than losing it.
        const kept = writeDraft(file, text, draftBase());
        if (autosaves.current) {
          const own = sharedOf(file);
          const closing = save(kept || conflictRef.current ? undefined : { expectedSha256: sha.current, unproven: true }).finally(() => {
            if (own.closing === closing) own.closing = null;
          });
          own.closing = closing;
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [file],
  );

  const takeTheirs = useCallback(() => {
    const disk = conflictRef.current;
    if (!file || !disk || disk.diskText === null) return;
    keep(file, writer.current?.getText() ?? disk.mine, "unsaved");
    keep(file, disk.diskText, "outside");
    epoch.current += 1;
    sha.current = disk.diskSha;
    savedText.current = disk.diskText;
    const now = disk.diskText;
    setHistory(({ opened }) => ({ opened, beforeSave: null, now }));
    dirty.current = false;
    restoring.current = false;
    setConflict(null);
    setHeld(null);
    setStatus("saved");
    clearDraft(file);
    if (!writer.current?.applyExternal(now, "chosen")) mount(now);
  }, [file, mount, keep]);

  /** Try the merge that waits again: the user has settled what both changed, or the editor is a new one. */
  const mergeAgain = useCallback(() => {
    const disk = conflictRef.current;
    if (disk && disk.diskText !== null && disk.base !== null && !saving.current && meet({ content: disk.diskText, sha256: disk.diskSha! })) schedule();
  }, [meet, schedule]);

  const keepMine = useCallback(() => {
    const disk = conflictRef.current;
    if (!disk) return;
    void save({ expectedSha256: disk.diskSha });
  }, [save]);

  /**
   * Write the open text to another file, for when this one is gone. Never over an existing
   * file. "inexact": Markdown would read the text differently; `anyway` writes it all the same.
   * The edits stay unsaved here: if this file comes back, they go into it.
   */
  const saveCopy = useCallback(
    async (to: ResolvedFile, anyway: boolean): Promise<"saved" | "exists" | "inexact"> => {
      const { text, proven } = await textToSave(writer.current);
      if (!proven && !anyway) return "inexact";
      if (to.absPath === file?.absPath) {
        // This very file: put it back, so the text counts as saved here.
        await save({ expectedSha256: null, unproven: anyway });
        return conflictRef.current ? "exists" : "saved";
      }
      const result = await sdk.files.write({ ...createArgs(to), content: text, ...(binary ? { contentEncoding: "base64" as const } : {}) });
      return result.outcome === "written" ? "saved" : "exists";
    },
    [sdk, file, save, textToSave, binary],
  );

  /** Write a held save as it is. Still never over a version of the file the user hasn't seen. */
  const saveAnyway = useCallback(() => {
    const disk = conflictRef.current;
    void save({ expectedSha256: disk ? disk.diskSha : sha.current, unproven: true });
  }, [save]);

  /** False: there was none, or the file changed since, and the user has to choose. */
  const restoreDraft = useCallback((): boolean => {
    if (!draft || !file) return false;
    setDraft(null);
    dirty.current = true;
    version.current += 1;
    const same = draft.baseSha === sha.current;
    if (!same) {
      // The file changed since the draft was taken: let the user choose, never overwrite silently.
      setConflict({ diskText: savedText.current, diskSha: sha.current, mine: draft.text, base: null, asks: false });
      setStatus("conflict");
    } else {
      setStatus("unsaved");
      schedule();
    }
    mount(draft.text, true);
    return same;
  }, [draft, file, mount, schedule]);

  /** Go back to an earlier version: it replaces the open text, and is saved like any edit. */
  const restoreVersion = useCallback(
    async (text: string) => {
      while (saving.current) await saving.current; // it would tell the new editor that the old text is saved
      if (!file || openFile.current !== file || conflictRef.current) return;
      if (dirty.current) {
        keep(file, savedText.current, "outside", true);
        keep(file, writer.current?.getText() ?? savedText.current, "unsaved");
      }
      setDraft((kept) => (kept?.discarded ? null : kept));
      setHeld(null);
      dirty.current = true;
      restoring.current = true;
      version.current += 1;
      setStatus("unsaved");
      mount(text, true);
      schedule();
    },
    [file, mount, schedule, keep],
  );

  /** Throw the unsaved changes away and show the file as it is. restoreDraft brings them back. */
  const discard = useCallback(() => {
    if (!file || !dirty.current || conflictRef.current) return;
    const text = writer.current?.getText() ?? savedText.current;
    epoch.current += 1; // a save that is still being checked is no longer wanted
    version.current += 1;
    dirty.current = false;
    restoring.current = false;
    if (timer.current) clearTimeout(timer.current);
    clearDraft(file);
    setHeld(null);
    setStatus("saved");
    setDraft(text === savedText.current ? null : { text, baseSha: sha.current ?? "", at: Date.now(), discarded: true });
    mount(savedText.current);
  }, [file, mount]);

  const discardDraft = useCallback(() => {
    if (file) clearDraft(file);
    setDraft(null);
  }, [file]);

  /** Call when the pointer moves onto the panel: checks the disk now (at most once a second). */
  const look = useCallback(() => onLook.current?.(), []);
  /** The server says the file changed. */
  const fileChanged = useCallback(() => onChanged.current?.(), []);

  return {
    phase,
    status,
    conflict,
    draft,
    draftKept,
    held,
    history,
    /** Once the history has all that was sent to it. */
    kept: () => keeping.current,
    writer,
    look,
    fileChanged,
    markDirty,
    /** Whether the file has all that is in the editor. */
    isSaved: () => !dirty.current,
    save,
    flush,
    takeTheirs,
    mergeAgain,
    keepMine,
    saveCopy,
    saveAnyway,
    restoreDraft,
    restoreVersion,
    outside,
    dismissOutside: useCallback(() => setOutside(null), []),
    discard,
    discardDraft,
    remount: mount,
  };
}
