// A proof worker run in-process for tests: each message is cloned and answered on a
// later task, as a real worker does, by the real worker-side handler.
import { sharedCodec } from "../fidelity/document";
import { setProofPortFactory, type ProofPort } from "../fidelity/proof-client";
import { createProofHost, type FromWorker, type ToWorker } from "../fidelity/proof-host";

export interface FakeWorkerOptions {
  /** Change each reply before it is sent. */
  lie?: (reply: FromWorker) => FromWorker;
  /** Never reply. */
  silent?: boolean;
  /** Fail as a script that can't load does. */
  crash?: boolean;
}

export function fakeWorker(options: FakeWorkerOptions = {}) {
  const workerParses: string[] = [];
  const inner = sharedCodec();
  const host = createProofHost(() => ({ ...inner, parse: (markdown) => (workerParses.push(markdown), inner.parse(markdown)) }));
  const sent: ToWorker[] = [];
  const port: ProofPort & { terminated: boolean } = {
    onmessage: null,
    onerror: null,
    terminated: false,
    postMessage(message) {
      const copy = structuredClone(message);
      sent.push(copy);
      setTimeout(() => {
        if (options.crash) return port.onerror?.(new Event("error"));
        const reply = host(copy);
        if (reply && !options.silent) port.onmessage?.({ data: structuredClone(options.lie ? options.lie(reply) : reply) });
      }, 0);
    },
    terminate() {
      port.terminated = true;
    },
  };
  setProofPortFactory(async () => port);
  return { port, sent, workerParses };
}
