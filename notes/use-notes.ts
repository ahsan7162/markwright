// The notes on the open file, kept up to date. Without the store, all else works.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { ResolvedFile } from "../opener/resolve-file";
import type { NewNote, Note, NoteContract, NOTES_CHANGED, NoteState } from "./store";

// The store's own code stays out of the page; its type keeps this the same word.
const CHANGED: typeof NOTES_CHANGED = "notes-changed";
const NONE: readonly Note[] = [];

export function useNotes(file: ResolvedFile | null) {
  const rpc = useRpc<NoteContract>();
  const call = useRef(rpc);
  call.current = rpc;
  const [found, setFound] = useState<{ file: ResolvedFile; notes: readonly Note[] } | null>(null);

  // Only the answer to the latest request counts.
  const asked = useRef(0);
  const load = useCallback(async () => {
    const mine = ++asked.current;
    if (!file) return;
    const notes = await call.current.call("note_list", { host: file.hostId, path: file.absPath }).catch(() => null);
    if (notes && mine === asked.current) setFound({ file, notes });
  }, [file]);
  useEffect(() => {
    void load();
    return () => void (asked.current += 1);
  }, [load]);
  useRealtime(CHANGED, (payload) => {
    const changed = payload as { host?: string; path?: string } | null;
    if (file && changed?.host === file.hostId && changed.path === file.absPath) void load();
  });

  return {
    /** The notes as the store has them now. */
    read: () => call.current.call("note_list", { host: file!.hostId, path: file!.absPath }),
    notes: found?.file === file ? found!.notes : NONE,
    /** These fail when the store does: the user has to know. */
    add: async (note: NewNote) => {
      await call.current.call("note_add", { host: file!.hostId, path: file!.absPath, ...note });
      await load();
    },
    mark: async (ids: number[], state: NoteState) => {
      await call.current.call("note_mark", { ids, state });
      await load();
    },
    remove: async (id: number) => {
      await call.current.call("note_remove", { id });
      await load();
    },
  };
}
