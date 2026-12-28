// The code block node view is plain DOM; only a Mermaid diagram mounts React.
// 0.1.0 mounted a React node view (a .react-renderer portal) for every code block.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { installTestPluginRuntime } from "@get-bb/plugin-sdk/testing/app";
import type { Editor } from "@tiptap/core";
import { createRef, type MutableRefObject } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { LANGUAGES, mermaidFence, PREVIEW_MS } from "../editor/CodeBlockView";
import { RichEditor } from "../editor/RichEditor";
import { grammarsSettled, loadAllGrammars } from "../editor/code-highlight";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";

const DIAGRAM = "graph TD\n  A --> B";
const CODE_BLOCKS = 40;
const TEXT =
  [
    "# Title",
    ...Array.from({ length: CODE_BLOCKS }, (_, index) => "```ts\nconst value" + index + " = " + index + ";\n```"),
    "```mermaid\n" + DIAGRAM + "\n```",
    "```mermaid\n```",
    "```\nplain text, no language\n```",
    "Last paragraph.",
  ].join("\n\n") + "\n";

beforeAll(async () => {
  installTestPluginRuntime(); // bb's Markdown component, which draws the diagram
  await loadAllGrammars();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function mount(text = TEXT) {
  const opened = openDocument(text);
  if (!opened.ok) throw new Error("gated");
  const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
  const view = render(<RichEditor text={text} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
  const dom = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const blocks = () => Array.from(view.container.querySelectorAll<HTMLElement>(".bbmd-code"));
  return { view, writer: writer.current!, editor: dom.editor, blocks };
}

const picker = (block: HTMLElement) => block.querySelector<HTMLSelectElement>('select[aria-label="Code language"]')!;
const button = (block: HTMLElement, label: RegExp) => Array.from(block.querySelectorAll("button")).find((entry) => label.test(entry.textContent ?? "") && !entry.hidden);
const FULL = '[aria-label="Show the diagram full screen"]';
const diagrams = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>('[data-testid="bb-markdown"]'));

/** Position of the end of the code in the code block whose text starts with `prefix`. */
function endOfCode(editor: Editor, prefix: string): number {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.type.name === "codeBlock" && node.textContent.startsWith(prefix)) at = pos + node.nodeSize - 1;
    return at < 0;
  });
  if (at < 0) throw new Error(`no code block starting ${prefix}`);
  return at;
}

describe("code block view", () => {
  it("mounts React only for a Mermaid diagram, and saves the file unchanged", async () => {
    const { view, writer, blocks } = await mount();
    expect(blocks().length).toBe(CODE_BLOCKS + 3);
    expect(view.container.querySelectorAll(".react-renderer").length).toBe(1); // 0.1.0: 44
    expect(diagrams(view.container).map((entry) => entry.textContent)).toEqual([mermaidFence(DIAGRAM)]);
    expect(writer.getText()).toBe(TEXT);
  });

  it("puts the code in pre > code, colored, with its language class", async () => {
    const { blocks, editor } = await mount();
    await grammarsSettled();
    const code = blocks()[0]!.querySelector("pre > code")!;
    expect(code.className).toBe("language-ts");
    expect(code.textContent).toBe("const value0 = 0;");
    expect(code.querySelector(".hljs-keyword")?.textContent).toBe("const");
    expect(blocks()[CODE_BLOCKS + 2]!.querySelector("pre > code")!.hasAttribute("class")).toBe(false);

    act(() => {
      editor.view.dispatch(editor.state.tr.insertText(" // more", endOfCode(editor, "const value0 ")));
    });
    expect(blocks()[0]!.querySelector("pre > code")!.textContent).toBe("const value0 = 0; // more");
    expect(blocks()[0]!.querySelector(".hljs-comment")?.textContent).toBe("// more");
  });

  it("builds a picker's language list only when it is used", async () => {
    const { blocks, writer } = await mount();
    const options = () => blocks().reduce((count, block) => count + block.querySelectorAll("option").length, 0);
    // One option per block: its own language. 0.1.0 built 29 in each, 1247 here.
    expect(options()).toBe(CODE_BLOCKS + 3);
    expect(blocks().map((block) => [picker(block).value, picker(block).options.length])).toEqual([
      ...Array.from({ length: CODE_BLOCKS }, () => ["ts", 1]),
      ["mermaid", 1],
      ["mermaid", 1],
      ["", 1],
    ]);
    expect(picker(blocks()[CODE_BLOCKS + 2]!).options[0]!.textContent).toBe("plain text");

    for (const [index, event] of [[0, fireEvent.pointerDown], [1, fireEvent.mouseDown], [2, fireEvent.focus]] as const) {
      event(picker(blocks()[index]!));
      expect(picker(blocks()[index]!).options.length).toBe(LANGUAGES.length + 2); // plain text, ts, the list
      expect(picker(blocks()[index]!).value).toBe("ts");
    }
    fireEvent.pointerDown(picker(blocks()[0]!)); // again: built once
    expect(options()).toBe(CODE_BLOCKS + 3 + 3 * (LANGUAGES.length + 1));
    expect(writer.getText()).toBe(TEXT);
  });

  it("lists the languages, keeps an unlisted one, and changes only that fence", async () => {
    const { blocks, writer } = await mount();
    const select = picker(blocks()[3]!);
    fireEvent.pointerDown(select);
    const options = Array.from(select.options, (option) => [option.value, option.textContent]);
    expect(options[0]).toEqual(["", "plain text"]);
    expect(options.slice(1).map(([value]) => value)).toEqual(["ts", ...LANGUAGES]);
    expect(select.value).toBe("ts");

    const listed = Array.from(select.options);
    act(() => {
      fireEvent.change(select, { target: { value: "python" } });
    });
    expect(writer.getText()).toBe(TEXT.replace("```ts\nconst value3 ", "```python\nconst value3 "));
    expect(picker(blocks()[3]!)).toBe(select);
    expect(select.value).toBe("python");
    // The same options, not rebuilt: rebuilding them under the arrow keys made the browser pick "plain text".
    expect(Array.from(select.options)).toEqual(listed);
    expect(blocks()[3]!.querySelector("pre > code")!.className).toBe("language-python");

    act(() => {
      fireEvent.change(picker(blocks()[3]!), { target: { value: "" } });
    });
    expect(writer.getText()).toBe(TEXT.replace("```ts\nconst value3 ", "```\nconst value3 "));
    expect(Array.from(select.options)).toEqual(listed);
  });

  it("adds a language that arrives from elsewhere, such as undo, to an open list", async () => {
    const { blocks, editor } = await mount();
    const select = picker(blocks()[3]!);
    fireEvent.pointerDown(select);
    act(() => {
      fireEvent.change(select, { target: { value: "python" } });
    });
    act(() => {
      editor.commands.command(({ tr }) => {
        editor.state.doc.descendants((node, pos) => {
          if (node.type.name === "codeBlock" && node.textContent.startsWith("const value3 ")) tr.setNodeMarkup(pos, undefined, { ...node.attrs, language: "zig" });
        });
        return true;
      });
    });
    expect(select.value).toBe("zig");
    expect(Array.from(select.options, (option) => option.value).slice(0, 3)).toEqual(["", "zig", LANGUAGES[0]]);
    // A block whose list was never opened holds just its language.
    expect(Array.from(picker(blocks()[4]!).options, (option) => option.value)).toEqual(["ts"]);
  });

  it("copies the block's code and says so for a moment", async () => {
    const { blocks, editor } = await mount();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const block = blocks()[2]!;
    const copy = button(block, /^Copy$/)!;
    const before = editor.state.doc;
    vi.useFakeTimers();
    try {
      await act(async () => {
        fireEvent.click(copy);
        await Promise.resolve();
      });
      expect(writeText).toHaveBeenCalledWith("const value2 = 2;");
      expect(copy.textContent).toBe("Copied");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });
      expect(copy.textContent).toBe("Copy");
    } finally {
      vi.useRealTimers();
    }
    // The label change is the view's own DOM: ProseMirror neither re-reads nor redraws the block.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(editor.state.doc).toBe(before);
    expect(blocks()[2]).toBe(block);
  });

  it("shows a Mermaid diagram instead of its source, with Edit diagram and Done", async () => {
    const { blocks } = await mount();
    const mermaid = blocks()[CODE_BLOCKS]!;
    expect(mermaid.classList.contains("bbmd-code-diagram")).toBe(true); // editor.css hides its <pre>
    const edit = button(mermaid, /^Edit diagram$/)!;
    expect(button(blocks()[0]!, /diagram|Done/)).toBeUndefined(); // only Mermaid blocks have it

    act(() => fireEvent.click(edit));
    expect(mermaid.classList.contains("bbmd-code-diagram")).toBe(false);
    expect(edit.textContent).toBe("Done");
    expect(diagrams(mermaid).length).toBe(1); // the diagram stays below the source
    act(() => fireEvent.click(edit));
    expect(mermaid.classList.contains("bbmd-code-diagram")).toBe(true);

    act(() => fireEvent.doubleClick(mermaid.querySelector(".bbmd-diagram")!));
    expect(mermaid.classList.contains("bbmd-code-diagram")).toBe(false);

    const empty = blocks()[CODE_BLOCKS + 1]!; // nothing to draw yet: start with the source open
    expect(empty.classList.contains("bbmd-code-diagram")).toBe(false);
    expect(button(empty, /^Done$/)).toBeTruthy();
    expect(diagrams(empty)).toEqual([]);
  });

  it("shows a diagram full screen, and takes it away again", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.dispatchEvent(new Event("close")); };
    const { blocks, editor } = await mount();
    await act(async () => void fireEvent.click(blocks()[CODE_BLOCKS]!.querySelector(FULL)!));
    const dialog = document.querySelector<HTMLElement>("dialog.bbmd-full")!;
    expect(editor.view.dom.contains(dialog)).toBe(false);
    expect(diagrams(dialog).map((entry) => entry.textContent)).toEqual([mermaidFence(DIAGRAM)]);
    act(() => fireEvent.click(dialog.querySelector('[aria-label^="Close"]')!));
    expect(document.querySelector("dialog")).toBeNull();
    expect(blocks()[0]!.querySelector(FULL)).toBeNull();
    vi.unstubAllGlobals();
  });

  it("redraws a diagram 300 ms after typing stops", async () => {
    const { blocks, editor } = await mount();
    const mermaid = blocks()[CODE_BLOCKS]!;
    act(() => {
      editor.view.dispatch(editor.state.tr.insertText("\n  B --> C", endOfCode(editor, "graph TD")));
    });
    expect(diagrams(mermaid)[0]!.textContent).toBe(mermaidFence(DIAGRAM));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, PREVIEW_MS + 50));
    });
    expect(diagrams(mermaid)[0]!.textContent).toBe(mermaidFence(`${DIAGRAM}\n  B --> C`));
  });

  it("mounts a diagram when a block becomes Mermaid, and unmounts it when it stops", async () => {
    const { view, blocks } = await mount("```ts\ngraph LR\n  X --> Y\n```\n");
    expect(view.container.querySelectorAll(".react-renderer").length).toBe(0);
    // Tiptap hands portals to React on a microtask.
    fireEvent.pointerDown(picker(blocks()[0]!));
    await act(async () => {
      fireEvent.change(picker(blocks()[0]!), { target: { value: "mermaid" } });
    });
    expect(diagrams(view.container).map((entry) => entry.textContent)).toEqual([mermaidFence("graph LR\n  X --> Y")]);
    expect(blocks()[0]!.classList.contains("bbmd-code-diagram")).toBe(true);
    await act(async () => {
      fireEvent.change(picker(blocks()[0]!), { target: { value: "typescript" } });
    });
    expect(view.container.querySelectorAll(".react-renderer").length).toBe(0);
    expect(blocks()[0]!.classList.contains("bbmd-code-diagram")).toBe(false);
  });

  it("removes the diagram's React portal when its block is deleted", async () => {
    const { view, editor } = await mount();
    const at = endOfCode(editor, "graph TD");
    const $at = editor.state.doc.resolve(at);
    act(() => {
      editor.view.dispatch(editor.state.tr.delete($at.before(), $at.after()));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(view.container.querySelectorAll(".react-renderer").length).toBe(0);
    expect(diagrams(view.container)).toEqual([]);
  });
});
