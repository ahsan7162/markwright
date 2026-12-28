// An option: the line with the caret shows its Markdown, `## Some **bold** text`, and all else looks finished.
// Only on screen: the signs aren't in the document, so they can't be edited, copied or saved. They are what the
// writer of the file puts around the text of the line, so they are the ones the file gets.
import { Extension, type Editor, type JSONContent } from "@tiptap/core";
import { Fragment, type Mark, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Selection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { codeSpan } from "../fidelity/document";
import { inFileStyle, sameMarks } from "../fidelity/style";
import { isKept, keep } from "./focus-mode";
import { bareLink } from "./markdown-manager";

interface State {
  on: boolean;
  /** The mouse is down, or was just now. Signs that come then would move the text away under it. */
  held: boolean;
  /** Where the text block starts that shows its signs. */
  line: number | null;
}
const pluginKey = new PluginKey<State>("bbmdLineSigns");
const KEY = "markwright:line-signs";
/** After a click: a second one soon after it means the word that is there now. */
export const REVEAL_MS = 300;

export const hasLineSigns = (state: EditorState) => pluginKey.getState(state)?.on ?? false;
export const signedLine = (state: EditorState) => pluginKey.getState(state)?.line ?? null;

/** On or off, here and in what is opened from now on. */
export function toggleLineSigns(editor: Editor) {
  const on = !hasLineSigns(editor.state);
  keep(KEY, on);
  editor.view.dispatch(editor.state.tr.setMeta(pluginKey, { on, held: false }));
  editor.commands.focus();
}

const lineOf = ({ $from, $to }: Selection) => ($from.parent.isTextblock && $from.sameParent($to) ? $from.before() : null);

/** Stands for a piece of the line. What the writer puts around it is signs. */
const PIECE = "\uE000";
/** Of an address: an image can have all of its data in there. */
const LONGEST = 200;
type Write = (block: JSONContent) => string;

// Nodes never change, so their signs never do either.
const known = new WeakMap<PMNode, string[]>();

/** The signs before each piece of `line`, and those after the last. */
export function signsOf(line: PMNode, write: Write): string[] {
  let signs = known.get(line);
  if (signs) return signs;
  const nodes = sameMarks([...line.children]).map((node) => node.toJSON() as JSONContent);
  const addresses = nodes.map((_, at) => bareLink(nodes, at));
  signs = write({
    ...line.toJSON(),
    content: nodes.map(({ type, marks }, at) => ({ type: "text", text: PIECE, marks: marks?.filter((mark) => (mark.type === "link" ? addresses[at] === null : mark.type !== "code" || type === "text")) })),
  }).split(PIECE);
  if (nodes.length && signs.length !== nodes.length + 1) signs = Array<string>(nodes.length + 1).fill("");
  nodes.forEach((node, at) => {
    if (addresses[at]?.startsWith("<")) [signs![at], signs![at + 1]] = [`${signs![at]}<`, `>${signs![at + 1]}`];
    else if (node.type === "image") signs![at] += write({ type: "paragraph", content: [{ ...node, marks: undefined }] });
    else if (node.type === "hardBreak" && node.attrs?.backslash) signs![at] += "\\";
    else if (node.text?.includes("`") && node.marks?.some((mark) => mark.type === "code")) {
      // As in the codec (../fidelity/document.ts), which writes code with a space at its edge by itself.
      const span = /^\s|\s$/.test(node.text) ? codeSpan(node.text) : write({ type: "paragraph", content: [{ ...node, marks: [{ type: "code" }] }] });
      const around = span.slice(0, (span.length - node.text.length) / 2);
      [signs![at], signs![at + 1]] = [signs![at]!.slice(0, -1) + around, [...around].reverse().join("") + signs![at + 1]!.slice(1)];
    }
  });
  known.set(line, signs);
  return signs;
}

const cssText = (text: string) => JSON.stringify(text);

/** What stands before the text of the block at `at`: `> `, `- [ ] `, `2. `. That of a plain item is where its bullet is. */
function before(doc: PMNode, at: number): { text: string; bullets: Decoration[] } {
  const $at = doc.resolve(at);
  const bullets: Decoration[] = [];
  let text = "";
  for (let depth = 1; depth <= $at.depth; depth += 1) {
    const [node, list] = [$at.node(depth), $at.node(depth - 1)];
    if (node.type.name === "blockquote") text += "> ";
    if (!/^(?:list|task)Item$/.test(node.type.name) || $at.index(depth) > 0) continue;
    const { marker, gap, start } = list.attrs;
    text += (list.type.name === "orderedList" ? `${(start ?? 1) + $at.index(depth - 1)}${marker ?? "."}` : (marker ?? "-")) + " ".repeat(gap ?? 1);
    if (node.type.name === "taskItem") text += `[${node.attrs.checked ? "x" : " "}] `;
    else {
      bullets.push(Decoration.node($at.before(depth), $at.after(depth), { class: "bbmd-signed-item", style: `--bbmd-sign: ${cssText(text)}` }));
      text = "";
    }
  }
  return { text, bullets };
}

function draw(state: EditorState, at: number, write: Write): DecorationSet {
  // Same places, with the file's style on what was just made.
  const doc = state.doc.copy(Fragment.from([...inFileStyle(state.doc.children)]));
  const line = doc.nodeAt(at)!;
  const { text, bullets } = before(doc, at);
  const block = (attrs: Record<string, string>) => [...bullets, Decoration.node(at, at + line.nodeSize, attrs)];
  if (line.type.spec.code) {
    const lines = write(line.toJSON()).split("\n");
    return DecorationSet.create(state.doc, block({ class: "bbmd-signed-code", style: `--bbmd-sign: ${cssText(text + lines[0]!)}; --bbmd-sign-end: ${cssText(lines.at(-1)!)}` }));
  }
  const signs = [...signsOf(line, write)];
  let own = text;
  if (line.type.name === "heading") signs[0] = signs[0]!.replace(/^#+ ?/, (sign) => ((own += `${sign.trim()} `), ""));

  const { $from, empty } = state.selection;
  const marks = state.storedMarks ?? $from.marks();
  let pos = at + 1;
  const widgets = signs.flatMap((sign, i) => {
    const [left, right] = [line.maybeChild(i - 1), line.maybeChild(i)];
    const here = pos;
    pos += right?.nodeSize ?? 0;
    if (!sign) return [];
    // The caret is on the side where what is typed goes: `**bold|**` goes on in bold.
    const isOut = empty && here === $from.pos && left?.marks.some((mark) => !marks.some((other) => other.type === mark.type));
    const side = !left || isOut ? -1 : 1;
    const shared: Mark[] = left && right ? left.marks.filter((mark) => mark.isInSet(right.marks)) : [];
    const shown = sign.length > LONGEST ? `${sign.slice(0, LONGEST)}…` : sign;
    const element = () => {
      const span = document.createElement("span");
      span.className = "bbmd-sign";
      span.setAttribute("aria-hidden", "true"); // it is read as bold already
      span.textContent = shown;
      return span;
    };
    return Decoration.widget(here, element, { side, marks: shared, key: `${side} ${shown} ${shared.map(({ type }) => type.name)}`, ignoreSelection: true });
  });
  return DecorationSet.create(state.doc, [...block({ class: "bbmd-signed", "data-bbmd-sign": own }), ...widgets]);
}

export const LineSigns = Extension.create<{ compact: boolean }>({
  name: "bbmdLineSigns",
  addOptions: () => ({ compact: false }),
  addProseMirrorPlugins() {
    if (this.options.compact) return [];
    const { editor } = this;
    const write: Write = (block) => editor.markdown!.serialize({ type: "doc", content: [block] });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let release = () => {};
    const press = (view: EditorView) => {
      release();
      if (!hasLineSigns(view.state)) return;
      const up = () => {
        window.removeEventListener("mouseup", up);
        window.removeEventListener("dragend", up);
        timer = setTimeout(() => view.dispatch(view.state.tr.setMeta(pluginKey, { held: false })), REVEAL_MS);
      };
      window.addEventListener("mouseup", up);
      window.addEventListener("dragend", up);
      release = () => {
        window.removeEventListener("mouseup", up);
        window.removeEventListener("dragend", up);
        clearTimeout(timer);
      };
      // Without the focus no signs are seen (editor.css), and the click would show those of the old line.
      view.dispatch(view.state.tr.setMeta(pluginKey, { held: true, ...(view.hasFocus() ? {} : { line: null }) }));
    };
    return [
      new Plugin<State>({
        key: pluginKey,
        state: {
          init: (_, { selection }) => ({ on: isKept(KEY), held: false, line: isKept(KEY) ? lineOf(selection) : null }),
          apply(tr, old, _, { selection }) {
            const next = { ...old, held: old.held && !tr.docChanged, ...(tr.getMeta(pluginKey) as Partial<State> | undefined) };
            return next.held ? next : { ...next, line: next.on ? lineOf(selection) : null };
          },
        },
        props: {
          decorations(state) {
            const line = signedLine(state);
            return line === null ? null : draw(state, line, write);
          },
          handleDOMEvents: { mousedown: (view, event) => void (event.button === 0 && press(view)) },
        },
        view: () => ({ destroy: () => release() }),
      }),
    ];
  },
});
