// The settings, and the store of earlier versions. The editor reads and writes files itself,
// from the frontend, through useSdk().files with compare-and-swap.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { registerHistory } from "./history/store";

export default async function plugin(bb: BbPluginApi) {
  bb.settings.define({
    autosave: {
      type: "boolean",
      label: "Save automatically",
      description: "Off: a file changes only when you press Save or ⌘S, so an agent watching it never sees half-typed text. Discard throws unsaved changes away.",
      default: true,
    },
  });
  registerHistory(bb);
  bb.log.info("loaded");
}
