// The suggestion that waits for the open file, kept up to date. Without the store, all else works.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { ResolvedFile } from "../opener/resolve-file";
import type { Suggestion, SUGGESTION_CHANGED, SuggestionContract } from "./store";

// The store's own code stays out of the page; its type keeps this the same word.
const CHANGED: typeof SUGGESTION_CHANGED = "suggestion-changed";

export function useSuggestion(file: ResolvedFile | null) {
  const rpc = useRpc<SuggestionContract>();
  const call = useRef(rpc);
  call.current = rpc;
  const [found, setFound] = useState<{ file: ResolvedFile; suggestion: Suggestion | null } | null>(null);

  // Only the answer to the latest request counts.
  const asked = useRef(0);
  const load = useCallback(() => {
    const mine = ++asked.current;
    if (!file) return;
    call.current.call("suggestion_get", { host: file.hostId, path: file.absPath }).then(
      (suggestion) => mine === asked.current && setFound({ file, suggestion }),
      () => {},
    );
  }, [file]);
  useEffect(() => {
    load();
    return () => void (asked.current += 1);
  }, [load]);
  useRealtime(CHANGED, (payload) => {
    const changed = payload as { host?: string; path?: string } | null;
    if (file && changed?.host === file.hostId && changed.path === file.absPath) load();
  });

  const settle = useCallback((id: number, settled: number[]) => {
    // Here at once: the editor starts anew when the user looks at the source and comes back.
    setFound((now) => (now?.suggestion?.id === id ? { ...now, suggestion: { ...now.suggestion, settled: [...now.suggestion.settled, ...settled] } } : now));
    call.current.call("suggestion_settle", { id, settled }).catch(() => {});
  }, []);
  const remove = useCallback((id: number) => {
    setFound(null);
    call.current.call("suggestion_remove", { id }).catch(() => {});
  }, []);
  return { suggestion: found?.file === file ? found!.suggestion : null, settle, remove };
}
