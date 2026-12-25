// Who changed each line of the open file last, asked again when the file has a new text.
import { useEffect, useRef, useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import type { FileAuthors } from "../editor/authors";
import type { HistoryContract } from "../history/store";
import type { History } from "./document-session";
import type { ResolvedFile } from "./resolve-file";

/** After the user's own save, as the editor knows what they changed. */
const REST_MS = 2000;

/**
 * Null: not wanted. Undefined: not known yet. `kept`: resolves once the history has all that was sent to it.
 */
export function useAuthors(file: ResolvedFile | null, { now, beforeSave }: History, wanted: boolean, kept: () => Promise<unknown>, failed: (cause: unknown) => void): FileAuthors | null | undefined {
  const rpc = useRpc<HistoryContract>();
  const latest = useRef({ rpc, kept, failed });
  latest.current = { rpc, kept, failed };
  const [found, setFound] = useState<{ file: ResolvedFile; authors: FileAuthors } | null>(null);
  const saved = beforeSave !== null;
  const known = wanted && found?.file === file ? found!.authors : null;
  const asks = wanted && file !== null && known?.text !== now;
  const waits = saved && known !== null;
  useEffect(() => {
    if (!asks) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        await latest.current.kept();
        if (cancelled) return;
        const authors = await latest.current.rpc.call("history_authors", { host: file!.hostId, path: file!.absPath, text: now });
        if (!cancelled) setFound({ file: file!, authors: { ...authors, text: now } });
      } catch (cause) {
        if (!cancelled) latest.current.failed(cause);
      }
    }, waits ? REST_MS : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [asks, waits, file, now]);
  if (!wanted) return null;
  // What came from outside meanwhile must not show as the user's.
  return known && (saved || known.text === now) ? known : undefined;
}
