// What the window around every editor has: whether the file is saved, what changed in it, and what to do when it
// changed on disk, too. MarkdownOpener.tsx and ../files/FileOpener.tsx put it together.
import { useEffect, useMemo, useState, type MutableRefObject, type ReactNode } from "react";
import { experimental_Diff as Diff, experimental_useTabVisible, useComposer } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Icon, type IconName } from "../editor/icons";
import { Banner } from "./Banner";
import { patchOf, type describeChange } from "./changes";
import type { SaveStatus, useDocumentSession } from "./document-session";
import { EarlierVersions } from "./EarlierVersions";
import { Panel, Segments } from "./Panel";
import { fileAt, shownPath, type ResolvedFile } from "./resolve-file";

type Session = ReturnType<typeof useDocumentSession>;
/** The file in lines people can read, where it isn't text itself. */
type ToText = (content: string) => string;
const asItIs: ToText = (text) => text;

const action = "bbmd-tool bbmd-lined";

const STATUS_TEXT: Record<SaveStatus, string> = {
  saved: "Saved",
  unsaved: "Unsaved",
  saving: "Saving…",
  conflict: "Changed on disk",
  failed: "Save failed",
  held: "Not saved",
};

/** Beside the name of the file: what it is. Each kind has its colour (editor.css). */
export const KindTile = ({ icon, kind }: { icon: IconName; kind: string }) => <span aria-hidden className="bbmd-tile bbmd-kind bbmd-popped" data-kind={kind}><Icon name={icon} /></span>;

/** While the file is read: about what will be there. */
export const Loading = ({ kind = "text" }: { kind?: string }) =>
  kind === "sheet" || kind === "database" || kind === "slides" ? (
    <div className="bbmd-loading bbmd-loading-all" data-kind={kind} role="status">
      <span className="sr-only">Loading…</span>
      <div aria-hidden /><div aria-hidden />
    </div>
  ) : (
    <div className="bbmd-loading mx-auto max-w-3xl px-12 pt-16" role="status">
      <span className="sr-only">Loading…</span>
      {[40, 92, 86, 60, 90, 72].map((width, i) => (
        <div key={i} aria-hidden style={{ width: `${width}%`, height: i ? 12 : 24 }} />
      ))}
    </div>
  );

export function SaveState({ session, autosave, readOnly = false, lastSave, open, onChanges }: { session: Session; autosave: boolean; readOnly?: boolean; lastSave: ReturnType<typeof describeChange>; open: boolean; onChanges(): void }) {
  const { status, conflict, history } = session;
  return (
    <>
      {/* Always the same elements, for the same reason as Save below. */}
      <span aria-live="polite" data-no-search className="flex min-w-7">
        <button
          type="button"
          disabled={history.beforeSave === null && history.opened === history.now}
          aria-expanded={open}
          title={status === "saved" && lastSave ? `Saved: ${lastSave.summary}\n${lastSave.example}\n\nClick to see what changed` : "See what changed"}
          onClick={onChanges}
          className={`bbmd-status-button ${status === "failed" ? "bbmd-shake" : ""} ${status === "conflict" || status === "failed" || status === "held" ? "text-destructive" : "text-muted-foreground"}`}
        >
          {/* One picture that changes, so nothing is added to the page. */}
          <svg aria-hidden viewBox="0 0 12 12" className="bbmd-state" data-state={readOnly ? "none" : status}>
            <circle cx="6" cy="6" r="3" />
            <path d="M2.5 6.5 5 9l4.5-5.5" pathLength="1" />
          </svg>
          {readOnly ? "Read-only preview" : status === "saved" && lastSave ? `Saved: ${lastSave.summary}` : status === "conflict" && conflict?.diskText === null ? "File is missing" : STATUS_TEXT[status]}
        </button>
      </span>
      {/* Hidden, not removed, while saved: on a long page, every element added or removed makes bb restyle the whole page. */}
      <button type="button" className="bbmd-tool bbmd-main bbmd-appear" onClick={() => void session.save()} title="Save (⌘S)" hidden={status !== "unsaved" && status !== "failed"}>
        Save
      </button>
      <button type="button" className="bbmd-tool bbmd-appear" onClick={session.discard} title="Throw away your unsaved changes" hidden={autosave || (status !== "unsaved" && status !== "failed" && status !== "held")}>
        Discard
      </button>
    </>
  );
}

/** Which changes are shown: those of the last save, all since the file was opened, or since an earlier version. */
export type Changes = "save" | "opened" | "earlier" | "outside";

export function ChangesPanel(props: { shown: Changes; onShow(changes: Changes | null): void; file: ResolvedFile; path: string; session: Session; toText?: ToText; offersOutside?: boolean; onRestore(text: string): void; children?: ReactNode }) {
  const { shown, path, toText = asItIs } = props;
  const { history, conflict, outside } = props.session;
  const from = shown === "save" ? history.beforeSave : shown === "outside" ? (outside?.before ?? null) : history.opened;
  const to = shown === "outside" && outside ? outside.now : history.now;
  const patch = useMemo(() => (shown !== "earlier" && from !== null && from !== to ? patchOf(toText(from), toText(to), path) : null), [shown, from, to, path, toText]);
  return (
    <Panel label="What changed" icon="history" onClose={() => props.onShow(null)} body={
      shown === "earlier" ? (
        <EarlierVersions key={`${props.file.hostId}:${props.file.absPath}`} file={props.file} now={history.now} blocked={conflict !== null} toText={props.toText} onRestore={props.onRestore} />
      ) : patch ? <Diff patch={patch} path={path} /> : <p className="bbmd-panel-note">{from === null ? "The file was changed outside Markwright since the last save." : "Nothing has changed."}</p>
    }>
      <Segments<Changes>
        label="Changes"
        value={shown}
        items={[
          { value: "save", label: "Last save", disabled: history.beforeSave === null },
          ...(outside && props.offersOutside ? [{ value: "outside" as const, label: "Changed outside" }] : []),
          { value: "opened", label: "Since I opened this file" },
          { value: "earlier", label: "Earlier versions" },
        ]}
        onChoose={(changes) => props.onShow(changes)}
      />
      <span className="flex-1" />
      {props.children}
    </Panel>
  );
}

/** Something else wrote the file, and the editor shows it. All of it can be taken back while nothing was changed since. */
export function OutsideBanner({ session, onSee, onUndo }: { session: Session; onSee(): void; onUndo(before: string): void }) {
  const { outside, history, status, conflict } = session;
  if (!outside || conflict) return null;
  const alone = status === "saved" && history.now === outside.now;
  return (
    <Banner tone="info">
      This file was changed outside Markwright.
      <button type="button" className={action} onClick={onSee}>See what changed</button>
      {alone ? <button type="button" className={action} onClick={() => onUndo(outside.before)}>Undo</button> : null}
      <button type="button" className={action} onClick={session.dismissOutside}>OK</button>
    </Banner>
  );
}

/** `asks`: the editor asks about each place both changed. */
export function ConflictBanner(props: { file: ResolvedFile; path: string; session: Session; asks?: boolean; comparing: boolean; onCompare(comparing: boolean): void; onOpenCopy(copy: ResolvedFile): void; onTook(mine: string): void; toText?: ToText }) {
  const { file, session, asks = false, comparing, onCompare, toText = asItIs } = props;
  const { conflict } = session;
  if (!conflict) return null;
  return (
    <>
      <Banner tone="warning">
        <span className="font-medium">{conflict.diskText === null ? "This file was moved or deleted, so nothing is being saved." : asks ? "You and another program changed the same text." : "This file changed on disk while you were editing."}</span>
        {asks ? "Choose for each place: yours is blue, theirs is green. Nothing is saved until then." : null}
        {conflict.diskText !== null ? (
          <>
            <button type="button" className={action} onClick={() => onCompare(!comparing)}>
              {comparing ? "Hide changes" : "Compare"}
            </button>
            {asks ? null : (
              <button type="button" className={action} onClick={() => {
                const mine = session.writer.current?.getText() ?? conflict.mine;
                onCompare(false);
                session.takeTheirs();
                props.onTook(mine);
              }}>
                Use theirs
              </button>
            )}
          </>
        ) : null}
        {conflict.diskText === null ? <SaveCopy file={file} save={session.saveCopy} onOpen={props.onOpenCopy} /> : null}
        {asks ? null : (
          <button type="button" className={action} onClick={() => { onCompare(false); session.keepMine(); }}>
            {conflict.diskText === null ? "Put it back here" : "Keep mine"}
          </button>
        )}
      </Banner>
      {comparing && conflict.diskText !== null ? (
        <div className="max-h-[40vh] overflow-auto border-b border-border">
          <p className="px-4 pt-2 text-xs text-muted-foreground">Lines marked + are your unsaved version; − is what's on disk now.</p>
          <Diff patch={patchOf(toText(conflict.diskText), toText(conflict.mine), props.path)} path={props.path} />
        </div>
      ) : null}
    </>
  );
}

export function DraftBanner({ session, onRestore }: { session: Session; onRestore(): void }) {
  const { draft, conflict } = session;
  if (!draft || conflict) return null;
  return (
    <Banner tone="info">
      {draft.discarded ? "Your unsaved changes were thrown away." : "Unsaved changes from an earlier session were kept."}
      <button type="button" className={action} onClick={onRestore}>
        {draft.discarded ? "Bring them back" : "Restore"}
      </button>
      <button type="button" className={action} onClick={session.discardDraft}>
        {draft.discarded ? "OK" : "Discard"}
      </button>
    </Banner>
  );
}

export const keptIn = (session: Session) => (session.draftKept ? "Your text is kept in this tab and in a local draft." : "Your text is kept in this tab only, so don't close it yet.");

export function SaveProblem({ session, autosave }: { session: Session; autosave: boolean }) {
  if (session.status === "failed") return <Banner tone="error">Couldn't save. {keptIn(session)} <button type="button" className={action} onClick={() => void session.save()}>Retry</button></Banner>;
  return !autosave && session.status === "unsaved" && !session.draftKept ? <Banner tone="warning">{keptIn(session)} Save to keep it.</Banner> : null;
}

/** Asks where to save a copy of a file that is gone, and says where it went. */
export function SaveCopy(props: { file: ResolvedFile; save(to: ResolvedFile, anyway: boolean): Promise<"saved" | "exists" | "inexact">; onOpen(copy: ResolvedFile): void }) {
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
        <button type="button" className={action} onClick={() => setPath(shownPath(props.file).replace(/\.([^./]+)$/, "-copy.$1"))}>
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
export function ChatBox({ box }: { box: MutableRefObject<ReturnType<typeof useComposer> | null> }) {
  const composer = useComposer();
  useEffect(() => {
    box.current = composer;
  }, [box, composer]);
  return null;
}

/** Whether this panel tab is showing. Hosts without the hook count as always showing. */
export function useTabVisible(): boolean {
  try {
    return experimental_useTabVisible();
  } catch {
    return true;
  }
}
