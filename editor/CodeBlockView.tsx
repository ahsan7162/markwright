// Code block node view: language picker, copy, and for ```mermaid a live diagram.
// The block itself is plain DOM, so a file with hundreds of code blocks mounts no
// React for them. Only a Mermaid diagram renders React: bb's own chat Markdown
// renderer draws it (same approach as bb-plugin-openui's Diagram), so no Mermaid
// ships in this bundle. Its portal lives in the editor's React tree, so it keeps
// the plugin's context.
import { Markdown } from "@get-bb/plugin-sdk/app";
import type { Editor, NodeViewRenderer, NodeViewRendererProps } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { NodeView, ViewMutationRecord } from "@tiptap/pm/view";
import { ReactRenderer } from "@tiptap/react";

export const LANGUAGES = [
  "bash", "c", "cpp", "csharp", "css", "diff", "dockerfile", "go", "html", "ini", "java", "javascript", "json",
  "kotlin", "markdown", "mermaid", "php", "python", "ruby", "rust", "shell", "sql", "swift", "text", "toml",
  "typescript", "yaml",
];

/** How long typing in a Mermaid block waits before the diagram redraws. */
export const PREVIEW_MS = 300;
const COPIED_MS = 1200;

/** A fence longer than any backtick run in the source keeps it one block. */
export function mermaidFence(source: string): string {
  const longestRun = Math.max(0, ...Array.from(source.matchAll(/`+/g), (match) => match[0].length));
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  return `${fence}mermaid\n${source}\n${fence}`;
}

/** The one React part of a code block. */
export function MermaidPreview(props: { source: string }) {
  return <Markdown content={mermaidFence(props.source)} className="min-w-0 text-sm" />;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

class CodeBlockNodeView implements NodeView {
  readonly dom = element("div", { class: "bbmd-code" });
  readonly contentDOM = element("code");
  private readonly bar = element("div", { class: "bbmd-code-bar", contenteditable: "false" });
  private readonly picker = element("select", { "aria-label": "Code language" });
  private readonly toggle = element("button", { type: "button", class: "bbmd-diagram-edit" });
  private readonly copy = element("button", { type: "button" }, "Copy");
  private readonly pre = element("pre");
  private readonly diagramBox = element("div", { class: "bbmd-diagram", contenteditable: "false" });
  private diagram: ReactRenderer | null = null;
  private pickerFor: string | null = null;
  /** The picker holds just the current language until someone uses it. */
  private listed = false;
  private preview: string;
  private editing: boolean;
  private previewTimer: ReturnType<typeof setTimeout> | null = null;
  private copiedTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  constructor(
    private node: PMNode,
    private readonly editor: Editor,
    private readonly getPos: () => number | undefined,
  ) {
    this.preview = node.textContent;
    this.editing = node.textContent.trim() === "";
    this.pre.append(this.contentDOM);
    this.bar.append(this.picker, this.toggle, this.copy);
    this.dom.append(this.bar, this.pre);
    this.picker.addEventListener("change", () => this.setLanguage(this.picker.value || null));
    // Fill the list before the browser opens it: pointerdown and mousedown come first.
    for (const type of ["pointerdown", "mousedown", "focus"]) this.picker.addEventListener(type, () => this.listLanguages());
    this.toggle.addEventListener("click", () => {
      this.editing = !this.editing;
      this.render();
    });
    this.copy.addEventListener("click", () => this.copySource());
    this.diagramBox.addEventListener("dblclick", () => {
      this.editing = true;
      this.render();
    });
    this.render();
  }

  private get language(): string {
    return this.node.attrs.language ?? "";
  }

  private render() {
    const language = this.language;
    const isMermaid = language === "mermaid";
    if (this.pickerFor !== language) this.fillPicker(language);
    if (language) this.contentDOM.className = `language-${language}`;
    else this.contentDOM.removeAttribute("class");
    this.toggle.hidden = !isMermaid;
    this.toggle.textContent = this.editing ? "Done" : "Edit diagram";
    // Read-only editors always show the source (see editor.css): the class only says a diagram may replace it.
    this.dom.classList.toggle("bbmd-code-diagram", isMermaid && !this.editing);
    const source = this.preview.trim();
    if (isMermaid && source) {
      if (!this.diagram) {
        this.diagram = new ReactRenderer(MermaidPreview, { editor: this.editor, props: { source } });
        this.diagramBox.append(this.diagram.element);
        this.dom.append(this.diagramBox);
      } else this.diagram.updateProps({ source });
    } else if (this.diagram) {
      this.diagram.destroy();
      this.diagram = null;
      this.diagramBox.remove();
    }
  }

  // A long file has hundreds of code blocks. With 29 options each they were a third of
  // the page's elements. In bb, adding or removing any element anywhere restyles the
  // page, and that takes longer the more elements there are.
  private fillPicker(language: string) {
    this.pickerFor = language;
    const have = Array.from(this.picker.options, (option) => option.value);
    // Keep the options whenever the language is among them. Replacing them under a
    // picker that is in use made the browser pick "plain text" when choosing with
    // the arrow keys (0.1.0 did this too).
    const keep = this.listed ? have.length > 1 && have.includes(language) : have.length === 1 && have[0] === language;
    if (!keep) {
      const listed = LANGUAGES.includes(language) || language === "" ? LANGUAGES : [language, ...LANGUAGES];
      const options = this.listed ? ["", ...listed] : [language];
      this.picker.replaceChildren(...options.map((option) => element("option", { value: option }, option || "plain text")));
    }
    this.picker.value = language;
  }

  private listLanguages() {
    if (this.listed) return;
    this.listed = true;
    this.fillPicker(this.language);
  }

  private setLanguage(language: string | null) {
    this.editor.commands.command(({ tr }) => {
      const pos = this.getPos();
      if (typeof pos !== "number") return false;
      tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, language });
      return true;
    });
  }

  private copySource() {
    const source = this.node.textContent;
    void navigator.clipboard?.writeText(source).then(() => {
      if (this.destroyed) return;
      this.copy.textContent = "Copied";
      if (this.copiedTimer) clearTimeout(this.copiedTimer);
      this.copiedTimer = setTimeout(() => {
        this.copiedTimer = null;
        this.copy.textContent = "Copy";
      }, COPIED_MS);
    });
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    const before = this.node;
    this.node = node;
    if (node.textContent !== before.textContent) {
      if (this.previewTimer) clearTimeout(this.previewTimer);
      this.previewTimer = null;
      if (this.language === "mermaid") {
        this.previewTimer = setTimeout(() => {
          this.previewTimer = null;
          this.preview = this.node.textContent;
          this.render();
        }, PREVIEW_MS);
      } else this.preview = node.textContent;
    }
    if (node.attrs.language !== before.attrs.language) this.render();
    return true;
  }

  // The bar and the diagram are ours; only the code is ProseMirror's.
  stopEvent(event: Event): boolean {
    const target = event.target as globalThis.Node | null;
    return !!target && (this.bar.contains(target) || this.diagramBox.contains(target));
  }

  ignoreMutation(mutation: ViewMutationRecord): boolean {
    if (mutation.type === "selection") return false;
    if (mutation.target === this.contentDOM && mutation.type === "attributes") return true;
    return !this.contentDOM.contains(mutation.target);
  }

  destroy() {
    this.destroyed = true;
    if (this.previewTimer) clearTimeout(this.previewTimer);
    if (this.copiedTimer) clearTimeout(this.copiedTimer);
    this.diagram?.destroy();
    this.diagram = null;
  }
}

export const codeBlockView: NodeViewRenderer = ({ node, editor, getPos }: NodeViewRendererProps) =>
  new CodeBlockNodeView(node, editor, getPos as () => number | undefined);
