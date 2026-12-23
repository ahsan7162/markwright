// Tiptap's StarterKit, with the parts that lost Markdown content fixed.
import type { AnyExtension, MarkConfig, MarkdownToken, Node, NodeConfig } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";

const fixes: Record<string, Partial<NodeConfig> | Partial<MarkConfig>> = {
  paragraph: {
    // The original returns a paragraph with only an image as the bare image, without its
    // paragraph. Two of those in a row then became one paragraph with two images.
    parseMarkdown(token: MarkdownToken, helpers) {
      const tokens = token.tokens ?? [];
      if (tokens.length === 1 && tokens[0]!.type === "image") return helpers.createNode("paragraph", undefined, helpers.parseInline(tokens));
      return this.parent!(token, helpers);
    },
  } satisfies Partial<NodeConfig>,
  code: {
    // The original allows no other mark on inline code. The page then can't show the link
    // of [`code`](url), and typing anywhere in its line dropped the link from the file.
    excludes: "code",
    // The last mark is written innermost: `code` takes the text between its backticks as is.
    priority: 1,
  } satisfies Partial<MarkConfig>,
};

export const FixedStarterKit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((extension): AnyExtension => {
      const fix = fixes[extension.name];
      return fix ? (extension as Node).extend(fix as Partial<NodeConfig>) : extension;
    });
  },
});
