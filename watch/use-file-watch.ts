// Hears from the server when the open file changes.
import { experimental_useRpcQuery, useRealtime, useRealtimeConnectionState } from "@get-bb/plugin-sdk/app";
import type { ResolvedFile } from "../opener/resolve-file";
import { FILE_CHANGED, watchContract } from "./contract";

/** Calls `changed` when the file changes. False: nobody tells of changes now, so look for them. */
export function useFileWatch(file: ResolvedFile | null, visible: boolean, changed: () => void): boolean {
  const enabled = visible && file !== null;
  const { data } = experimental_useRpcQuery({
    contract: watchContract,
    method: "file_watch",
    input: { host: file?.hostId ?? "", path: file?.absPath ?? "" },
    enabled,
  });
  const connected = useRealtimeConnectionState() === "connected";
  useRealtime(FILE_CHANGED, (payload) => {
    const which = payload as { host?: string; path?: string } | null;
    if (file && which?.host === file.hostId && which.path === file.absPath) changed();
  });
  return enabled && connected && data?.live === true;
}
