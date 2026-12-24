// Markwright has no backend logic, only its settings: the editor reads and writes files
// from the frontend through useSdk().files with compare-and-swap.
import type { BbPluginApi } from "@get-bb/plugin-sdk";

export default async function plugin(bb: BbPluginApi) {
  bb.settings.define({
    autosave: {
      type: "boolean",
      label: "Save automatically",
      description: "Off: a file changes only when you press Save or ⌘S, so an agent watching it never sees half-typed text. Discard throws unsaved changes away.",
      default: true,
    },
  });
  bb.log.info("loaded");
}
