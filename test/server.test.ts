import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { expect, it } from "vitest";
import plugin from "../server";

it("saves automatically unless the user turns it off", async () => {
  const host = createFakePluginHost({ pluginId: "markwright" });
  await plugin(host.bb);
  expect(host.harness.inspection.registrations.settingsDescriptors.autosave).toMatchObject({ type: "boolean", default: true });
  await host.harness.lifecycle.dispose();
});
