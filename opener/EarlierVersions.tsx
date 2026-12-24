// The list of earlier versions of the open file: pick one to see what changed since, and go back to it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { experimental_Diff as Diff, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { HISTORY_CHANGED, HistoryContract, Version, VersionKind } from "../history/store";
import { patchOf } from "./changes";
import { shownPath, type ResolvedFile } from "./resolve-file";

// The store's own code stays out of the page; its type keeps this the same word.
const CHANGED: typeof HISTORY_CHANGED = "history-changed";

const KIND_TEXT: Record<VersionKind, string> = {
  you: "Saved here",
  outside: "Written outside Markwright",
  unsaved: "Unsaved text that was replaced",
  restored: "Went back to an earlier version",
};
const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const problem = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

export function EarlierVersions(props: { file: ResolvedFile; now: string; blocked: boolean; onRestore(text: string): void }) {
  const { hostId: host, absPath: path } = props.file;
  const name = shownPath(props.file);
  const rpc = useRpc<HistoryContract>();
  const call = useRef(rpc);
  call.current = rpc;
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [shown, setShown] = useState<{ id: number; text: string } | null>(null);

  // Only the answer to the latest request counts.
  const asked = useRef(0);
  const load = useCallback(() => {
    const mine = ++asked.current;
    call.current.call("history_list", { host, path }).then(
      (list) => {
        if (mine !== asked.current) return;
        setVersions(list);
        setError(null);
      },
      (cause: unknown) => mine === asked.current && setError(problem(cause)),
    );
  }, [host, path]);
  useEffect(() => {
    load();
    return () => void (asked.current += 1);
  }, [load]);
  useRealtime(CHANGED, (payload) => {
    const changed = payload as { host?: string; path?: string } | null;
    if (changed?.host === host && changed.path === path) load();
  });

  // The user's latest version changes while they keep saving, so its time is part of which one it is.
  const at = versions?.find((version) => version.id === chosen)?.at;
  useEffect(() => {
    if (chosen === null || at === undefined) return;
    let cancelled = false;
    call.current.call("history_get", { id: chosen }).then(
      ({ text }) => !cancelled && (text === null ? load() : setShown({ id: chosen, text })),
      (cause: unknown) => !cancelled && setError(problem(cause)),
    );
    return () => {
      cancelled = true;
    };
  }, [chosen, at, load]);

  const text = at !== undefined && shown?.id === chosen ? shown.text : null;
  const patch = useMemo(() => (text === null || text === props.now ? null : patchOf(text, props.now, name)), [text, props.now, name]);

  if (error) return <p role="alert" className="px-4 pb-2 text-xs text-destructive">Couldn't read the earlier versions: {error}</p>;
  if (!versions) return <p role="status" className="px-4 pb-2 text-xs text-muted-foreground">Loading…</p>;
  if (versions.length === 0) return <p className="px-4 pb-2 text-xs text-muted-foreground">No earlier versions yet. Markwright keeps them from the first change it saves or sees.</p>;
  return (
    <>
      <ul aria-label="Earlier versions" className="m-0 max-h-36 list-none overflow-auto border-y border-border px-0 py-1 text-xs">
        {versions.map((version) => (
          <li key={version.id}>
            <button type="button" aria-pressed={version.id === chosen} onClick={() => setChosen(version.id)} className="flex w-full gap-3 px-4 py-1 text-left hover:bg-state-hover aria-pressed:bg-state-active">
              <span className="shrink-0">{time.format(version.at)}</span>
              <span className="truncate text-muted-foreground">{KIND_TEXT[version.kind]}</span>
            </button>
          </li>
        ))}
      </ul>
      {text === null ? (
        <p className="px-4 py-2 text-xs text-muted-foreground">Choose a version to see what changed since.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-xs">
            <span className="text-muted-foreground">{patch ? "Lines marked − are that version; + is the file now." : "The file is the same as this version now."}</span>
            {patch ? (
              <button
                type="button"
                disabled={props.blocked}
                title={props.blocked ? "First choose what to do about the change on disk" : "The text you have now stays in the history"}
                onClick={() => props.onRestore(text)}
                className="rounded border border-border px-2 py-0.5 hover:bg-state-hover disabled:opacity-50"
              >
                Go back to this version
              </button>
            ) : null}
          </div>
          {patch ? <Diff patch={patch} path={name} /> : null}
        </>
      )}
    </>
  );
}
