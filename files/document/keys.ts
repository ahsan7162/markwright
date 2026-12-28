// The keys of Word and Google Docs.
import { baseKeymap } from "@tiptap/pm/commands";
import { closeHistory, redo, undo } from "@tiptap/pm/history";
import { keymap } from "@tiptap/pm/keymap";
import { Plugin, type Command } from "@tiptap/pm/state";
import { goToNextCell, isInTable } from "@tiptap/pm/tables";
import { backspace, brush, clearFormatting, copyLook, cycleCase, enter, grow, indent, insertBreak, insertText, linkTyped, moveBlocks, paragraphsIn, selectAll, setParagraphs, setRun, setStyle, shownAt, toggleChecks, toggleList, type Copied, type Doc } from "./commands";
import type { RunProps } from "./props";

/** What opens something: it is up to the editor's own parts. */
export type Ask = "link" | "comment" | "note" | "print" | "find";

/** For all documents, as the look of one can go to another. */
let copied: Copied | null = null;

export function toggleRun(doc: Doc, key: "b" | "i" | "strike" | "u" | "superscript" | "subscript") {
  const { run, style } = shownAt(doc.file, doc.view.state);
  /** Off is only said where a style says on. */
  const off = (none: "none" | false) => (now: RunProps) => {
    const base = now.style ? doc.file.styles.char(now.style) : null;
    return { [key]: base?.[key as "b"] || doc.file.styles.look(style).run[key as "b"] ? none : null };
  };
  if (key === "u") return setRun(doc, run.u && run.u !== "none" ? off("none") : { u: "single" });
  if (key === "superscript" || key === "subscript") return setRun(doc, { v: run.v === key ? null : key });
  setRun(doc, run[key] ? off(false) : { [key]: true });
}
const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];
function stepSize(doc: Doc, by: 1 | -1) {
  const base = shownAt(doc.file, doc.view.state).run.size;
  setRun(doc, (run) => {
    const size = run.size ?? base ?? 11;
    return { size: by > 0 ? (SIZES.find((one) => one > size) ?? size + 10) : ([...SIZES].reverse().find((one) => one < size) ?? Math.max(1, size - 1)) };
  });
}

/** `- `, `1. ` and `[] ` at the start of a paragraph begin a list, `# ` makes it a heading, and a space after an address makes a link. ⌘Z brings back what was typed. */
function asTyped(docOf: () => Doc | null): Plugin {
  return new Plugin({
    props: {
      handleTextInput(view, from, to, text) {
        const { $from } = view.state.selection;
        const typed = $from.parent.textBetween(0, $from.parentOffset, " ", " ");
        const start = /^(?:([-*•])|(1[.)])|(\[ ?\])|(#{1,6}))$/.exec(typed);
        const doc = docOf();
        if (text !== " " || from !== to || !doc || $from.parent.type.name !== "paragraph") return false;
        if (!start) {
          if (!/[./]\S+$/.test(typed)) return false;
          view.dispatch(view.state.tr.insertText(" "));
          linkTyped(doc, from);
          return true;
        }
        const heading = start[4] && doc.file.styles.byName(`Heading ${start[4].length}`);
        if (start[4] && !heading) return false;
        const { style, num, lvl } = $from.parent.attrs;
        if (!heading && doc.file.numbering.of(style, num, lvl)) return false; // it is in a list: toggling would take it out
        view.dispatch(view.state.tr.insertText(" "));
        view.dispatch(closeHistory(view.state.tr.delete($from.start(), from + 1)));
        if (heading) setStyle(doc, heading.id);
        else if (start[3]) toggleChecks(doc);
        else toggleList(doc, start[1] ? "bullet" : "number");
        return true;
      },
    },
  });
}

export function keys(docOf: () => Doc | null, ask: (what: Ask) => void): Plugin[] {
  /** A key that does something each time. */
  const does = (run: (doc: Doc) => unknown): Command => () => {
    const doc = docOf();
    if (!doc) return false;
    return run(doc) !== false;
  };
  const align = (value: string) => does((doc) => setParagraphs(doc, () => ({ align: value })));
  const tab = (by: 1 | -1): Command => (state, dispatch, view) => {
    const doc = docOf();
    if (!doc) return false;
    if (isInTable(state)) {
      if (goToNextCell(by)(state, dispatch, view)) return true;
      if (by < 0) return true;
      grow(doc, "below");
      return goToNextCell(1)(doc.view.state, dispatch, view) || true;
    }
    const { selection } = state;
    const list = paragraphsIn(state).some(({ node }) => doc.file.numbering.of(node.attrs.style, node.attrs.num, node.attrs.lvl));
    if (list || !selection.empty || by < 0) indent(doc, by);
    else insertText(doc, "\t");
    return true;
  };
  const headings = Object.fromEntries([1, 2, 3, 4, 5, 6].map((level) => [`Mod-Alt-${level}`, does((doc) => {
    const style = doc.file.styles.byName(`Heading ${level}`);
    return style ? setStyle(doc, style.id) : false;
  })]));
  return [
    asTyped(docOf),
    keymap({
      ...headings,
      "Mod-Alt-0": does((doc) => setStyle(doc, doc.file.styles.normal?.id ?? "")),
      "Mod-b": does((doc) => toggleRun(doc, "b")),
      "Mod-i": does((doc) => toggleRun(doc, "i")),
      "Mod-u": does((doc) => toggleRun(doc, "u")),
      "Mod-Shift-x": does((doc) => toggleRun(doc, "strike")),
      "Mod-.": does((doc) => toggleRun(doc, "superscript")),
      "Mod-,": does((doc) => toggleRun(doc, "subscript")),
      "Mod-Shift-.": does((doc) => stepSize(doc, 1)),
      "Mod-Shift-,": does((doc) => stepSize(doc, -1)),
      "Mod-\\": does(clearFormatting),
      "Mod-Shift-h": does((doc) => setRun(doc, { hl: shownAt(doc.file, doc.view.state).run.hl ? null : "#ffff00" })),
      "Mod-Alt-c": does((doc) => void (copied = copyLook(doc))),
      "Mod-Alt-v": does((doc) => void (copied && brush(doc, copied))),
      "Shift-F3": does(cycleCase),
      "Ctrl-Shift-ArrowUp": does((doc) => moveBlocks(doc, -1)),
      "Ctrl-Shift-ArrowDown": does((doc) => moveBlocks(doc, 1)),
      "Mod-Shift-l": align("left"),
      "Mod-Shift-e": align("center"),
      "Mod-Shift-r": align("right"),
      "Mod-Shift-j": align("justify"),
      "Mod-Shift-7": does((doc) => toggleList(doc, "number")),
      "Mod-Shift-8": does((doc) => toggleList(doc, "bullet")),
      "Mod-Shift-9": does(toggleChecks),
      "Mod-]": does((doc) => indent(doc, 1)),
      "Mod-[": does((doc) => indent(doc, -1)),
      "Mod-k": does(() => ask("link")),
      "Mod-Alt-m": does(() => ask("comment")),
      "Mod-Alt-f": does(() => ask("note")),
      "Mod-p": does(() => ask("print")),
      "Mod-f": does(() => ask("find")),
      "Mod-a": does(selectAll),
      "Mod-Enter": does((doc) => insertBreak(doc, "pageBreak")),
      "Shift-Enter": does((doc) => insertBreak(doc, "br")),
      Enter: does((doc) => {
        const { from, empty } = doc.view.state.selection;
        const done = enter(doc);
        if (done && empty) linkTyped(doc, from);
        return done;
      }),
      Backspace: does(backspace),
      Tab: tab(1),
      "Shift-Tab": tab(-1),
      "Mod-z": undo,
      "Mod-Shift-z": redo,
      "Mod-y": redo,
    }),
    keymap(baseKeymap),
  ];
}
