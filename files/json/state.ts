// The text of a JSON file with one history for all views. The text is what counts: the tree and the table are read from it.
import { useEffect, useRef, useState } from "react";
import type { Node } from "jsonc-parser";
import type { Place } from "../../opener/place";
import { Undo } from "../kit/undo";
import { readDoc, type Doc } from "./doc";
import { stepsOf, type Step } from "./path";
import { applyEdit, between, inverse, isBranch, movedBy, valueOf, type Edit } from "./edit";

export interface Json {
  doc: Doc;
  /** Where the lists and objects start that are open in the tree. */
  open: ReadonlySet<number>;
  /** Where the selected value starts. */
  at: number | null;
  /** Where the list starts that is shown as a table. */
  list: number | null;
}

/** So much is open at first that it fills a screen. */
function firstOpen({ root }: Doc): Set<number> {
  const open = new Set<number>();
  if (!root || !isBranch(root)) return open;
  let rows = 0;
  const queue = [root];
  for (let i = 0; i < queue.length && rows < 60; i += 1) {
    const node = queue[i]!;
    if (i && node.children!.length > 40) continue;
    open.add(node.offset);
    rows += node.children!.length;
    for (const item of node.children!.slice(0, 60)) if (isBranch(valueOf(item)) && valueOf(item).children!.length) queue.push(valueOf(item));
  }
  return open;
}

/** Values by their paths, which stand when what is before them changed. */
type Paths = readonly Step[][];
const arePaths = (value: unknown): value is Paths => Array.isArray(value) && value.every((one) => Array.isArray(one));
const PATHS = 150;
function follow(root: Node | undefined, steps: readonly Step[]): Node | null {
  let node = root;
  for (const step of steps) {
    const item = typeof step === "number" ? (node?.type === "array" ? node.children?.[step] : undefined) : node?.type === "object" ? node.children?.find(({ children }) => children?.[0]?.value === step) : undefined;
    if (!item) return null;
    node = valueOf(item);
  }
  return node ?? null;
}

export function useJson(text: string, path: string, onDirty: () => void, place: Place) {
  const [state, setState] = useState<Json>(() => {
    const doc = readDoc(text, path);
    const at = follow(doc.root, place.was("at", arePaths)?.[0] ?? []);
    const open = place.was("open", arePaths)?.flatMap((steps) => follow(doc.root, steps)?.offset ?? []);
    return { doc, open: open ? new Set(open) : firstOpen(doc), at: (at ?? doc.root)?.offset ?? null, list: null };
  });
  // Once the user stops: each path is read from the tree.
  useEffect(() => {
    const timer = setTimeout(() => {
      const { doc, at, open } = state;
      const steps = (offset: number | null) => {
        const node = nodeAt(doc.root, offset);
        return node ? [stepsOf(node)] : [];
      };
      place.keep({ at: steps(at), open: open.size > PATHS ? undefined : [...open].flatMap(steps) });
    }, 500);
    return () => clearTimeout(timer);
  }, [state, place]);
  const now = useRef(state);
  /** What takes each step back. A text for each would be the whole file. */
  const [history] = useState(() => new Undo<Edit>());
  const set = (next: Partial<Json>) => setState((now.current = { ...now.current, ...next }));

  const show = (edit: Edit, text: string) => {
    const doc = readDoc(text, path);
    const { open, at, list } = now.current;
    const moved = movedBy(edit);
    const still = new Set<number>();
    for (const offset of open) {
      const to = moved(offset);
      if (to !== null) still.add(to);
    }
    if (doc.root && !open.size) for (const offset of firstOpen(doc)) still.add(offset);
    const selected = edit.select ?? (at === null ? null : moved(at));
    set({ doc, open: still, at: selected ?? doc.root?.offset ?? null, list: list === null ? null : moved(list) });
  };

  return {
    state,
    now,
    history,
    set,
    /** False: nothing changed, or it would have broken the file. */
    apply(edit: Edit): boolean {
      const { doc } = now.current;
      if (!edit.splices.length) return false;
      const text = applyEdit(doc.text, edit);
      if (!doc.broken && readDoc(text, path).broken) return false;
      history.push(inverse(doc.text, edit));
      show(edit, text);
      onDirty();
      return true;
    },
    /** The text was typed or came from elsewhere. */
    take(text: string): boolean {
      const { doc } = now.current;
      if (text === doc.text) return false;
      const edit = between(doc.text, text);
      history.push(inverse(doc.text, edit));
      show(edit, text);
      return true;
    },
    /** What it changed. Null: there was nothing to take back. */
    step(which: "undo" | "redo"): Edit | null {
      const { doc } = now.current;
      const back: Edit = { splices: [] };
      const edit = history[which](back);
      if (!edit) return null;
      Object.assign(back, inverse(doc.text, edit));
      show(edit, applyEdit(doc.text, edit));
      onDirty();
      return edit;
    },
  };
}
export type JsonState = ReturnType<typeof useJson>;

/** The value that starts at `offset`. */
export function nodeAt(root: Node | undefined, offset: number | null): Node | null {
  if (!root || offset === null) return null;
  let node = root;
  for (;;) {
    if (node.offset === offset) return node;
    const { children } = node;
    if (!children?.length) return null;
    let [low, high] = [0, children.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (children[middle]!.offset <= offset) low = middle + 1;
      else high = middle;
    }
    if (!low) return null;
    node = valueOf(children[low - 1]!);
    if (offset < node.offset || offset >= node.offset + node.length) return null;
  }
}
