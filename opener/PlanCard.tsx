// A document in an agent's reply: `::markwright{path="docs/plan.md"}` shows it as a small card to
// read, tick and edit. It is the same editor and the same saves as in a tab, only smaller.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useBbNavigate, useSdk, type PluginFileOpenerProps, type PluginMessageDirectiveProps } from "@get-bb/plugin-sdk/app";
import { MarkdownOpener } from "./MarkdownOpener";
import { joinInside, MARKDOWN_FILE, ResolveError } from "./resolve-file";

type Sdk = ReturnType<typeof useSdk>;
type Source = PluginFileOpenerProps["source"];

/** Anyone's text can end up in a reply, so a path outside of these folders isn't read until the user opens it. */
interface Found {
  source: Source;
  path: string;
  outside: boolean;
}

export async function findFile(sdk: Sdk, path: string | undefined, message: PluginMessageDirectiveProps["message"]): Promise<Found> {
  if (!path) throw new ResolveError("The agent didn't say which file.");
  if (!MARKDOWN_FILE.test(path)) throw new ResolveError("Only .md, .markdown, .mdc and .mdx files can be shown here.");
  const { threadId, projectId } = message;
  const { environmentId } = await sdk.threads.get({ threadId });
  const environment = environmentId ? await sdk.environments.get({ environmentId }) : null;
  const inside = (root: string | null | undefined, full: string) => {
    const folder = root?.replace(/\/+$/, "");
    return folder && full.startsWith(`${folder}/`) ? full.slice(folder.length + 1) : null;
  };
  const workspace = (relative: string): Found => ({ source: { kind: "workspace", environmentId: environmentId!, threadId, projectId }, path: relative, outside: false });
  if (!path.startsWith("/")) {
    if (!environment?.path) throw new ResolveError("This thread has no workspace to read the file from.");
    return workspace(joinInside("", path).slice(1));
  }
  const full = joinInside("", path);
  const relative = inside(environment?.path, full);
  if (relative) return workspace(relative);
  const stored = inside((await sdk.threads.storageLocation({ threadId }).catch(() => null))?.storageRootPath, full);
  if (stored) return { source: { kind: "thread-storage", environmentId: null, threadId, projectId }, path: stored, outside: false };
  return { source: { kind: "host", environmentId: null, threadId, projectId, ...(environment && { experimental_hostId: environment.hostId }) }, path: full, outside: true };
}

/** The last height of each card. bb takes a message away when it scrolls out of sight, and the chat must not jump when it is back. */
const heights = new Map<string, number>();

export function PlanCard({ attributes, message }: PluginMessageDirectiveProps) {
  const sdk = useSdk();
  const navigate = useBbNavigate();
  const { path } = attributes;
  const { threadId, projectId } = message;
  const [found, setFound] = useState<Found | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Nothing is read before the card is near the screen, and nothing is checked while it isn't.
  const box = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const show = (now: boolean) => {
      setVisible(now);
      if (now) setSeen(true);
    };
    if (typeof IntersectionObserver === "undefined") return show(true);
    const observer = new IntersectionObserver((entries) => show(entries.at(-1)!.isIntersecting), { rootMargin: "200px", scrollMargin: "200px" } as IntersectionObserverInit); // the chat scrolls in a box of its own
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!seen) return;
    let cancelled = false;
    setFound(null);
    setProblem(null);
    findFile(sdk, path, { id: "", turnId: null, threadId, projectId }).then(
      (file) => !cancelled && setFound(file),
      (cause: unknown) => !cancelled && setProblem(cause instanceof Error ? cause.message : String(cause)),
    );
    return () => {
      cancelled = true;
    };
  }, [sdk, seen, attempt, path, threadId, projectId]);

  const key = `${threadId}:${path}`;
  useLayoutEffect(() => {
    const card = box.current!;
    return () => void heights.set(key, card.offsetHeight);
  }, [key]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  const line = (text: string, label: string, onClick: () => void) => (
    <div role="status" className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
      <span className="min-w-0 break-words">
        <span className="font-medium text-foreground">{path ?? "Document"}</span>: {text}
      </span>
      <button type="button" className="rounded border border-border px-2 py-0.5 hover:bg-state-hover" onClick={onClick}>
        {label}
      </button>
    </div>
  );
  const loading = (
    <div role="status" className="px-3 py-2 text-xs text-muted-foreground" style={{ minHeight: heights.get(key) || 120 }}>
      Loading {path}…
    </div>
  );

  return (
    <div ref={box} className="bbmd-card my-2 overflow-hidden rounded-lg border border-border bg-background">
      {problem !== null
        ? line(problem, "Try again", retry)
        : !found
          ? loading
          : found.outside
            ? line("this file is outside of the workspace.", "Open in tab", () => {
                const { experimental_hostId: hostId } = found.source;
                if (!hostId || !navigate.experimental_openFilePreview({ target: { kind: "host", hostId, path: found.path }, location: null, opener: "rich-markdown" })) setProblem("bb couldn't open it here.");
              })
            : <MarkdownOpener key={attempt} path={found.path} source={found.source} Original={Nothing} experimental_lineRange={null} card={{ visible, loading, problem: (text) => line(text, "Try again", retry) }} />}
    </div>
  );
}

const Nothing = () => null;
