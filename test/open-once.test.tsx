import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";
import * as fidelity from "../fidelity/document";

// Count every whole-file parse the opener, session and editor ask for.
vi.mock("../fidelity/document", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../fidelity/document")>();
  const opens = vi.fn(); // openFile calls the actual openDocument
  return { ...actual, opens, openDocument: vi.fn((...args: Parameters<typeof actual.openDocument>) => (opens(), actual.openDocument(...args))), openFile: vi.fn((...args: Parameters<typeof actual.openFile>) => (opens(), actual.openFile(...args))) };
});
const { opens } = fidelity as unknown as { opens: ReturnType<typeof vi.fn> };

const source: PluginFileOpenerProps["source"] = { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null };
const Original = () => <div>BB PREVIEW</div>;
const TEXT = "# Hello\n\nSome **bold** text.\n\n- [ ] a task\n\n| a | b |\n| - | - |\n| 1 | 2 |\n";

function fakes(content: string) {
  return {
    environments: { get: async () => ({ id: "env_1", hostId: "host_1", path: "/repo" }) },
    files: {
      read: async () => ({ content, contentEncoding: "utf8" as const, sha256: "sha_1", sizeBytes: content.length, path: "/repo/README.md" }),
      write: vi.fn(async () => ({ outcome: "written" as const, sha256: "sha_2", sizeBytes: 1 })),
      createPreview: async () => ({ baseUrl: "http://127.0.0.1/preview/abc/" }),
    },
  };
}

async function open(content: string) {
  const app = await loadPluginApp(() => import("../app"));
  const registration = app.fileOpeners.find((entry) => entry.id === "rich-markdown")!;
  return renderSlot(registration, { path: "README.md", source, Original, experimental_lineRange: null }, { sdk: fakes(content) as never });
}

describe("opening a file", () => {
  beforeEach(() => {
    opens.mockClear();
  });

  it("parses the file once, and the editor is editable", async () => {
    const view = await open(TEXT);
    expect(await view.findByText("Hello")).toBeTruthy();
    expect(view.getByLabelText("Document").getAttribute("contenteditable")).toBe("true");
    expect(opens).toHaveBeenCalledTimes(1); // was 3: session gate, editor memo, editor onCreate
    view.lifecycle.unmount();
  });

  it("parses once more, not twice, when switching from source back to rich", async () => {
    const view = await open(TEXT);
    await view.findByText("Hello");
    fireEvent.click(view.getByRole("button", { name: "Source" }));
    await view.findByLabelText("Markdown source");
    opens.mockClear();
    fireEvent.click(view.getByRole("button", { name: "Rich" }));
    await waitFor(() => expect(view.getByLabelText("Document").getAttribute("contenteditable")).toBe("true"));
    expect(opens).toHaveBeenCalledTimes(1); // was 4: toRich, session gate, editor memo, editor onCreate
    view.lifecycle.unmount();
  });

  it("parses a gated file once and shows bb's preview", async () => {
    const view = await open("x".repeat(fidelity.MAX_RICH_BYTES + 1));
    expect(await view.findByText("BB PREVIEW")).toBeTruthy();
    expect(opens).toHaveBeenCalledTimes(1);
    view.lifecycle.unmount();
  });
});

describe("adoptBaseline", () => {
  it("refuses an editor document that differs from the parse", async () => {
    const { Editor } = await import("@tiptap/core");
    const { createExtensions } = await import("../editor/extensions");
    const opened = fidelity.openDocument("# One\n\nTwo\n");
    if (!opened.ok) throw new Error("gated");
    const editor = new Editor({ element: null, extensions: createExtensions(), content: opened.doc.toJSON() });
    const baseline = fidelity.adoptBaseline(opened, editor.state.doc);
    expect(baseline).not.toBeNull();
    expect(baseline!.segments.flatMap((segment) => segment.nodes).every((node) => node.type.schema === editor.schema)).toBe(true);
    // Unedited, it saves the original bytes through the editor's own codec.
    expect(fidelity.saveDocument(editor.state.doc, baseline!, fidelity.createCodec(editor))).toBe("# One\n\nTwo\n");
    editor.commands.insertContentAt(editor.state.doc.content.size, { type: "paragraph", content: [{ type: "text", text: "Three" }] });
    expect(fidelity.adoptBaseline(opened, editor.state.doc)).toBeNull();
    editor.destroy();
  });
});
