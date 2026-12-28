// Runs a save's final proof in a Web Worker (proof-worker.ts), so typing never waits for
// the whole-document serialize and re-parse. The worker keeps a copy of each editor's
// document; a save sends only the top-level blocks that changed since the last one.
// ProseMirror never changes a node, so an untouched block is the very same object.
//
// Whenever there is no worker (no Worker API, a blocked or failing script, an error, a
// timeout), prove() answers null and the save proves on the main thread, as before.
import type { Node as PMNode } from "@tiptap/pm/model";
import type { ProofAnswer } from "./document";
import type { FromWorker, Op, ToWorker } from "./proof-host";

/** The longest a proof may take; after that the worker is dropped and saves prove on the main thread. */
export const PROOF_TIMEOUT_MS = 5000;
/** The most main-thread time one idle-time slice of a first copy may take. */
export const COPY_SLICE_MS = 3;

/** The part of a Worker the client uses; tests pass their own. */
export interface ProofPort {
  postMessage(message: ToWorker): void;
  onmessage: ((event: { data: FromWorker }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onmessageerror?: ((event: unknown) => void) | null;
  terminate(): void;
}

export type ProofPortFactory = () => Promise<ProofPort | null>;

async function startWorker(): Promise<ProofPort | null> {
  if (typeof Worker === "undefined") return null;
  const { workerUrl } = await import("./proof-worker");
  return new Worker(workerUrl, { type: "module", name: "markwright-proof" }) as unknown as ProofPort;
}

/** One worker for every editor. Once it fails, saves prove on the main thread until reload. */
class Channel {
  dead = false;
  private readonly port: Promise<ProofPort | null>;
  private readonly waiting = new Map<number, (reply: FromWorker | null) => void>();
  private nextReq = 1;

  constructor(make: ProofPortFactory) {
    this.port = make().then(
      (port) => {
        if (!port) {
          this.fail();
          return null;
        }
        port.onmessage = (event) => this.settle(event.data.req, event.data);
        port.onerror = () => this.fail();
        port.onmessageerror = () => this.fail();
        return port;
      },
      () => {
        this.fail();
        return null;
      },
    );
  }

  /** Messages go out in call order: every send waits on the same promise. */
  send(message: ToWorker) {
    void this.port.then((port) => {
      if (port && !this.dead) port.postMessage(message);
    });
  }

  ask(message: (req: number) => ToWorker): Promise<FromWorker | null> {
    if (this.dead) return Promise.resolve(null);
    const req = this.nextReq++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.fail(), PROOF_TIMEOUT_MS);
      this.waiting.set(req, (reply) => {
        clearTimeout(timer);
        resolve(reply);
      });
      this.send(message(req));
    });
  }

  private settle(req: number, reply: FromWorker | null) {
    const done = this.waiting.get(req);
    this.waiting.delete(req);
    done?.(reply);
  }

  fail() {
    if (this.dead) return;
    this.dead = true;
    for (const req of [...this.waiting.keys()]) this.settle(req, null);
    void this.port.then((port) => port?.terminate());
  }
}

let factory: ProofPortFactory = startWorker;
let channel: Channel | null = null;

function liveChannel(): Channel | null {
  channel ??= new Channel(factory);
  return channel.dead ? null : channel;
}

/** Tests: use `make` for the worker (null: the real one), starting over. */
export function setProofPortFactory(make: ProofPortFactory | null) {
  channel?.fail();
  channel = null;
  factory = make ?? startWorker;
}

export interface Prover {
  /** Copy `doc` to the worker in idle time, so the first save sends only what changed since. */
  warm(doc: PMNode): void;
  /** The remote proof for saveWithRemoteProof; null when there is no answer. */
  prove(doc: PMNode, body: string): Promise<ProofAnswer | null>;
  /** The editor is gone: free its copy. Later proofs answer null (the main thread proves). */
  close(): void;
}

const childrenOf = (doc: PMNode) => {
  const list: PMNode[] = [];
  doc.forEach((child) => list.push(child));
  return list;
};

export type Idle = (run: () => void) => () => void;
const whenIdle: Idle = (run) => {
  const scope = globalThis as { requestIdleCallback?: (fn: () => void, options: { timeout: number }) => number; cancelIdleCallback?: (handle: number) => void };
  if (scope.requestIdleCallback && scope.cancelIdleCallback) {
    const handle = scope.requestIdleCallback(run, { timeout: 1000 });
    return () => scope.cancelIdleCallback!(handle);
  }
  const handle = setTimeout(run, 0);
  return () => clearTimeout(handle);
};

/** The blocks of `after` as runs of `before`'s blocks (by identity) and JSON for the rest. */
export function blockDelta(before: readonly PMNode[], after: readonly PMNode[]): Op[] {
  const ops: Op[] = [];
  const keep = (start: number, length: number) => {
    const last = ops[ops.length - 1];
    if (Array.isArray(last) && last[0] + last[1] === start) last[1] += length;
    else ops.push([start, length]);
  };
  // The shared prefix and suffix first: they hold nearly every block of a typical save.
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) head += 1;
  let tail = 0;
  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  if (head > 0) keep(0, head);
  if (head < after.length - tail) {
    const at = new Map<PMNode, number>();
    for (let i = head; i < before.length - tail; i += 1) at.set(before[i]!, i);
    for (let i = head; i < after.length - tail; i += 1) {
      const index = at.get(after[i]!);
      if (index === undefined) ops.push(after[i]!.toJSON());
      else keep(index, 1);
    }
  }
  if (tail > 0) keep(before.length - tail, tail);
  return ops;
}

let nextId = 1;

export interface ProverOptions {
  /** Runs a slice of the first copy when the main thread is idle; returns a cancel. */
  idle?: Idle;
  /** The most main-thread time one slice may take. */
  sliceMs?: number;
  /** The document is MDX. */
  mdx?: boolean;
}

export function createProver({ idle = whenIdle, sliceMs = COPY_SLICE_MS, mdx = false }: ProverOptions = {}): Prover {
  const id = nextId++;
  let version = 0;
  let closed = false;
  /** The blocks of the worker's copy, once it is complete. */
  let base: { children: PMNode[]; version: number } | null = null;
  /** A first copy still being sent in idle-time slices. */
  let copying: { doc: PMNode; children: PMNode[]; at: number; version: number; cancel: () => void } | null = null;

  function sendSlice(channel: Channel, all: boolean) {
    const copy = copying!;
    const start = performance.now();
    const nodes: Op[] = [];
    while (copy.at < copy.children.length && (all || nodes.length === 0 || performance.now() - start < sliceMs)) {
      nodes.push(copy.children[copy.at++]!.toJSON());
    }
    const final = copy.at === copy.children.length;
    channel.send({ type: "sync", id, version: copy.version, base: null, ops: nodes, final, count: copy.doc.childCount, size: copy.doc.content.size, mdx });
    if (!final) return;
    base = { children: copy.children, version: copy.version };
    copying = null;
  }

  function step() {
    const channel = liveChannel();
    if (!copying) return;
    if (!channel || closed) {
      copying = null;
      return;
    }
    sendSlice(channel, false);
    if (copying) copying.cancel = idle(step);
  }

  return {
    warm(doc) {
      if (closed || base || copying || !liveChannel()) return;
      copying = { doc, children: childrenOf(doc), at: 0, version: ++version, cancel: () => {} };
      copying.cancel = idle(step);
    },

    async prove(doc, body) {
      const channel = closed ? null : liveChannel();
      if (!channel) return null;
      if (copying) {
        copying.cancel();
        sendSlice(channel, true);
      }
      const children = childrenOf(doc);
      const full = !base;
      const next = ++version;
      channel.send({
        type: "sync",
        id,
        version: next,
        base: base ? base.version : null,
        ops: base ? blockDelta(base.children, children) : children.map((child) => child.toJSON()),
        final: true,
        count: doc.childCount,
        size: doc.content.size,
        mdx,
      });
      base = { children, version: next };
      const reply = await channel.ask((req) => ({ type: "prove", id, req, version: next, body }));
      if (reply && "answer" in reply) return reply.answer;
      if (base?.version === next) base = null; // send a whole copy next time
      // An error, or a whole copy the worker couldn't use: it will not do better next time.
      if (reply && ("error" in reply || full)) channel.fail();
      return null;
    },

    close() {
      if (closed) return;
      closed = true;
      copying?.cancel();
      copying = null;
      base = null;
      if (channel && !channel.dead) channel.send({ type: "close", id });
    },
  };
}
