// The text of the open file in the last commit.
import type { useSdk } from "@get-bb/plugin-sdk/app";
import { useEffect, useState } from "react";
import type { ResolvedFile } from "./resolve-file";

/** An agent may commit at any time, and nothing says so. */
const AGAIN_MS = 30_000;

/** Null: there is no such text, as in a folder without Git, or for a new file. */
export function useCommitted(sdk: ReturnType<typeof useSdk>, file: ResolvedFile | null, wanted: boolean): string | null {
  const [found, setFound] = useState<{ file: ResolvedFile; text: string | null } | null>(null);
  const asks = wanted && file?.target.kind === "workspace";
  useEffect(() => {
    if (!asks) return;
    let stopped = false;
    let last = 0;
    const look = async () => {
      last = Date.now();
      const text = await sdk.files.read({ hostId: file!.hostId, path: file!.absPath, rootPath: file!.rootPath, ref: "HEAD" }).then(
        ({ content, contentEncoding }) => (contentEncoding === "utf8" ? content : null),
        () => null,
      );
      if (!stopped) setFound((now) => (now?.file === file && now!.text === text ? now : { file: file!, text }));
      return text;
    };
    let timer: ReturnType<typeof setInterval> | undefined;
    // Without Git, once is enough.
    void look().then((text) => text !== null && !stopped && (timer = setInterval(() => void look(), AGAIN_MS)));
    const onFocus = () => void (timer && Date.now() - last > 2000 && look());
    window.addEventListener("focus", onFocus);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [sdk, file, asks]);
  return asks && found?.file === file ? found!.text : null;
}
