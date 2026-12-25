// The checks of a file for agents: whether what it imports is there, and the panel that shows it all.
import { useEffect, useMemo, useState } from "react";
import type { useSdk } from "@get-bb/plugin-sdk/app";
import { mayBeCode, type Imports } from "../editor/imports";
import { agentFileAt, factsOf, importedFile, importsOf, type AgentFacts } from "./agent-file";
import { isMissing } from "./document-session";
import type { ResolvedFile } from "./resolve-file";

type Sdk = ReturnType<typeof useSdk>;

/** Each one is a read. */
const MAX_IMPORTS = 50;
const NONE: Imports = new Map();

/** Null: this is no file for agents. `text`: the file as it is on disk. */
export function useAgentFile(sdk: Sdk, file: ResolvedFile | null, text: string, visible: boolean): { facts: AgentFacts; imports: Imports; warnings: number; look(): void } | null {
  const kind = file && agentFileAt(file.absPath);
  const facts = useMemo(() => {
    if (!kind) return null;
    // A workspace can have any name, and its top folder is often a copy for one thread.
    const top = file.target.kind !== "host" && file.dir === file.rootPath.replace(/\/+$/, "");
    return factsOf(kind, text, top ? null : file.dir.slice(file.dir.lastIndexOf("/") + 1));
  }, [kind, file, text]);

  const [found, setFound] = useState<{ file: ResolvedFile; imports: Imports } | null>(null);
  const [looks, setLooks] = useState(0);
  const has = kind === "claude" || kind === "agents"; // elsewhere, nobody says what `@` is relative to
  useEffect(() => {
    if (!file || !has || !visible) return;
    let cancelled = false;
    const check = async (path: string): Promise<[string, boolean] | null> => {
      const other = importedFile(file, path);
      if (!other) return null;
      try {
        await sdk.files.read({ hostId: file.hostId, path: other.absPath });
        return [path, true];
      } catch (cause) {
        // Only when it is certain. It may be there, but closed to bb.
        return isMissing(cause) && !mayBeCode(path) ? [path, false] : null;
      }
    };
    void Promise.all(importsOf(text).slice(0, MAX_IMPORTS).map(check)).then((all) => {
      if (cancelled) return;
      const imports = new Map(all.filter((one) => one !== null));
      setFound((before) => (before?.file === file && JSON.stringify([...before.imports]) === JSON.stringify([...imports]) ? before : { file, imports }));
    });
    return () => {
      cancelled = true;
    };
  }, [sdk, file, has, text, visible, looks]);

  if (!facts) return null;
  const imports = found?.file === file ? found!.imports : NONE;
  const missing = [...imports.values()].filter((there) => !there).length;
  return {
    facts,
    imports,
    warnings: facts.warnings.length + missing,
    /** An agent may have written a missing one meanwhile. */
    look: () => missing && setLooks((count) => count + 1),
  };
}

export function AgentPanel(props: { facts: AgentFacts; imports: Imports; onOpen(path: string): void; onClose(): void }) {
  const { facts, imports } = props;
  const row = "flex items-baseline gap-2";
  return (
    <div role="region" aria-label="Agent file" className="max-h-[40vh] shrink-0 overflow-auto border-b border-border px-4 py-2 text-xs">
      <div className="flex items-center gap-2">
        <span className="flex-1 text-sm font-medium">{facts.title}</span>
        <button type="button" className="rounded border border-border px-2 py-0.5 text-xs hover:bg-state-hover" onClick={props.onClose}>
          Close
        </button>
      </div>
      <ul className="m-0 mt-1 flex list-none flex-col gap-1 p-0">
        {facts.warnings.map((warning) => (
          <li key={warning} className={row}>
            <span aria-label="Warning">⚠</span> <span>{warning}</span>
          </li>
        ))}
        {facts.fields.map(({ name, value }) => (
          <li key={name} className={row}>
            <code className="w-24 shrink-0 text-muted-foreground">{name}</code> <span className={value === null ? "text-muted-foreground" : "min-w-0 break-words"}>{value ?? "not set"}</span>
          </li>
        ))}
        {facts.notes.map((note) => (
          <li key={note} className="text-muted-foreground">
            {note}
          </li>
        ))}
        {[...imports].map(([path, there]) => (
          <li key={path} className={row}>
            {there ? (
              <button type="button" className="min-w-0 break-all text-left font-mono underline" title="Open this file" onClick={() => props.onOpen(path)}>
                @{path}
              </button>
            ) : (
              <>
                <span aria-label="Warning">⚠</span> <code className="min-w-0 break-all">@{path}</code> <span>There is no such file.</span>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
