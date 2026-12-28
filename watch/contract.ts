// What the page and the server agree on to watch a file. The page checks answers with it, so it has no zod.
import type { StandardSchemaV1 } from "@get-bb/plugin-sdk";

/** Sent to every open editor when a watched file changes. */
export const FILE_CHANGED = "file-changed";

/** For any other contract of this plugin, too. */
export const schema = <T>(isValid: (value: Partial<T>) => boolean): StandardSchemaV1<T> => ({
  "~standard": {
    version: 1,
    vendor: "markwright",
    validate: (value) => (typeof value === "object" && value && isValid(value) ? { value: value as T } : { issues: [{ message: "Not what was expected." }] }),
  },
});

export interface WatchedFile {
  host: string;
  path: string;
}

export const watchContract = {
  /** Whether the server tells of changes to this file. It does while a page holds this read. */
  file_watch: {
    input: schema<WatchedFile>(({ host, path }) => typeof host === "string" && typeof path === "string"),
    output: schema<{ live: boolean }>(({ live }) => typeof live === "boolean"),
  },
};
