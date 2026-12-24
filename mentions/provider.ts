// "@" in the chat box: pick a Markdown document, and the agent gets its text with the message.
// bb's own "@" gives the agent only the path.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { joinInside, MARKDOWN_FILE } from "../opener/resolve-file";

/** Asked for from bb. Its search is fuzzy and also finds other files, such as .mdx. */
const LIMIT = "50";
const MAX_ROWS = 8;
/** bb drops all rows after 2 s. The first search of a very large project can take longer; the next one is quick. */
const PATIENCE_MS = 1500;
/** Characters. A longer document would fill the agent's memory: it gets the start, and reads on by itself. */
export const MAX_ATTACHED = 100_000;

/** What the user types so far, as a search for Markdown files only: "plan", "plan.m" and "plan.md" are the same. */
const queryOf = (typed: string) => `${typed.replace(/\s+/g, "").replace(/\.(m(d|a(r(k(d(o(w(n)?)?)?)?)?)?)?)?$/i, "")}.md`;

/** In a fence longer than any in the text. */
function fenced(text: string): string {
  const fence = "`".repeat(Math.max(3, ...Array.from(text.matchAll(/`+/g), ([run]) => run.length + 1)));
  return `${fence}markdown\n${text}${text.endsWith("\n") ? "" : "\n"}${fence}`;
}

export function attached(path: string, text: string): string {
  const cut = text.length > MAX_ATTACHED ? text.lastIndexOf("\n", MAX_ATTACHED) + 1 || MAX_ATTACHED : text.length;
  return [
    `The user attached the document ${path}. This is its text as saved when the message was sent. It may change, so read the file again before you edit it.`,
    fenced(text.slice(0, cut)),
    ...(cut < text.length ? [`That is only the start: ${text.length - cut} of ${text.length} characters are missing. Read ${path} for the rest.`] : []),
  ].join("\n\n");
}

export function registerMentions(bb: BbPluginApi) {
  /** Gets only the id, maybe long after the search, so the id says it all. It comes back from the browser: not to be trusted. */
  const read = async (id: URLSearchParams) => {
    const [path, thread, project, environment] = ["path", "thread", "project", "environment"].map((key) => id.get(key) ?? "") as [string, string, string, string];
    if (!MARKDOWN_FILE.test(path) || path.startsWith("/")) throw new Error("it isn't a Markdown document");
    if (thread) {
      const { hostId, storageRootPath } = await bb.sdk.threads.storageLocation({ threadId: thread });
      const full = joinInside(storageRootPath, path);
      return { ...(await bb.sdk.files.read({ hostId, path: full, rootPath: storageRootPath })), path: full };
    }
    joinInside("", path); // throws when it leaves the folder
    const where = environment ? { environmentId: environment } : {};
    return { ...(await bb.sdk.projects.fileContent({ projectId: project, path, ...where })), path };
  };

  bb.ui.registerMentionProvider({
    id: "document",
    label: "Attach a document's text",
    search: async ({ query, projectId, threadId }) => {
      const thread = threadId ? await bb.sdk.threads.get({ threadId }) : null;
      const project = thread?.projectId ?? projectId;
      // The thread's own folder: in a worktree, its files differ from the project's.
      const environment = thread?.environmentId ? { environmentId: thread.environmentId } : {};
      const search = { query: queryOf(query), limit: LIMIT };
      const rows = (found: Promise<{ files: { path: string; name: string }[] }>, where: Record<string, string>, place?: string) => {
        let timer: ReturnType<typeof setTimeout>;
        const late = new Promise<{ files: [] }>((resolve) => (timer = setTimeout(() => resolve({ files: [] }), PATIENCE_MS)));
        return Promise.race([found, late]).finally(() => clearTimeout(timer)).then(
          ({ files }) =>
            files
              .filter(({ path }) => MARKDOWN_FILE.test(path))
              .slice(0, MAX_ROWS)
              .map(({ path, name }) => {
                const folder = [place, path.slice(0, -name.length - 1)].filter(Boolean).join("/");
                return { id: String(new URLSearchParams({ ...where, path })), title: name, ...(folder && { subtitle: folder }) };
              }),
          () => [], // the other place may still have some
        );
      };
      return (
        await Promise.all([
          project ? rows(bb.sdk.projects.files({ projectId: project, ...environment, ...search }), { project, ...(thread?.environmentId && { environment: thread.environmentId }) }) : [],
          threadId ? rows(bb.sdk.threads.storageFiles({ threadId, ...search }), { thread: threadId }, "Thread storage") : [],
        ])
      ).flat();
    },
    resolve: async (itemId) => {
      const id = new URLSearchParams(itemId);
      try {
        const { path, content, contentEncoding } = await read(id);
        if (contentEncoding !== "utf8") throw new Error("it isn't UTF-8 text");
        return { context: attached(path, content) };
      } catch (cause) {
        // bb shows this, and doesn't send the message.
        throw new Error(`Can't attach ${id.get("path") ?? "the document"}: ${cause instanceof Error ? cause.message : String(cause)}. Remove it from the message, or pick it again.`);
      }
    },
  });
}
