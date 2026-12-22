import { readFileSync } from "node:fs";
import { Node as PMNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { afterEach, describe, expect, it, vi } from "vitest";
import { contentNodes, matchNodes, MAX_LCS_CELLS, openDocument, saveDocument, sharedCodec } from "../fidelity/document";

const codec = sharedCodec();
const { schema } = codec;
const para = (text: string) => schema.nodes.paragraph!.create(null, text ? schema.text(text) : null);

/** The matcher before this change: trim the shared ends, then one LCS table over the whole middle. */
function referenceMatch(original: readonly PMNode[], current: readonly PMNode[]): number[] {
  const result = new Array<number>(current.length).fill(-1);
  let start = 0;
  while (start < original.length && start < current.length && original[start]!.eq(current[start]!)) {
    result[start] = start;
    start += 1;
  }
  let endO = original.length;
  let endC = current.length;
  while (endO > start && endC > start && original[endO - 1]!.eq(current[endC - 1]!)) {
    endO -= 1;
    endC -= 1;
    result[endC] = endO;
  }
  const n = endO - start;
  const m = endC - start;
  const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  const same = (i: number, j: number) => original[start + i]!.eq(current[start + j]!);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i]![j] = same(i, j) ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (same(i, j)) {
      result[start + j] = start + i;
      i += 1;
      j += 1;
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) i += 1;
    else j += 1;
  }
  return result;
}

const matched = (result: number[]) => result.filter((o) => o >= 0).length;

function expectValid(original: readonly PMNode[], current: readonly PMNode[], result: number[]) {
  expect(result).toHaveLength(current.length);
  let last = -1;
  result.forEach((o, c) => {
    if (o < 0) return;
    expect(o).toBeGreaterThan(last);
    expect(original[o]!.eq(current[c]!)).toBe(true);
    last = o;
  });
}

/** Small deterministic random numbers, so a failure always reproduces. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state % below;
  };
}

/** `count` random edits (change, insert, delete), anywhere in the list. */
function spreadEdits(nodes: readonly PMNode[], count: number, next: (below: number) => number, fresh = para): PMNode[] {
  const out = [...nodes];
  for (let k = 0; k < count; k += 1) {
    const at = next(out.length);
    const kind = next(3);
    if (kind === 0) out[at] = fresh(`changed ${k}`);
    else if (kind === 1) out.splice(at, 0, fresh(`inserted ${k}`));
    else out.splice(at, 1);
  }
  return out;
}

const largestTyped = { cells: 0 };
const RealUint32Array = globalThis.Uint32Array;
function watchTables() {
  largestTyped.cells = 0;
  globalThis.Uint32Array = new Proxy(RealUint32Array, {
    construct(target, args, newTarget) {
      const array = Reflect.construct(target, args, newTarget) as Uint32Array;
      largestTyped.cells = Math.max(largestTyped.cells, array.length);
      return array;
    },
  });
}

afterEach(() => {
  globalThis.Uint32Array = RealUint32Array;
  vi.restoreAllMocks();
});

describe("block matching", () => {
  it("is the exact longest common subsequence for small edits", () => {
    const next = random(7);
    for (let round = 0; round < 200; round += 1) {
      // A tiny alphabet makes repeats and ties likely.
      const original = Array.from({ length: 1 + next(40) }, () => para("abcde"[next(5)]!));
      const current = spreadEdits(original, 1 + next(6), next, (text) => para(next(2) ? text : "abcde"[next(5)]!));
      expect(matchNodes(original, current)).toEqual(referenceMatch(original, current));
    }
  });

  it("matches as many blocks as before when edits are far apart", () => {
    const next = random(11);
    for (const size of [600, 1500]) {
      const original = Array.from({ length: size }, (_, i) => para(`Block ${i}`));
      for (const edits of [2, 5, 20]) {
        const current = spreadEdits(original, edits, next);
        const result = matchNodes(original, current);
        expectValid(original, current, result);
        expect(result).toEqual(referenceMatch(original, current));
      }
    }
  });

  it("still pairs equal copies when no block is the same object", () => {
    const original = Array.from({ length: 2000 }, (_, i) => para(`Block ${i}`));
    const current = original.map((node) => PMNode.fromJSON(schema, node.toJSON()));
    current[3] = para("changed near the top");
    current[1996] = para("changed near the bottom");
    const result = matchNodes(original, current);
    expectValid(original, current, result);
    expect(matched(result)).toBe(1998);
  });

  it("stays valid when a large gap has no unique blocks", () => {
    const next = random(3);
    const original = Array.from({ length: 1200 }, () => para("ab"[next(2)]!));
    const current = spreadEdits(original, 40, next, (text) => para(next(2) ? text : "ab"[next(2)]!));
    const result = matchNodes(original, current);
    expectValid(original, current, result);
    // Most blocks still line up, so most of the file keeps its bytes.
    expect(matched(result)).toBeGreaterThan(0.9 * Math.min(original.length, current.length));
  });

  it("never builds an n×m table: a spread edit over 3,000 blocks stays near linear", () => {
    const original = Array.from({ length: 3000 }, (_, i) => para(`Block ${i}`));
    // Fresh copies: the slowest case, nothing shares identity.
    const current = original.map((node) => PMNode.fromJSON(schema, node.toJSON()));
    current[1] = para("first edit");
    current[2998] = para("last edit");
    const eq = vi.spyOn(PMNode.prototype, "eq");
    watchTables();
    const result = matchNodes(original, current);
    globalThis.Uint32Array = RealUint32Array;
    expect(matched(result)).toBe(2998);
    // The old matcher made a 2,997 × 2,997 table (about 9 million cells and as many comparisons).
    expect(largestTyped.cells).toBeLessThanOrEqual(MAX_LCS_CELLS);
    expect(eq.mock.calls.length).toBeLessThan(10 * original.length);
  });

  it("saves a spread edit on a long real file touching only the edited lines", () => {
    const one = readFileSync(`${process.cwd()}/test/corpus/sample-plugin-readme.md`, "utf8");
    const text = Array.from({ length: 40 }, () => one).join("\n");
    const opened = openDocument(text, codec);
    if (!opened.ok) throw new Error(`gated: ${opened.reason}`);
    const blocks = contentNodes(opened.doc);
    expect(blocks.length).toBeGreaterThan(500);
    // Edit the first and last paragraphs: the rest are the same objects as the baseline's.
    const ends: number[] = [];
    opened.doc.descendants((node, pos) => {
      if (node.type.name === "paragraph") ends.push(pos + node.nodeSize - 1);
      return !node.isTextblock;
    });
    let tr = new Transform(opened.doc).insert(ends.at(-1)!, schema.text(" edited"));
    tr = tr.insert(ends[0]!, schema.text(" edited"));
    watchTables();
    const saved = saveDocument(tr.doc, opened.baseline, codec);
    globalThis.Uint32Array = RealUint32Array;
    expect(largestTyped.cells).toBeLessThanOrEqual(MAX_LCS_CELLS);
    const before = text.split("\n");
    const after = saved.split("\n");
    expect(after).toHaveLength(before.length);
    expect(after.filter((line, i) => line !== before[i])).toHaveLength(2);
  });
});
