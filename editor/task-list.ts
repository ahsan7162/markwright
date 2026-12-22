// @tiptap/extension-list's task-list tokenizer runs at every block of the file and
// splits the whole rest of the source into lines before it even checks whether the
// block is a `- [ ]` item, so parsing grows with the square of the file size
// (ueberdosis/tiptap#8458, still open in 3.35.3). This wrapper makes the same
// decision first, from the first non-blank line, and hands the original tokenizer
// only a window of lines that grows until the list provably ends inside it.
// Tokens are identical to the original's; only the work changes.
import { TaskList } from "@tiptap/extension-list";
import type { MarkdownTokenizer } from "@tiptap/core";

// The item pattern the original passes to parseIndentedBlocks.
const TASK_ITEM = /^(\s*)([-+*])\s+\[([ xX])\]\s+(.*)$/;
// The first line that isn't blank (`[^\S\n]` is whitespace other than a newline, the
// same characters String#trim removes).
const FIRST_NON_BLANK = /^(?:[^\S\n]*\n)*([^\n]*)/;
const FIRST_WINDOW = 64;

type Tokenize = MarkdownTokenizer["tokenize"];

/** Same as the original tokenizer's `parseIndentedBlocks` first-line check: undefined unless the first non-blank line is a task item. */
export function startsWithTaskItem(src: string): boolean {
  const first = FIRST_NON_BLANK.exec(src)![1]!;
  return first.trim() !== "" && TASK_ITEM.test(first);
}

/** `src` up to (not including) its `count`-th newline, or null when it has fewer lines. */
function firstLines(src: string, count: number): string | null {
  let at = -1;
  for (let line = 0; line < count; line += 1) {
    at = src.indexOf("\n", at + 1);
    if (at < 0) return null;
  }
  return src.slice(0, at);
}

/**
 * Tokenize a window of lines first. The original reads line by line and looks ahead
 * only as far as the next non-blank line, so when a non-blank line follows what it
 * consumed inside the window, the full source gives the same token.
 */
export function linearTaskListTokenize(original: Tokenize): Tokenize {
  return (src, tokens, lexer) => {
    if (!startsWithTaskItem(src)) return undefined;
    for (let window = FIRST_WINDOW; ; window *= 2) {
      const head = firstLines(src, window);
      if (head === null) return original(src, tokens, lexer);
      const token = original(head, tokens, lexer) as { raw?: string } | undefined;
      if (token?.raw !== undefined && /\S/.test(head.slice(token.raw.length))) return token as ReturnType<Tokenize>;
    }
  };
}

const original = TaskList.config.markdownTokenizer as MarkdownTokenizer;

export const LinearTaskList = TaskList.extend({
  markdownTokenizer: { ...original, tokenize: linearTaskListTokenize(original.tokenize.bind(original)) },
});
