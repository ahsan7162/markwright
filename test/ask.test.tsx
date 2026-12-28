// Asking an agent about a part of a file that isn't Markdown, at once or later as a note. The whole app on the real store.
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import plugin from "../server";

afterEach(cleanup);

it("puts a question with its place in the chat, and keeps others as notes until they are all sent", async () => {
  const host = createFakePluginHost({ pluginId: "markwright" });
  await plugin(host.bb);
  const rpc = Object.fromEntries(["history_add", "history_list", "history_get", "note_list", "note_add", "note_mark", "note_remove"].map((name) => [name, (input: unknown) => host.harness.behavior.callRpc(name, input)]));
  const sdk = { environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) }, files: { read: async () => ({ content: "one\ntwo\nthree\n", contentEncoding: "utf8", sha256: "sha_1", sizeBytes: 1, path: "a.txt" }) } };
  const app = await loadPluginApp(() => import("../app"));
  const view = renderSlot(app.fileOpeners.find(({ id }) => id === "files")!, { path: "a.txt", source: { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null } as never, Original: () => null, experimental_lineRange: null }, { sdk: sdk as never, settings: {}, rpc: rpc as never });
  const field = (await view.findByLabelText("Text", { selector: "textarea" })) as HTMLTextAreaElement;
  const ask = async (from: number, to: number, words: string) => {
    act(() => {
      field.focus();
      field.setSelectionRange(from, to);
      fireEvent.select(field);
    });
    fireEvent.click(await waitFor(() => {
      const button = view.getByRole("button", { name: "Ask the agent about the selection" }) as HTMLButtonElement;
      return button.disabled ? Promise.reject(new Error("disabled")) : button;
    }));
    const box = view.getByLabelText("What the agent should do here");
    fireEvent.change(box, { target: { value: words } });
    return box;
  };

  fireEvent.keyDown(await ask(4, 7, "Why two?"), { key: "Enter", metaKey: true });
  await waitFor(() => expect(view.inspection.composer.text).toContain("a.txt (line 2)"));
  expect(view.inspection.composer.text).toMatch(/\n> two\n\nWhy two\?/);

  fireEvent.keyDown(await ask(0, 3, "Say 1."), { key: "Enter" });
  await view.findByRole("button", { name: /1\s*new notes/ });
  expect(view.inspection.composer.text).not.toContain("Say 1.");
  expect(document.activeElement).toBe(field);

  // The next question takes the note with it.
  fireEvent.keyDown(await ask(4, 13, "Join these."), { key: "Enter", metaKey: true });
  await waitFor(() => expect(view.inspection.composer.text).toContain("Join these."));
  expect(view.inspection.composer.text).toMatch(/I left 2 notes on `a\.txt`\.\n\n\*\*Note 1\*\*, line 1\n> one\n\nSay 1\.\n\n\*\*Note 2\*\*, lines 2-3\n> two\n> three\n\nJoin these\.[^]*bb markwright done 1 2/);

  fireEvent.click(await view.findByRole("button", { name: /2\s*notes/ }));
  fireEvent.click(await view.findByRole("button", { name: /^line 1/ }));
  expect([field.selectionStart, field.selectionEnd]).toEqual([0, 3]);
  await host.harness.lifecycle.dispose();
});
