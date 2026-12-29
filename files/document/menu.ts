// The menu of the right mouse button: what can be done with what is under it.
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { CellSelection, isInTable } from "@tiptap/pm/tables";
import type { Entry } from "../kit/popup";
import { changesIn, clearFormatting, linkRange, moveBlocks, paragraphsIn, removeLink, restartList, settleChanges, type Doc } from "./commands";
import { tableItems } from "./Toolbar";

interface On { ask(what: "link" | "comment"): void; alt(): void; chat(ask: boolean): void }
export function menuAt(doc: Doc, event: MouseEvent, on: On): Entry[] {
  const { view } = doc;
  const place = view.posAtCoords({ left: event.clientX, top: event.clientY });
  const { selection } = view.state;
  const inside = selection.ranges.some(({ $from, $to }) => place && place.pos >= $from.pos && place.pos <= $to.pos);
  if (place && (selection.empty || !inside)) {
    const node = place.inside >= 0 ? view.state.doc.nodeAt(place.inside) : null;
    view.dispatch(view.state.tr.setSelection(node?.isAtom && NodeSelection.isSelectable(node) ? NodeSelection.create(view.state.doc, place.inside) : TextSelection.near(view.state.doc.resolve(place.pos))));
  }
  return itemsFor(doc, on);
}
/** For what is selected. */
export function itemsFor(doc: Doc, on: On): Entry[] {
  const { view, file } = doc;
  const { state } = view;
  const { empty, from, to } = state.selection;
  const picture = state.selection instanceof NodeSelection && state.selection.node.type.name === "image";
  const first = paragraphsIn(state)[0]?.node.attrs;
  const list = first && file.numbering.of(first.style, first.num, first.lvl);
  // Only near here: a long document can have thousands.
  const change = changesIn(state.doc.cut(0, Math.min(state.doc.content.size, to + 1))).reverse().find((one) => one.from <= from && one.to >= to);
  const does = (what: "cut" | "copy") => () => {
    view.focus();
    document.execCommand(what);
  };
  return [
    { label: "Cut", icon: "cut", keys: "⌘X", disabled: empty, run: does("cut") },
    { label: "Copy", keys: "⌘C", icon: "copy", disabled: empty, run: does("copy") },
    "-",
    { label: "Quote in chat", icon: "chat", disabled: empty, run: () => on.chat(false) },
    { label: "Ask agent about this", icon: "ask", disabled: empty, run: () => on.chat(true) },
    "-",
    ...(change ? ([
      { label: "Accept this change", icon: "tick", run: () => settleChanges(doc, true, change) },
      { label: "Reject this change", icon: "close", run: () => settleChanges(doc, false, change) },
      "-",
    ] satisfies Entry[]) : []),
    picture && { label: "Description of the picture…", icon: "text", run: on.alt },
    { label: linkRange(state) ? "Change the link…" : "Link…", icon: "link", keys: "⌘K", run: () => on.ask("link") },
    linkRange(state) && { label: "Remove the link", icon: "close", run: () => removeLink(doc) },
    { label: "Comment…", icon: "comment", keys: "⌘⌥M", disabled: empty || state.selection instanceof CellSelection, run: () => on.ask("comment") },
    list && file.numbering.kind(list.num, list.lvl) === "number" && { label: "Start this list at 1 again", icon: "numbered", run: () => restartList(doc) },
    { label: "Clear formatting", icon: "eraser", keys: "⌘\\", run: () => clearFormatting(doc) },
    "-",
    { label: "Move up", icon: "up", keys: "⌃⇧↑", run: () => moveBlocks(doc, -1) },
    { label: "Move down", icon: "down", keys: "⌃⇧↓", run: () => moveBlocks(doc, 1) },
    ...(isInTable(state) ? (["-", { label: "Table", icon: "table", items: tableItems(doc) }] satisfies Entry[]) : []),
  ];
}
