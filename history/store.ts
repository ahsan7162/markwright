// Earlier versions of the files people edit, in the plugin's own database on the machine
// that runs bb. The editor sends them; nothing here reads or writes the files themselves.
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

/** Saves by the user within this time of the first one count as one version. */
export const MERGE_MS = 5 * 60 * 1000;
/** A save that makes the text this much shorter keeps the version before it, whatever the time. */
export const BIG_CUT = 200;
export const MAX_VERSIONS = 100;
/** Characters, for all versions of one file. */
export const MAX_SIZE = 20 * 1024 * 1024;
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** Sent to every open editor when a file has a new version. */
export const HISTORY_CHANGED = "history-changed";

/**
 * `you`: saved in Markwright. `outside`: found on disk, so not written by Markwright.
 * `unsaved`: never in the file, kept because the user went to another version.
 * `restored`: an earlier version, saved again.
 */
const kind = z.enum(["you", "outside", "unsaved", "restored"]);
export type VersionKind = z.infer<typeof kind>;

const fileKey = { host: z.string().min(1), path: z.string().min(1) };
const versionSchema = z.object({ id: z.number(), at: z.number(), kind });
export type Version = z.infer<typeof versionSchema>;

export const historyContract = defineRpcContract({
  /** `before`: the text before a change, only wanted if no version has it yet. Another panel may have kept it long ago. */
  history_add: { input: z.object({ ...fileKey, kind, text: z.string(), before: z.boolean().optional() }), output: z.null() },
  /** Newest first. */
  history_list: { input: z.object(fileKey), output: z.array(versionSchema) },
  history_get: { input: z.object({ id: z.number() }), output: z.object({ text: z.string().nullable() }) },
  /** `text`: the file as it is now. */
  history_authors: {
    input: z.object({ ...fileKey, text: z.string() }),
    output: z.object({ lines: z.array(z.number()), changes: z.array(z.object({ who: z.enum(["you", "outside"]), at: z.number(), after: z.boolean() })) }),
  },
});
export type HistoryContract = typeof historyContract;

/** Returns the plugin's database, for its other tables. */
export function registerHistory(bb: BbPluginApi) {
  let opened: ReturnType<typeof bb.storage.database> | null = null;
  // Opened when first needed: if it can't be, only the history fails.
  const database = () => {
    if (opened) return opened;
    const db = bb.storage.database();
    bb.storage.migrate(db, [
      "CREATE TABLE versions (id INTEGER PRIMARY KEY AUTOINCREMENT, host TEXT NOT NULL, path TEXT NOT NULL, kind TEXT NOT NULL, started INTEGER NOT NULL, at INTEGER NOT NULL, text TEXT NOT NULL)",
      "CREATE INDEX versions_file ON versions (host, path, id)",
      "CREATE INDEX versions_at ON versions (at)",
      // suggestions/store.ts
      "CREATE TABLE suggestions (id INTEGER PRIMARY KEY AUTOINCREMENT, host TEXT NOT NULL, path TEXT NOT NULL, at INTEGER NOT NULL, base TEXT NOT NULL, text TEXT NOT NULL, settled TEXT NOT NULL DEFAULT '[]', UNIQUE (host, path))",
      // notes/store.ts
      "CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, host TEXT NOT NULL, path TEXT NOT NULL, at INTEGER NOT NULL, state TEXT NOT NULL, note TEXT NOT NULL, words TEXT NOT NULL, before TEXT NOT NULL, after TEXT NOT NULL)",
      "CREATE INDEX notes_file ON notes (host, path, id)",
      "ALTER TABLE notes ADD COLUMN once INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE notes ADD COLUMN place TEXT NOT NULL DEFAULT ''",
    ]);
    return (opened = db);
  };

  const expire = (db: ReturnType<typeof database>) => db.prepare("DELETE FROM versions WHERE at < ?").run(Date.now() - MAX_AGE_MS);

  bb.rpc.register(historyContract, {
    history_add: ({ host, path, kind, text, before }) => {
      const db = database();
      const now = Date.now();
      const added = db.transaction(() => {
        const last = db.prepare("SELECT id, kind, started, text FROM versions WHERE host = ? AND path = ? ORDER BY id DESC LIMIT 1").get(host, path) as
          | { id: number; kind: VersionKind; started: number; text: string }
          | undefined;
        if (last?.text === text) return false;
        if (before && db.prepare("SELECT 1 FROM versions WHERE host = ? AND path = ? AND text = ?").get(host, path, text)) return false;
        // From the first save, not the latest, or someone who keeps typing would have one version all day.
        const goesOn = last && kind === "you" && last.kind === "you" && now - last.started < MERGE_MS && last.text.length - text.length < BIG_CUT;
        // Nor a text the user went back to: ./authors.ts tells by it who wrote what is there again.
        if (goesOn && !db.prepare("SELECT 1 FROM versions WHERE host = ? AND path = ? AND text = ? AND id < ?").get(host, path, last.text, last.id)) {
          db.prepare("UPDATE versions SET at = ?, text = ? WHERE id = ?").run(now, text, last.id);
          return true;
        }
        db.prepare("INSERT INTO versions (host, path, kind, started, at, text) VALUES (?, ?, ?, ?, ?, ?)").run(host, path, kind, now, now, text);
        expire(db);
        db.prepare(
          `DELETE FROM versions WHERE id IN (SELECT id FROM (
             SELECT id, row_number() OVER newest AS n, sum(length(text)) OVER newest AS size
             FROM versions WHERE host = ? AND path = ? WINDOW newest AS (ORDER BY id DESC)
           ) WHERE n > ? OR (n > 1 AND size > ?))`,
        ).run(host, path, MAX_VERSIONS, MAX_SIZE);
        return true;
      })();
      if (added) bb.realtime.publish(HISTORY_CHANGED, { host, path });
      return null;
    },
    history_list: ({ host, path }) => {
      const db = database();
      expire(db);
      return db.prepare("SELECT id, at, kind FROM versions WHERE host = ? AND path = ? ORDER BY id DESC").all(host, path) as Version[];
    },
    history_get: ({ id }) => ({ text: (database().prepare("SELECT text FROM versions WHERE id = ?").pluck().get(id) as string | undefined) ?? null }),
    history_authors: async ({ host, path, text }) => {
      const { authorsOf } = await import("./authors"); // brings the parser with it: only when it is needed
      const db = database();
      expire(db);
      return authorsOf(db.prepare("SELECT kind, at, text FROM versions WHERE host = ? AND path = ? AND kind != 'unsaved' ORDER BY id").all(host, path) as Parameters<typeof authorsOf>[0], text);
    },
  });
  return database;
}
