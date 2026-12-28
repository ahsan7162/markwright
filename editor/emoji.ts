// The emoji a `:` offers. The character itself goes into the text, so the file stays plain.
import { closeHistory } from "@tiptap/pm/history";
import type { CatalogItem } from "./catalog";
import { EMOJI } from "./emoji-list";

/** So many are shown at once. */
const MOST = 30;
/** Each as "🎉 tada party celebrate": the emoji, its name, and what else finds it. */
const LINES = EMOJI.trim().split(/,\n?/);

/** First the one that is called just `query`, then those with a word that starts so, then with a part of a name. The usual ones first in each. */
export function findEmoji(query: string): string[] {
  const q = query.toLowerCase();
  const rank = (line: string) => [` ${q} `, ` ${q}`, `_${q}`, ""].findIndex((part) => `${line} `.includes(part));
  return LINES.filter((line) => rank(line) < 3)
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, MOST);
}

/** As rows of the menu. The one that is chosen goes in the place of what was typed, from `from` to `to`. */
export const emojiItems = ({ query, from, to }: { query: string; from: number; to: number }): CatalogItem[] =>
  findEmoji(query).map((line) => {
    const [glyph, ...aliases] = line.split(" ") as [string, string];
    return {
      id: aliases[0]!,
      label: aliases[0]!,
      glyph,
      group: "Emoji",
      aliases,
      run: (editor) =>
        editor
          .chain()
          .focus()
          // A step of its own, so ⌘Z gives back what was typed.
          .command(({ tr }) => !!closeHistory(tr).insertText(glyph, from, to))
          .scrollIntoView()
          .run(),
    };
  });
