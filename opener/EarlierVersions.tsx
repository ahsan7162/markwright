// The list of earlier versions of the open file: pick one to see what changed since, and go back to it.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { experimental_Diff as Diff, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import { Icon, type IconName } from "../editor/icons";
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
const KIND_ICON: Record<VersionKind, IconName> = { you: "you", outside: "outside", unsaved: "callout-warning", restored: "history" };
const whole = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const time = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const date = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });
function dayOf(at: number) {
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5);
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : date.format(at);
}
const asItIs = (text: string) => text;
const problem = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

export function EarlierVersions(props: { file: ResolvedFile; now: string; blocked: boolean; onRestore(text: string): void; /** The file in lines people can read, where it isn't text itself. */ toText?(content: string): string }) {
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
  const { toText = asItIs } = props;
  const patch = useMemo(() => (text === null || text === props.now ? null : patchOf(toText(text), toText(props.now), name)), [text, props.now, name, toText]);

  if (error) return <p role="alert" className="bbmd-panel-note text-destructive">Couldn't read the earlier versions: {error}</p>;
  if (!versions) return <p role="status" className="bbmd-panel-note">Loading…</p>;
  if (versions.length === 0) return <p className="bbmd-panel-note">No earlier versions yet. Markwright keeps them from the first change it saves or sees.</p>;
  return (
    <div className="bbmd-history">
      <ul aria-label="Earlier versions">
        {versions.map(({ id, at: when, kind }, index) => {
          const day = dayOf(when);
          return (
            <Fragment key={id}>
              {index && dayOf(versions[index - 1]!.at) === day ? null : <li className="bbmd-day">{day}</li>}
              <li data-kind={kind}>
                <button type="button" aria-pressed={id === chosen} title={whole.format(when)} onClick={() => setChosen(id)}>
                  <span className="bbmd-dot">
                    <Icon name={KIND_ICON[kind]} />
                  </span>
                  <time>{time.format(when)}</time>
                  <span>{KIND_TEXT[kind]}</span>
                </button>
              </li>
            </Fragment>
          );
        })}
      </ul>
      <div>
        {text === null ? (
          <p className="bbmd-panel-note">Choose a version to see what changed since.</p>
        ) : (
          <>
            <div className="bbmd-panel-note flex flex-wrap items-center gap-2">
              <span className="flex-1">{patch ? "Lines marked − are that version; + is the file now." : "The file is the same as this version now."}</span>
              {patch ? (
                <button type="button" disabled={props.blocked} title={props.blocked ? "First choose what to do about the change on disk" : "The text you have now stays in the history"} onClick={() => props.onRestore(text)} className="bbmd-tool bbmd-main">
                  <Icon name="undo" />
                  Go back to this version
                </button>
              ) : null}
            </div>
            {patch ? <Diff patch={patch} path={name} /> : null}
          </>
        )}
      </div>
    </div>
  );
}
