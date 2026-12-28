// Reads SQLite files for the page, on the machine that runs bb. A process for each open file does the reading
// (reader.ts), so a slow query holds up nothing else and can be stopped.
import { spawn, type ChildProcess } from "node:child_process";
import { stat } from "node:fs/promises";
import { isAbsolute, normalize } from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { kindOf } from "../kinds";
import { databaseContract, type Ask } from "./contract";
import { reader } from "./reader";

export const LIMITS = { slowMs: 10_000, exportMs: 60_000, idleMs: 60_000 };

type Reply = { answer?: unknown; error?: string; at?: number };
interface Waiting {
  ask: Ask;
  done(reply: Reply): void;
}

/**
 * What the other process runs. The build puts each function into a call of a helper that keeps its name. That helper
 * isn't there in the other process, so it gets one with the name it has here.
 */
export function program(path: string): string {
  const inBuild = () => {
    const named = () => 0;
    return named;
  };
  const helper = /([\w$]+)\(\(\)\s*=>\s*0/.exec(inBuild.toString())?.[1];
  return `${helper ? `const ${helper} = (it) => it; ` : ""}(${reader.toString()})(${JSON.stringify(path)}, ${process.pid})`;
}

/** One database that is open. Questions are answered in the order they come. */
class Reader {
  private child: ChildProcess | null = null;
  private readonly waiting: Waiting[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly path: string, private readonly gone: () => void) {}

  ask(ask: Ask): Promise<Reply> {
    return new Promise((done) => {
      this.waiting.push({ ask, done });
      if (this.waiting.length === 1) this.next();
    });
  }

  /** False: nothing was running. */
  stop(reason: string): boolean {
    this.end();
    const stopped = this.waiting.shift();
    stopped?.done({ error: reason });
    if (this.waiting.length) this.next();
    return stopped !== undefined;
  }

  end() {
    clearTimeout(this.timer);
    const { child } = this;
    this.child = null;
    child?.removeAllListeners();
    child?.on("error", () => {});
    child?.kill("SIGKILL"); // SQLite doesn't listen while it works
  }

  private next() {
    clearTimeout(this.timer);
    const [first] = this.waiting;
    if (!first) {
      this.timer = setTimeout(() => {
        this.end();
        this.gone();
      }, LIMITS.idleMs);
      this.timer.unref();
      return;
    }
    const ms = first.ask.do === "export" ? LIMITS.exportMs : LIMITS.slowMs;
    this.timer = setTimeout(() => this.stop(`That took longer than ${Math.round(ms / 1000)} seconds, so it was stopped.`), ms);
    this.child ??= this.start();
    this.child.send(first.ask, (cause) => cause && this.child && this.stop(`The database couldn't be read: ${cause.message}`));
  }

  private start(): ChildProcess {
    const { NODE_OPTIONS: _, ...env } = process.env;
    // bb's own program runs as Node with this.
    const child = spawn(process.execPath, ["--no-warnings", "-e", program(this.path)], {
      env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      windowsHide: true,
    });
    child.on("message", (reply: Reply) => {
      this.waiting.shift()?.done(reply);
      this.next();
    });
    const failed = (why: string) => this.child === child && this.stop(`The database couldn't be read: ${why}`);
    child.on("error", ({ message }) => failed(message));
    child.on("exit", (code, signal) => failed(`the reader ended (${signal ?? code}). It may have run out of memory.`));
    child.unref();
    child.channel?.unref();
    return child;
  }
}

/** `isOn`: the user's setting. */
export function registerDatabase(bb: BbPluginApi, isOn: () => Promise<boolean>) {
  const readers = new Map<string, Reader>();

  /** Why this file isn't read. The page only asks for what bb opened, but anything can call this. */
  const refusal = async (host: string, path: string): Promise<string | null> => {
    if (!(await isOn())) return "SQLite databases are turned off in Markwright's settings.";
    if (!isAbsolute(path) || normalize(path) !== path || path.includes("\0") || kindOf(path)?.id !== "database") return "This isn't the path of a database.";
    if ((await bb.sdk.system.config()).primaryHostId !== host) return "This database is on another machine. Markwright can only read databases on the machine that runs bb.";
    const file = await stat(path).catch(() => null);
    if (!file) return "The file isn't there. It may have been moved or deleted.";
    return file.isFile() ? null : "This isn't a file.";
  };

  bb.rpc.register(databaseContract, {
    database_ask: async ({ host, path, ask }) => {
      const error = await refusal(host, path);
      if (error) return { error };
      let reader = readers.get(path);
      if (!reader) readers.set(path, (reader = new Reader(path, () => readers.delete(path))));
      return reader.ask(ask);
    },
    database_stop: async ({ host, path }) => ({ stopped: (await refusal(host, path)) === null && (readers.get(path)?.stop("Stopped.") ?? false) }),
  });
  bb.onDispose(() => {
    for (const reader of readers.values()) reader.end();
    readers.clear();
  });
}
