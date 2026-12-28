// The document in Tiptap: its nodes, its keys, and what it draws.
import { Editor, Extension } from "@tiptap/core";
import { dropCursor } from "@tiptap/pm/dropcursor";
import { gapCursor } from "@tiptap/pm/gapcursor";
import { history } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import { tableEditing } from "@tiptap/pm/tables";
import type { EditorProps } from "@tiptap/pm/view";
import { Find } from "../../editor/find";
import { bodyOf, type Doc } from "./commands";
import { keys, type Ask } from "./keys";
import { clipboard } from "./paste";
import { readDocument } from "./read";
import { SCHEMA } from "./schema";
import { structure } from "./structure";
import { views } from "./views";
import type { WordFile } from "./word-file";

export interface Opened extends Doc {
  editor: Editor;
  /** As it was read. */
  first: PMNode;
}
export function openEditor(file: WordFile, element: HTMLElement, on: { ask(what: Ask): void; problem(text: string): void; props?: EditorProps }): Opened {
  let opened: Opened | null = null;
  const plugins = Extension.create({
    name: "bbmdDocument",
    addProseMirrorPlugins: () => [...keys(() => opened, on.ask), structure(file), ...views(file), tableEditing(), history({ newGroupDelay: 600 }), dropCursor({ color: "var(--primary)", width: 2 }), gapCursor()],
  });
  const board = clipboard(() => opened!, file, on.problem);
  const editor = new Editor({
    element,
    extensions: [...SCHEMA, plugins, Find],
    enableCoreExtensions: { keymap: false, delete: false, clipboardTextSerializer: false, drop: false, paste: false },
    enableInputRules: false,
    enablePasteRules: false,
    injectCSS: false,
    onBeforeCreate: ({ editor: now }) => void (now.options.content = readDocument(file, now.schema) as never),
    editorProps: { attributes: { class: "bbmd-doc-text", role: "textbox", "aria-multiline": "true", "aria-label": "Document", spellcheck: "true" }, ...board, ...on.props, handleDOMEvents: { ...board.handleDOMEvents, ...on.props?.handleDOMEvents } },
  });
  opened = { editor, file, view: editor.view, first: editor.state.doc };
  editor.commands.setTextSelection(bodyOf(opened.first).first + 1);
  return opened;
}
