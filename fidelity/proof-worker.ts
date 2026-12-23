// Entry of the save-proof Web Worker. The main thread imports this module only for its
// own URL, then starts it again as a module worker; there it answers proof-client.ts.
import { sharedCodec } from "./document";
import { createProofHost, type FromWorker, type ToWorker } from "./proof-host";

/** This module's URL, as built (a chunk next to the plugin's app.js). */
export const workerUrl: string = import.meta.url;

declare const WorkerGlobalScope: (abstract new () => unknown) | undefined;

interface WorkerScope {
  postMessage(message: FromWorker): void;
  addEventListener(type: "message", listener: (event: MessageEvent<ToWorker>) => void): void;
}

if (typeof WorkerGlobalScope !== "undefined" && globalThis instanceof WorkerGlobalScope) {
  const scope = globalThis as unknown as WorkerScope;
  const handle = createProofHost(sharedCodec);
  scope.addEventListener("message", (event) => {
    let reply: FromWorker | null;
    try {
      reply = handle(event.data);
    } catch (error) {
      reply = event.data.type === "prove" ? { req: event.data.req, error: String(error) } : null;
    }
    if (reply) scope.postMessage(reply);
  });
}
