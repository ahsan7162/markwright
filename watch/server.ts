// Tells open editors at once when their file changes, for files on the machine that runs bb.
// Files on other machines aren't on this disk: for those the editor goes on checking by itself.
import { watch, type FSWatcher } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { MARKDOWN_FILE } from "../opener/resolve-file";
import { kindOf } from "../files/kinds";
import { FILE_CHANGED, watchContract, type WatchedFile } from "./contract";

/** The folder's own events come at once. This finds what they miss: a link to elsewhere, a network drive, a folder made anew. */
export const LOOK_MS = 2000;
/** A file is looked at once its folder is quiet for this long, so a half-written one is rarely read... */
const QUIET_MS = 75;
/** ...but a folder that is never quiet can't put it off for longer than this. */
const NOISY_MS = 500;
/** After a change, the next is told no sooner than this: each makes the page read the file and find what is new. */
const REST_MS = 500;

const stampOf = (path: string) =>
  stat(path, { bigint: true }).then(
    ({ dev, ino, size, mtimeNs, ctimeNs }) => [dev, ino, size, mtimeNs, ctimeNs].join(),
    () => "missing",
  );

/** Calls `changed` at the start and after each change to the file, until `signal` aborts. */
export async function watchFile(path: string, changed: () => void, signal: AbortSignal): Promise<void> {
  let seen: string | null = null;
  let folder: FSWatcher | null = null;
  let watched = "";
  let stirred = false;
  let wake = () => {};
  const unwatch = () => {
    folder?.close();
    folder = null;
    watched = "";
  };
  const stir = () => {
    stirred = true;
    wake();
  };
  signal.addEventListener("abort", () => wake(), { once: true });

  while (!signal.aborted) {
    const dir = dirname(await realpath(path).catch(() => path));
    const now = await stat(dir).then(({ dev, ino }) => `${dev} ${ino}`, () => "none");
    if (now !== watched && !signal.aborted) {
      unwatch();
      try {
        // Not only this file: a program may replace it with another one.
        folder = watch(dir, { persistent: false }, stir).on("error", unwatch);
        watched = now;
      } catch {
        // The next look tries again.
      }
    }
    // What was just written to a database may only be in its log.
    const stamp = `${await stampOf(path)} ${kindOf(path)?.id === "database" ? await stampOf(`${path}-wal`) : ""}`;
    if (signal.aborted) break;
    if (stamp !== seen) {
      seen = stamp;
      changed();
      await sleep(REST_MS); // what happens meanwhile is still seen next
    }
    if (!stirred) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, LOOK_MS);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
        if (signal.aborted) wake();
      });
    }
    const until = Date.now() + NOISY_MS;
    while (stirred && !signal.aborted && Date.now() < until) {
      stirred = false;
      await sleep(QUIET_MS);
    }
  }
  unwatch();
}

export function registerWatch(bb: BbPluginApi) {
  let works = false;
  const isHere = async ({ host, path }: WatchedFile) =>
    works && isAbsolute(path) && (MARKDOWN_FILE.test(path) || kindOf(path) !== null) && (await bb.sdk.system.config()).primaryHostId === host;

  bb.rpc.register(watchContract, { file_watch: async (file) => ({ live: await isHere(file) }) });
  try {
    bb.rpc.experimental_whileWatched("file_watch", async (read, signal) => {
      const file = "input" in read ? (read.input as unknown as WatchedFile) : null;
      if (!file || !(await isHere(file))) return;
      await watchFile(file.path, () => bb.realtime.publish(FILE_CHANGED, { host: file.host, path: file.path }), signal);
    });
    works = true;
  } catch (cause) {
    bb.log.warn(`Can't watch files, so open documents check for changes themselves: ${String(cause)}`);
  }
}
