// Notes the user leaves on parts of a document, for an agent. They are kept in the plugin's own
// database and never get into the file. The agent marks them done: `bb markwright done 12`.
import { cliCommand, defineRpcContract, PluginCliError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { MAX_AGE_MS, type registerHistory } from "../history/store";

/** Sent to every open editor when the notes on a file change. */
export const NOTES_CHANGED = "notes-changed";

/** `new`: not given to an agent yet. `chat`: put in the chat box, and sent if the user did. */
const state = z.enum(["new", "chat", "done"]);
export type NoteState = z.infer<typeof state>;

/**
 * The text a note is on, as on screen, and what is around it, to find it again. `once`: it was nowhere else in the document.
 * `place`: where it is in a file that isn't Markdown, such as `Sheet1!B2`. Its `words` are what was there then.
 */
const spot = { words: z.string(), before: z.string(), after: z.string(), once: z.boolean(), place: z.string().default("") };
const noteSchema = z.object({ id: z.number(), state, note: z.string(), ...spot });
export type Note = z.infer<typeof noteSchema>;
export type NewNote = Omit<Note, "id" | "state" | "place"> & { place?: string };

const fileKey = { host: z.string().min(1), path: z.string().min(1) };
export const noteContract = defineRpcContract({
  /** Oldest first. */
  note_list: { input: z.object(fileKey), output: z.array(noteSchema) },
  note_add: { input: z.object({ ...fileKey, note: z.string().min(1), ...spot }), output: z.null() },
  note_mark: { input: z.object({ ids: z.array(z.number()), state }), output: z.null() },
  note_remove: { input: z.object({ id: z.number() }), output: z.null() },
});
export type NoteContract = typeof noteContract;

/** Returns the command for agents. */
export function registerNotes(bb: BbPluginApi, database: ReturnType<typeof registerHistory>) {
  type File = { host: string; path: string };
  const changed = ({ host, path }: File) => bb.realtime.publish(NOTES_CHANGED, { host, path });
  const fileOf = (id: number) => database().prepare("SELECT host, path FROM notes WHERE id = ?").get(id) as File | undefined;

  /** Those that aren't there any more are left out. */
  const mark = (ids: readonly number[], to: NoteState) => {
    const files = new Map<string, File>();
    for (const id of ids) {
      const file = fileOf(id);
      if (!file) continue;
      database().prepare("UPDATE notes SET state = ?, at = ? WHERE id = ?").run(to, Date.now(), id);
      files.set(`${file.host}:${file.path}`, file);
    }
    files.forEach(changed);
  };

  bb.rpc.register(noteContract, {
    note_list: ({ host, path }) => {
      const db = database();
      // Only what is done: nobody wants to lose a note that waits.
      db.prepare("DELETE FROM notes WHERE state = 'done' AND at < ?").run(Date.now() - MAX_AGE_MS);
      const rows = db.prepare("SELECT id, state, note, words, before, after, once, place FROM notes WHERE host = ? AND path = ? ORDER BY id").all(host, path) as (Omit<Note, "once"> & { once: number })[];
      return rows.map((row) => ({ ...row, once: row.once === 1 }));
    },
    note_add: ({ host, path, note, words, before, after, once, place }) => {
      database().prepare("INSERT INTO notes (host, path, at, state, note, words, before, after, once, place) VALUES (?, ?, ?, 'new', ?, ?, ?, ?, ?, ?)").run(host, path, Date.now(), note, words, before, after, Number(once), place);
      changed({ host, path });
      return null;
    },
    note_mark: ({ ids, state }) => {
      mark(ids, state);
      return null;
    },
    note_remove: ({ id }) => {
      const file = fileOf(id);
      if (!file) return null;
      database().prepare("DELETE FROM notes WHERE id = ?").run(id);
      changed(file);
      return null;
    },
  });

  return cliCommand({
    summary: "Mark the user's notes on a document as done",
    description: "The user sees in the editor which of their notes are done. The numbers are in the message that has the notes.",
    positionals: [{ name: "numbers", description: "The numbers of the notes, such as 12 13", required: true, variadic: true }],
    run: async ({ positionals }) => {
      const ids = positionals.numbers.map((text) => {
        if (!/^\d+$/.test(text) || !fileOf(Number(text))) throw new PluginCliError(`There is no note ${text}.`, { hint: "None was marked. The user may have removed it: leave it out." });
        return Number(text);
      });
      mark(ids, "done");
      return { exitCode: 0, stdout: `Marked as done: ${ids.join(", ")}.\n` };
    },
  });
}
