// The settings, the store of earlier versions, the changes agents suggest, the user's notes, and documents
// attached with "@" in the chat, and word of files that change. The editor reads and writes files itself,
// from the frontend, through useSdk().files with compare-and-swap.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { registerCheck } from "./agents/check";
import { registerDatabase } from "./files/database/server";
import { KINDS } from "./files/kinds";
import { registerHistory } from "./history/store";
import { registerMentions } from "./mentions/provider";
import { registerNotes } from "./notes/store";
import { registerSuggestions } from "./suggestions/store";
import { registerWatch } from "./watch/server";

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    autosave: {
      type: "boolean",
      label: "Save automatically",
      description: "Off: a file changes only when you press Save or ⌘S, so an agent watching it never sees half-typed text. Discard throws unsaved changes away.",
      default: true,
    },
    confetti: {
      type: "boolean",
      label: "Celebrate finished checklists",
      description: "A short burst of confetti when you tick the last open box of a list. Never with “Reduce motion” on.",
      default: true,
    },
    ...Object.fromEntries(
      KINDS.map(({ setting, label, files }) => [setting, { type: "boolean" as const, label: `Open ${/^[A-Z]{2}|Word|SQL/.test(label) ? label : label.toLowerCase()} in Markwright`, description: `${files}. Off: bb shows them to read, and the code of Markwright's editor for them isn't loaded. To edit them in another editor, choose it under Settings → File openers.`, default: true }]),
    ),
  });
  const database = registerHistory(bb);
  // A plugin has one command line, so the other commands go with it.
  registerSuggestions(bb, database, { check: registerCheck(bb), done: registerNotes(bb, database) });
  registerMentions(bb);
  registerWatch(bb);
  registerDatabase(bb, async () => (await settings.get() as Record<string, unknown>).openDatabases !== false);
  bb.log.info("loaded");
}
