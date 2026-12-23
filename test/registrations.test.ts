import { Editor } from "@tiptap/core";
import { marked as globalMarked } from "marked";
import { describe, expect, it } from "vitest";
import { createExtensions } from "../editor/extensions";

// Block rules marked runs at every block: table, and blocks kept as their source.
type Rules = { defaults: { extensions?: { block?: unknown[] } | null } };
const blockRules = (instance: Rules) => instance.defaults.extensions?.block?.length ?? 0;

describe("parser rules", () => {
  it("gives every editor its own parser, so rules never pile up", () => {
    const globalBefore = blockRules(globalMarked as unknown as Rules);
    const parsers = new Set<unknown>();
    const counts: number[] = [];
    for (let i = 0; i < 8; i++) {
      const editor = new Editor({ element: null, extensions: createExtensions() });
      const instance = editor.markdown!.instance as unknown as Rules;
      parsers.add(instance);
      counts.push(blockRules(instance));
      editor.destroy();
    }
    expect(counts).toEqual(Array(8).fill(2));
    expect(parsers.size).toBe(8);
    // Nothing lands on the global parser any more (it used to gain rules with every editor).
    expect(blockRules(globalMarked as unknown as Rules)).toBe(globalBefore);
  });

});
