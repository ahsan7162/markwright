// With the caret in the document, React walked every node of it before each update,
// anywhere on the page. The editor hides that it is editable from that check only.
import { act, cleanup, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef, useState, type MutableRefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hideEditable } from "../editor/hide-editable";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import type { Writer } from "../opener/document-session";

const TEXT = ["# Title", "First paragraph.", "- one\n- two", "Last paragraph."].join("\n\n") + "\n";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("without the property (jsdom)", () => {
  it("does nothing", () => {
    const root = document.createElement("div");
    hideEditable(root)();
    expect(Object.getOwnPropertyDescriptor(root, "contentEditable")).toBeUndefined();
  });
});

describe("with the property (a browser)", () => {
  // jsdom has no contentEditable property: reflect the attribute, like a browser does.
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "contentEditable", {
      configurable: true,
      enumerable: true,
      get(this: HTMLElement) {
        return this.getAttribute("contenteditable") ?? "inherit";
      },
      set(this: HTMLElement, value: string) {
        this.setAttribute("contenteditable", value);
      },
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "contentEditable");
  });

  it('hides only "true", passes writes on, and can be undone', () => {
    const root = document.createElement("div");
    root.contentEditable = "true";
    const undo = hideEditable(root);
    expect(root.contentEditable).toBe("inherit");
    expect(root.getAttribute("contenteditable")).toBe("true"); // the browser still edits it
    root.contentEditable = "false";
    expect(root.getAttribute("contenteditable")).toBe("false");
    expect(root.contentEditable).toBe("false");
    root.contentEditable = "true";
    undo();
    expect(root.contentEditable).toBe("true");
  });

  function mount() {
    const opened = openDocument(TEXT);
    if (!opened.ok) throw new Error("gated");
    const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
    const view = render(<RichEditor text={TEXT} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
    const dom = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
    return { view, dom };
  }

  /** Nodes of `root` that code reads the first child of while `run` runs. */
  function walked(root: HTMLElement, run: () => void): number {
    const real = Object.getOwnPropertyDescriptor(Node.prototype, "firstChild")!;
    let count = 0;
    const spy = vi.spyOn(Node.prototype, "firstChild", "get").mockImplementation(function (this: Node) {
      if (root.contains(this)) count += 1;
      return real.get!.call(this);
    });
    run();
    spy.mockRestore();
    return count;
  }

  it("an update elsewhere on the page never walks the focused document", () => {
    const { dom } = mount();
    let bump = () => {};
    function Other() {
      const [count, setCount] = useState(0);
      bump = () => setCount((value) => value + 1);
      return <span>{count}</span>;
    }
    render(<Other />);
    dom.focus();
    act(() => {
      dom.editor.commands.setTextSelection(4);
    });
    expect(document.activeElement).toBe(dom);
    expect(dom.getAttribute("contenteditable")).toBe("true");
    getSelection()!.collapse(dom.querySelector("p")!.firstChild, 3);

    expect(walked(dom, () => act(() => bump()))).toBe(0);
    // The control: this is what React does when it can see that the root is editable.
    Reflect.deleteProperty(dom, "contentEditable");
    expect(walked(dom, () => act(() => bump()))).toBeGreaterThan(5);
  });

  it("closing the editor takes the override off", () => {
    const { view, dom } = mount();
    expect(Object.getOwnPropertyDescriptor(dom, "contentEditable")).toBeDefined();
    view.unmount();
    expect(Object.getOwnPropertyDescriptor(dom, "contentEditable")).toBeUndefined();
  });
});
