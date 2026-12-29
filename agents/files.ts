// The files an agent names on the command line. They are on its machine, not on the one that runs bb.
import { PluginCliError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { MARKDOWN_FILE } from "../opener/resolve-file";

export const HOST_OPTION = { type: "string", placeholder: "id", description: "The machine the files are on. Without it: this thread's" } as const;

/** The full path of a file named in `cwd`. */
export function absolute(path: string, cwd: string | undefined): string {
  if (!path.startsWith("/") && !cwd) throw new PluginCliError(`Pass the full path of ${path}.`);
  const parts: string[] = [];
  for (const part of (path.startsWith("/") ? path : `${cwd}/${path}`).split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return `/${parts.join("/")}`;
}

export function markdownPath(path: string, cwd: string | undefined): string {
  const full = absolute(path, cwd);
  if (!MARKDOWN_FILE.test(full)) throw new PluginCliError("This command is for Markdown only: .md, .markdown, .mdc and .mdx files. Markwright opens other files too, but they need no check.");
  return full;
}

/** The machine the command was run on: its thread's, or the only one there is. */
export async function hostOf(bb: BbPluginApi, threadId: string | undefined): Promise<string> {
  if (threadId) {
    const { environmentId } = await bb.sdk.threads.get({ threadId });
    if (environmentId) return (await bb.sdk.environments.get({ environmentId })).hostId;
  }
  const hosts = await bb.sdk.hosts.list();
  if (hosts.length !== 1) throw new PluginCliError("Which machine is the file on?", { hint: "Pass --host <id>. `bb machine list` shows the ids." });
  return hosts[0]!.id;
}

/** The file's text, or null when it isn't UTF-8. */
export async function readText(bb: BbPluginApi, hostId: string, path: string): Promise<string | null> {
  const result = await bb.sdk.files.read({ hostId, path }).catch((cause: unknown) => {
    throw new PluginCliError(`Can't read ${path}: ${cause instanceof Error ? cause.message : String(cause)}`);
  });
  return result.contentEncoding === "utf8" ? result.content : null;
}
