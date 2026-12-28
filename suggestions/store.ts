// Changes an agent suggests instead of writing them: `bb markwright propose`. They wait in the
// plugin's own database until the user accepts or rejects each one in the editor. The file
// itself changes only when the user accepts, through the editor's normal save.
import { cliCommand, defineCli, defineRpcContract, PluginCliError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type { registerCheck } from "../agents/check";
import { absolute, HOST_OPTION, hostOf, markdownPath, readText } from "../agents/files";
import { splitFile } from "../fidelity/text";
import { MAX_AGE_MS, type registerHistory } from "../history/store";
import type { registerNotes } from "../notes/store";

/** Sent to every open editor when the suggestions for a file change. */
export const SUGGESTION_CHANGED = "suggestion-changed";
/** Characters. The rich editor opens nothing larger. */
const MAX_LENGTH = 4 * 1024 * 1024;

const suggestionSchema = z.object({
  id: z.number(),
  /** The file the agent started from, and what it made of it. */
  base: z.string(),
  text: z.string(),
  /** The changes from `base` to `text`, by their number, that the user accepted or rejected already. */
  settled: z.array(z.number()),
});
export type Suggestion = z.infer<typeof suggestionSchema>;

export const suggestionContract = defineRpcContract({
  suggestion_get: { input: z.object({ host: z.string().min(1), path: z.string().min(1) }), output: suggestionSchema.nullable() },
  suggestion_settle: { input: z.object({ id: z.number(), settled: z.array(z.number()) }), output: z.null() },
  suggestion_remove: { input: z.object({ id: z.number() }), output: z.null() },
});
export type SuggestionContract = typeof suggestionContract;

type Row = Omit<Suggestion, "settled"> & { host: string; path: string; settled: string };

export function registerSuggestions(bb: BbPluginApi, database: ReturnType<typeof registerHistory>, others: { check: ReturnType<typeof registerCheck>; done: ReturnType<typeof registerNotes> }) {
  const changed = ({ host, path }: Pick<Row, "host" | "path">) => bb.realtime.publish(SUGGESTION_CHANGED, { host, path });
  const byId = (id: number) => database().prepare("SELECT * FROM suggestions WHERE id = ?").get(id) as Row | undefined;

  bb.rpc.register(suggestionContract, {
    suggestion_get: ({ host, path }) => {
      const db = database();
      db.prepare("DELETE FROM suggestions WHERE at < ?").run(Date.now() - MAX_AGE_MS);
      const row = db.prepare("SELECT * FROM suggestions WHERE host = ? AND path = ?").get(host, path) as Row | undefined;
      return row ? { id: row.id, base: row.base, text: row.text, settled: JSON.parse(row.settled) as number[] } : null;
    },
    // By id, so a panel that still shows older suggestions can't touch newer ones.
    suggestion_settle: ({ id, settled }) => {
      const row = byId(id);
      if (!row) return null;
      const all = [...new Set([...(JSON.parse(row.settled) as number[]), ...settled])];
      database().prepare("UPDATE suggestions SET settled = ? WHERE id = ?").run(JSON.stringify(all), id);
      changed(row);
      return null;
    },
    suggestion_remove: ({ id }) => {
      const row = byId(id);
      if (!row) return null;
      database().prepare("DELETE FROM suggestions WHERE id = ?").run(id);
      changed(row);
      return null;
    },
  });

  bb.cli.register(
    defineCli({
      name: "markwright",
      summary: "Check that a Markdown file opens for visual editing in the Markwright editor, suggest changes to it for the user to accept or reject, and mark their notes on it as done",
      commands: {
        ...others,
        propose: cliCommand({
          summary: "Suggest a new version of a Markdown file without changing the file",
          description:
            "The user sees each changed block in the document and accepts or rejects it. The file changes only when they accept.\n" +
            "Make two copies of the file, edit one, and pass both. New suggestions replace those that still wait for the same file.",
          positionals: [{ name: "file", description: "The .md, .markdown or .mdc file the suggestions are for", required: true }],
          options: {
            from: { type: "string", required: true, placeholder: "path", description: "A copy of the file with your changes" },
            base: { type: "string", placeholder: "path", description: "An unchanged copy, from before your changes, so what the user typed meanwhile isn't taken for one of them. Without it: the file as it is now" },
            host: HOST_OPTION,
          },
          run: async ({ positionals, options }, { cwd, threadId }) => {
            const path = markdownPath(positionals.file, cwd);
            const host = options.host ?? (await hostOf(bb, threadId));
            const read = async (file: string) => {
              const text = await readText(bb, host, file);
              if (text === null) throw new PluginCliError(`${file} isn't UTF-8 text.`);
              if (text.length > MAX_LENGTH) throw new PluginCliError(`${file} is larger than 4 MB, so it doesn't open for rich editing.`, { hint: "Edit the file directly." });
              return text;
            };
            const current = await read(path);
            const text = await read(absolute(options.from, cwd));
            const base = options.base === undefined ? current : await read(absolute(options.base, cwd));
            const [before, after] = [splitFile(base), splitFile(text)];
            if (before.frontMatter !== after.frontMatter) throw new PluginCliError("The front matter is different, and the editor can't show that as a suggestion.", { hint: "Leave it as it is in your copy, or edit the file directly." });
            if (before.body === after.body) throw new PluginCliError("Your copy is the same as the file, so there is nothing to suggest.");

            const db = database();
            const waiting = db.prepare("DELETE FROM suggestions WHERE host = ? AND path = ?").run(host, path).changes > 0;
            db.prepare("INSERT INTO suggestions (host, path, at, base, text) VALUES (?, ?, ?, ?, ?)").run(host, path, Date.now(), base, text);
            changed({ host, path });
            return {
              exitCode: 0,
              stdout: `Suggested changes to ${path}${waiting ? ", in place of those that were waiting" : ""}. The user accepts or rejects each one in Markwright. The file is unchanged until then, so read it again before you use or edit it.\n`,
            };
          },
        }),
      },
    }),
  );
}
