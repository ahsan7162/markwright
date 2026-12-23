// A soft line break ("one line\nnext line" in a paragraph) is a "\n" inside a text node.
// When the browser changes the text (typing), ProseMirror reads the block back from the
// DOM with preserveWhitespace: true, which turns every "\n" into the schema's line break
// replacement: a hard break, saved as two trailing spaces. Reading a text block back
// with "full" keeps the "\n" as text, as it was in the document.
import { Extension } from "@tiptap/core";
import { DOMParser, type Node as PMNode, type ParseOptions, type Schema } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";

export class SoftBreakParser extends DOMParser {
  static of(schema: Schema): SoftBreakParser {
    return new SoftBreakParser(schema, DOMParser.fromSchema(schema).rules);
  }

  override parse(dom: globalThis.Node, options: ParseOptions = {}): PMNode {
    // Only inside one text block: there every text node is inline, so "full" changes
    // nothing but the newlines. Wider reads keep ProseMirror's default.
    const inline = options.preserveWhitespace === true && options.topNode?.inlineContent === true;
    return super.parse(dom, inline ? { ...options, preserveWhitespace: "full" } : options);
  }
}

export const SoftBreaks = Extension.create({
  name: "softBreaks",
  addProseMirrorPlugins() {
    return [new Plugin({ key: new PluginKey("softBreaks"), props: { domParser: SoftBreakParser.of(this.editor.schema) } })];
  },
});
