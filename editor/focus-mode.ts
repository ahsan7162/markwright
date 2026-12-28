// Focus mode: all but the block with the caret fades. Only on screen, and only while the user is in the text.
// The block, and the lists it is in, get a class; editor.css fades what is beside them.
import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { blockOf } from "./blocks";
import { actionOf } from "./outside-changes";

interface State {
  on: boolean;
  /** The user goes through marked changes, away from the caret: nothing fades until they go on with the text. */
  reading: boolean;
}
const pluginKey = new PluginKey<State>("bbmdFocusMode");
const KEY = "markwright:focus-mode";

export const isFocusMode = (state: EditorState) => pluginKey.getState(state)?.on ?? false;

/** On or off, here and in what is opened from now on. */
export function toggleFocusMode(editor: Editor) {
  const on = !isFocusMode(editor.state);
  try {
    if (on) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    // Only not remembered.
  }
  editor.view.dispatch(editor.state.tr.setMeta(pluginKey, { on, reading: false } satisfies State));
  editor.commands.focus();
}

function isKept(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

/** Where the block with the caret starts. Null: nothing fades, as with text selected in more than one. */
function focused(state: EditorState): number | null {
  const { on, reading } = pluginKey.getState(state)!;
  return on && !reading ? blockOf(state.selection) : null;
}

export const FocusMode = Extension.create<{ compact: boolean }>({
  name: "bbmdFocusMode",
  addOptions: () => ({ compact: false }),
  addProseMirrorPlugins() {
    const { compact } = this.options;
    return [
      new Plugin<State>({
        key: pluginKey,
        state: {
          init: () => ({ on: !compact && isKept(), reading: false }),
          apply(tr, { on, reading }) {
            const action = actionOf(tr);
            // To keep or undo one, or to get another, is still going through them.
            return (tr.getMeta(pluginKey) as State | undefined) ?? { on, reading: action ? reading || "go" in action : reading && !tr.selectionSet && !tr.docChanged };
          },
        },
        props: {
          attributes: (state): Record<string, string> => (focused(state) === null ? {} : { class: "bbmd-focus" }),
          decorations(state) {
            const at = focused(state);
            if (at === null) return null;
            const $at = state.doc.resolve(at);
            const around = Array.from({ length: $at.depth }, (_, i) => Decoration.node($at.before(i + 1), $at.after(i + 1), { class: "bbmd-around" }));
            return DecorationSet.create(state.doc, [...around, Decoration.node(at, at + $at.nodeAfter!.nodeSize, { class: "bbmd-here" })]);
          },
        },
      }),
    ];
  },
});
