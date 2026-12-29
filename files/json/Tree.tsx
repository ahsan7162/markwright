// A JSON file as a tree. Only the rows on screen are drawn, and each change goes into the text as a small edit.
import { ruleOf, type Query } from "../../editor/query";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Node } from "jsonc-parser";
import { experimental_copyToClipboard as copyToClipboard, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Icon, type IconName } from "../../editor/icons";
import { Tool } from "../../editor/Tool";
import type { EditorProps } from "../editor";
import { Bar, Divider, FindReplace } from "../kit/bar";
import { useMoreTools } from "../kit/finder";
import { Dialog, Drop, Menu, Popup, type At, type Entry } from "../kit/popup";
import { useRows } from "../kit/rows";
import { readDoc, type Doc } from "./doc";
import { copyOf, existing, fresh, freeKey, insertAt, isBranch, itemOf, keyOf, moveTo, rearrange, setKey, setValue, sortKeys, sourceAs, sourceOf, sourceOfTyped, valueOf, type Edit, type Type } from "./edit";
import { hintOf } from "./looks";
import { find, isPath, jsonPath, jsPath, placeText, stepsOf } from "./path";
import { nodeAt, type JsonState } from "./state";

const ROW = 26;
const STEP = 18;
/** Letters of a text that are drawn. */
const SHOWN = 400;
const TYPES: { type: Type; label: string }[] = [
  { type: "string", label: "Text" },
  { type: "number", label: "Number" },
  { type: "boolean", label: "True or false" },
  { type: "null", label: "Nothing (null)" },
  { type: "object", label: "Object" },
  { type: "array", label: "List" },
];
export const typeName = (type: string) => TYPES.find((one) => one.type === type)?.label ?? type;
export const plural = (count: number, one: string, more = `${one}s`) => `${count.toLocaleString("en")} ${count === 1 ? one : more}`;

interface Row {
  value: Node;
  depth: number;
  /** Among those beside it. */
  index: number;
}

/** The rows that are open. `kept`: only these and what is around them, with all that is open in them. */
function rowsOf(root: Node, open: ReadonlySet<number>, kept: { found: ReadonlySet<Node>; around: ReadonlySet<Node> } | null): Row[] {
  const rows: Row[] = [];
  const add = (value: Node, depth: number, index: number, all: boolean) => {
    rows.push({ value, depth, index });
    const { children } = value;
    if (!children?.length || !isBranch(value)) return;
    const whole = all || kept!.found.has(value);
    if (all || !kept!.around.has(value)) {
      if (!open.has(value.offset)) return;
      for (let i = 0; i < children.length; i += 1) add(valueOf(children[i]!), depth + 1, i, whole);
      return;
    }
    for (let i = 0; i < children.length; i += 1) {
      const inner = valueOf(children[i]!);
      if (kept!.found.has(inner) || kept!.around.has(inner)) add(inner, depth + 1, i, false);
    }
  };
  add(root, 0, 0, kept === null);
  return rows;
}

/** Values whose key or text has these words, or that a path finds. */
function search(root: Node, doc: Doc, query: Query): Node[] | null {
  const rule = ruleOf(query);
  if (!rule) return [];
  if (!query.pattern && isPath(query.text)) return find(root, query.text);
  const has = (text: string) => text.search(rule) >= 0;
  const found: Node[] = [];
  const visit = (item: Node) => {
    const value = valueOf(item);
    const key = keyOf(item);
    if ((key !== null && has(key)) || (!isBranch(value) && has(value.type === "string" ? value.value : sourceOf(doc, value)))) found.push(value);
    if (isBranch(value)) value.children!.forEach(visit);
  };
  visit(root);
  return found;
}

const parentOf = (value: Node): Node | null => itemOf(value).parent ?? null;
const placeOf = (value: Node) => itemOf(value).parent!.children!.indexOf(itemOf(value));

export interface TreeProps {
  json: JsonState;
  readOnly: boolean;
  onChat: EditorProps["onChat"];
  onNotice: EditorProps["onNotice"];
  /** Shows a list of objects as a table. Null: this file has none. */
  onTable: ((list: Node) => void) | null;
  /** A new number opens the search. */
  finding: number;
  step(which: "undo" | "redo"): void;
}

export function Tree({ json, readOnly, onChat, onNotice, onTable, finding, step }: TreeProps) {
  const { state, set, apply } = json;
  const { doc, open, at } = state;
  const root = doc.root!;
  const navigate = useBbNavigate();
  const id = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const selected = nodeAt(root, at);
  const [menu, setMenu] = useState<At | null>(null);
  const [editing, setEditing] = useState<{ value: Node; part: "key" | "value"; text: string } | null>(null);
  const [large, setLarge] = useState<{ value: Node; at: Element; text: string } | null>(null);
  const [sorting, setSorting] = useState<Node | null>(null);
  const [searching, setSearching] = useState({ open: false, focus: 0, only: false, query: { text: "", matchCase: false } as Query });
  const [current, setCurrent] = useState(0);
  const copied = useRef({ text: "", key: "" });

  const found = useMemo(() => (searching.open ? search(root, doc, searching.query) : []), [root, doc, searching.open, searching.query]);
  const kept = useMemo(() => {
    if (!searching.open || !searching.only || !searching.query.text || !found) return null;
    const around = new Set<Node>();
    for (const value of found) for (let up = parentOf(value); up && !around.has(up); up = parentOf(up)) around.add(up);
    return { found: new Set(found), around };
  }, [found, searching.open, searching.only, searching.query.text]);
  const marked = useMemo(() => new Set(searching.open ? found : []), [found, searching.open]);
  const rows = useMemo(() => rowsOf(root, open, kept), [root, open, kept]);
  const list = useRows(scroller, rows.length, ROW);
  const rowOf = (value: Node | null) => (value ? rows.findIndex((row) => row.value === value) : -1);

  // Selecting

  const wants = useRef(false);
  /** Opens all around it, and scrolls to it. */
  const select = useCallback((value: Node) => {
    const { open } = json.now.current;
    const more: number[] = [];
    for (let up = parentOf(value); up; up = parentOf(up)) if (!open.has(up.offset)) more.push(up.offset);
    wants.current = true;
    json.set({ at: value.offset, ...(more.length ? { open: new Set([...open, ...more]) } : {}) });
  }, [json]);
  const { reveal } = list;
  useEffect(() => {
    if (!wants.current) return;
    wants.current = false;
    const row = rows.findIndex(({ value }) => value.offset === at);
    if (row >= 0) reveal(row, true);
  }, [at, rows, reveal]);
  // The table or a problem can have chosen a value that isn't open here.
  useEffect(() => {
    if (selected && selected !== root) select(selected);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (finding) setSearching((old) => ({ ...old, open: true, focus: finding }));
  }, [finding]);

  const go = (by: number) => {
    if (!found?.length) return;
    const next = (current + by + found.length) % found.length;
    setCurrent(next);
    select(found[next]!);
  };

  // Opening

  const turning = useRef<ReturnType<typeof setTimeout>>(undefined);
  const toggle = (value: Node, to = !open.has(value.offset)) => {
    const next = new Set(open);
    if (to) next.add(value.offset);
    else next.delete(value.offset);
    // For a moment the rows below slide to their new place, and those that come fade in.
    const tree = scroller.current!;
    tree.dataset.turning = "";
    clearTimeout(turning.current);
    turning.current = setTimeout(() => delete tree.dataset.turning, 220);
    set({ open: next });
  };
  /** Opens lists and objects in `value` down to `depth`, and closes those below. */
  const openTo = (value: Node, depth: number) => {
    const next = new Set(open);
    const visit = (node: Node, left: number) => {
      if (!isBranch(node)) return;
      if (left > 0) next.add(node.offset);
      else next.delete(node.offset);
      for (const item of node.children!) visit(valueOf(item), left - 1);
    };
    visit(value, depth);
    let shown: Node | null = selected;
    for (let up = shown; up; up = parentOf(up)) if (up !== shown && !next.has(up.offset)) shown = up;
    wants.current = true;
    set({ open: next, at: shown?.offset ?? at });
  };

  // Editing

  const change = (edit: Edit): boolean => {
    if (readOnly) return false;
    const done = apply(edit);
    if (done) wants.current = true;
    return done;
  };
  const focus = () => scroller.current?.focus({ preventScroll: true });
  const startEdit = (value: Node, part: "key" | "value", typed?: string) => {
    if (readOnly && (part === "key" || value.type !== "string")) return;
    if (part === "key") {
      const key = keyOf(itemOf(value));
      if (key !== null) setEditing({ value, part, text: key });
      return;
    }
    if (isBranch(value)) return;
    const text = typed ?? (value.type === "string" ? (value.value as string) : sourceOf(doc, value));
    const row = document.getElementById(`${id}-${value.offset}`);
    if (row && value.type === "string" && typed === undefined && (readOnly || text.length > 120 || text.includes("\n"))) setLarge({ value, at: row.querySelector("[data-part=value]") ?? row, text });
    else setEditing({ value, part, text });
  };
  const finishEdit = (save: boolean) => {
    const done = editing;
    setEditing(null);
    focus();
    if (!done || !save) return;
    if (done.part === "key") {
      if (parentOf(done.value)!.children!.some((item) => item !== itemOf(done.value) && keyOf(item) === done.text)) onNotice(`There is another “${done.text}” in the same object. Most programs only see the last one.`);
      change(setKey(doc, itemOf(done.value), done.text));
    } else change(setValue(doc, done.value, sourceOfTyped(doc, done.text, done.value)));
  };
  /** Where something new goes for the row that is selected: in it, or after it. */
  const beside = (value: Node, where: "before" | "after" | "in"): [parent: Node, index: number] => (where === "in" || !parentOf(value) ? [value, value.children?.length ?? 0] : [parentOf(value)!, placeOf(value) + (where === "after" ? 1 : 0)]);
  const add = (value: Node, where: "before" | "after" | "in", source = '""') => {
    const [parent, index] = beside(value, where);
    if (!isBranch(parent)) return;
    if (!change(insertAt(doc, parent, index, [fresh(doc, source, freeKey(parent, "key"))]))) return;
    const { state } = { state: json.now.current };
    const added = nodeAt(state.doc.root, state.at);
    if (!added) return;
    if (!state.open.has(parentOf(added)!.offset)) select(added);
    if (keyOf(itemOf(added)) !== null) setEditing({ value: added, part: "key", text: keyOf(itemOf(added))! });
    else if (!isBranch(added)) setEditing({ value: added, part: "value", text: "" });
  };
  const duplicate = (value: Node) => {
    const parent = parentOf(value);
    if (!parent) return;
    change(insertAt(doc, parent, placeOf(value) + 1, [existing(doc, value, freeKey(parent, `${keyOf(itemOf(value)) ?? ""} copy`), true)]));
  };
  const remove = (value: Node) => {
    const parent = parentOf(value);
    if (!parent) return;
    const place = placeOf(value);
    const { children } = parent;
    const next = children![place + 1] ?? children![place - 1];
    const edit = rearrange(doc, parent, children!.map((_, i) => i).filter((i) => i !== place));
    if (!change(edit)) return;
    // Its neighbour is next, so that Delete can go on.
    const now = json.now.current;
    if (next) {
      const list = nodeAt(now.doc.root, parent.offset);
      const item = list?.children?.[Math.min(place, list.children.length - 1)];
      if (item) set({ at: valueOf(item).offset });
    } else set({ at: parent.offset });
  };
  const move = (value: Node, by: 1 | -1) => {
    const parent = parentOf(value);
    if (!parent) return;
    const place = placeOf(value) + by;
    if (place >= 0 && place < parent.children!.length) change(moveTo(doc, value, parent, by > 0 ? place + 1 : place));
  };
  const copy = async (text: string, what: string) => {
    if (!(await copyToClipboard({ text }))) onNotice(`Couldn't copy the ${what}.`);
  };
  const copyValue = (value: Node) => {
    const text = value.type === "string" ? (value.value as string) : copyOf(doc, value);
    copied.current = { text, key: keyOf(itemOf(value)) ?? "" };
    void copy(text, "value");
  };
  const paste = (value: Node, text: string, where: "after" | "in") => {
    if (!text || readOnly) return;
    const [parent, index] = beside(value, isBranch(value) ? where : "after");
    if (!isBranch(parent)) return change(setValue(doc, value, sourceOfTyped(doc, text, value)));
    const read = readDoc(text.trim(), "pasted.jsonc");
    const isJson = !read.broken && read.root;
    change(insertAt(doc, parent, index, [fresh(doc, isJson ? text.trim() : JSON.stringify(text), freeKey(parent, (text === copied.current.text && copied.current.key) || "item"))]));
    if (!open.has(parent.offset)) set({ open: new Set([...json.now.current.open, parent.offset]) });
  };
  const pasteFromMenu = (value: Node, where: "after" | "in") => {
    navigator.clipboard.readText().then((text) => paste(value, text, where), () => onNotice("bb doesn't let Markwright read the clipboard. Press ⌘V to paste."));
  };
  const chat = (value: Node, ask: boolean) => onChat(placeText(doc, stepsOf(value)), copyOf(doc, value), ask);

  // The menu

  const entries = (value: Node): Entry[] => {
    const parent = parentOf(value);
    const branch = isBranch(value);
    const table = onTable && value.type === "array" && value.children!.length > 0 && value.children!.every(({ type }) => type === "object");
    const path = stepsOf(value);
    const key = keyOf(itemOf(value));
    const kinds = (where: "before" | "after" | "in"): Entry[] => TYPES.map(({ type, label }) => ({ label, run: () => add(value, where, { string: '""', number: "0", boolean: "true", null: "null", object: "{}", array: "[]" }[type]) }));
    return [
      !readOnly && !branch && { label: "Edit the value", icon: "edit", keys: "Enter", run: () => startEdit(value, "value") },
      !readOnly && key !== null && { label: "Rename the key", keys: "F2", run: () => startEdit(value, "key") },
      !readOnly && { label: "Change its type", items: TYPES.map(({ type, label }) => ({ label, on: value.type === type, run: () => void change(setValue(doc, value, sourceAs(doc, value, type))) })) },
      !readOnly && "-",
      !readOnly && branch && { label: "Add in it", icon: "plus", items: kinds("in") },
      !readOnly && parent && { label: "Add before", icon: "row-above", items: kinds("before") },
      !readOnly && parent && { label: "Add after", icon: "row-below", items: kinds("after") },
      !readOnly && parent && { label: "Duplicate", icon: "duplicate", keys: "⌘D", run: () => duplicate(value) },
      !readOnly && parent && { label: "Move up", icon: "up", keys: "⌥↑", disabled: placeOf(value) === 0, run: () => move(value, -1) },
      !readOnly && parent && { label: "Move down", icon: "down", keys: "⌥↓", disabled: placeOf(value) === parent.children!.length - 1, run: () => move(value, 1) },
      "-",
      branch && { label: "Open all in it", run: () => openTo(value, Infinity) },
      branch && { label: "Close all in it", run: () => openTo(value, 1) },
      table && { label: "Show as a table", icon: "table", run: () => onTable(value) },
      !readOnly && value.type === "object" && { label: "Sort the keys", icon: "sort-down", items: [{ label: "Only here", run: () => void change(sortKeys(doc, value, false)) }, { label: "Here and in all below", run: () => void change(sortKeys(doc, value, true)) }] },
      !readOnly && value.type === "array" && value.children!.length > 1 && { label: "Sort the list…", icon: "sort-down", run: () => setSorting(value) },
      branch && "-",
      { label: "Copy the value", icon: "copy", keys: "⌘C", run: () => copyValue(value) },
      { label: "Copy more", items: [
        { label: "As JSON", run: () => void copy(copyOf(doc, value), "value") },
        key !== null && { label: "The key", run: () => void copy(key, "key") },
        { label: `Path: ${short(jsonPath(path))}`, run: () => void copy(jsonPath(path), "path") },
        { label: `In JavaScript: ${short(jsPath(path)) || "(all)"}`, disabled: !path.length, run: () => void copy(jsPath(path), "path") },
      ] },
      !readOnly && { label: branch ? "Paste into it" : "Paste after it", keys: "⌘V", run: () => pasteFromMenu(value, "in") },
      "-",
      { label: "Quote in the chat", icon: "chat", run: () => void chat(value, false) },
      { label: "Ask the agent about it", icon: "ask", run: () => void chat(value, true) },
      !readOnly && parent && "-",
      !readOnly && parent && { label: "Delete", icon: "delete", keys: "⌫", danger: true, run: () => remove(value) },
    ];
  };

  // Keys

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== scroller.current) return;
    const mod = event.metaKey || event.ctrlKey;
    const value = selected ?? root;
    const row = rowOf(value);
    const branch = isBranch(value);
    const to = (index: number) => {
      const next = rows[Math.max(0, Math.min(rows.length - 1, index))]!;
      set({ at: next.value.offset });
      reveal(Math.max(0, Math.min(rows.length - 1, index)));
    };
    const letter = event.key.toLowerCase();
    if (event.altKey && !mod && (event.key === "ArrowUp" || event.key === "ArrowDown")) move(value, event.key === "ArrowUp" ? -1 : 1);
    else if (event.key === "ArrowDown") to(mod ? rows.length - 1 : row + 1);
    else if (event.key === "ArrowUp") to(mod ? 0 : row - 1);
    else if (event.key === "Home") to(0);
    else if (event.key === "End") to(rows.length - 1);
    else if (event.key === "PageDown") to(row + list.page);
    else if (event.key === "PageUp") to(row - list.page);
    else if (event.key === "ArrowRight") branch && value.children!.length ? (open.has(value.offset) ? to(row + 1) : toggle(value, true)) : undefined;
    else if (event.key === "ArrowLeft") {
      if (branch && open.has(value.offset) && value.children!.length) toggle(value, false);
      else if (parentOf(value)) to(rowOf(parentOf(value)));
    } else if (event.key === "Enter" && mod) add(value, "after");
    else if (event.key === "Enter") branch ? toggle(value) : startEdit(value, "value");
    else if (event.key === "F2") startEdit(value, keyOf(itemOf(value)) === null ? "value" : "key");
    else if (event.key === " ") {
      if (branch) toggle(value);
      else if (value.type === "boolean") change(setValue(doc, value, String(!value.value)));
      else startEdit(value, "value");
    } else if ((event.key === "Delete" || event.key === "Backspace") && !readOnly) remove(value);
    else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) setMenu(document.getElementById(`${id}-${value.offset}`));
    else if (mod && letter === "c") copyValue(value);
    else if (mod && letter === "x" && !readOnly) {
      copyValue(value);
      remove(value);
    } else if (mod && letter === "d") duplicate(value);
    else if (event.key === "*") openTo(value, Infinity);
    else if (event.key.length === 1 && !mod && !event.altKey && !branch && !readOnly) startEdit(value, "value", event.key);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  // Dragging a row to another place

  const [drag, setDrag] = useState<{ value: Node; over: Node; where: "before" | "after" | "in" } | null>(null);
  const startDrag = (event: PointerEvent<HTMLElement>, value: Node) => {
    event.preventDefault();
    event.stopPropagation();
    set({ at: value.offset });
    const box = scroller.current!;
    let frame = 0;
    let [y, last] = [event.clientY, null as typeof drag];
    const look = () => {
      const area = box.getBoundingClientRect();
      const row = Math.max(0, Math.min(rows.length - 1, Math.floor((y - area.top + box.scrollTop - latest.current.top(0)) / ROW)));
      const over = rows[row]!.value;
      const part = ((y - area.top + box.scrollTop - latest.current.top(0)) / ROW) % 1;
      const where = !parentOf(over) || (isBranch(over) && part > 0.3 && (part < 0.7 || open.has(over.offset))) ? "in" : part < 0.5 ? "before" : "after";
      let inside = false;
      for (let up: Node | null = over; up; up = parentOf(up)) inside ||= up === value;
      last = inside || (where === "in" && !isBranch(over)) ? null : { value, over, where };
      setDrag(last);
      const speed = y < area.top + 24 ? y - area.top - 24 : y > area.bottom - 24 ? y - area.bottom + 24 : 0;
      if (speed) box.scrollTop += speed / 2;
      frame = speed ? requestAnimationFrame(look) : 0;
    };
    const moving = (moved: globalThis.PointerEvent) => {
      y = moved.clientY;
      if (!frame) look();
    };
    const end = (done: Event) => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", moving);
      for (const type of ["pointerup", "pointercancel", "keydown"]) window.removeEventListener(type, end, true);
      setDrag(null);
      if (done.type === "keydown") done.stopPropagation();
      if (done.type !== "pointerup" || !last) return;
      const [parent, index] = last.where === "in" ? [last.over, open.has(last.over.offset) ? 0 : last.over.children!.length] : beside(last.over, last.where);
      change(moveTo(doc, value, parent, index));
    };
    window.addEventListener("pointermove", moving);
    for (const type of ["pointerup", "pointercancel", "keydown"]) window.addEventListener(type, end, true);
  };
  const latest = useRef(list);
  latest.current = list;

  const path = useMemo(() => {
    const nodes: Node[] = [];
    for (let up = selected; up; up = parentOf(up)) nodes.unshift(up);
    return nodes;
  }, [selected]);

  useMoreTools(() => (selected ? entries(selected) : []));
  return (
    <div className="bbmd-pane bbmd-json" onKeyDown={(event) => {
      const mod = event.metaKey || event.ctrlKey;
      const letter = event.key.toLowerCase();
      if (mod && letter === "f") setSearching((old) => ({ ...old, open: true, focus: old.focus + 1 }));
      else if ((event.target as Element).matches("input, textarea")) return;
      else if (mod && letter === "z") step(event.shiftKey ? "redo" : "undo");
      else if (event.ctrlKey && letter === "y") step("redo");
      else return;
      event.preventDefault();
      event.stopPropagation();
    }}>
      <Bar label="Tree" end={
        <>
          <Tool icon="search" title="Find, or go to a path (⌘F)" active={searching.open} run={() => setSearching((old) => ({ ...old, open: true, focus: old.focus + 1 }))} />
          <Tool icon="undo" title="Undo (⌘Z)" disabled={!json.history.canUndo} run={() => step("undo")} />
          <Tool icon="redo" title="Redo (⌘⇧Z)" disabled={!json.history.canRedo} run={() => step("redo")} />
        </>
      }>
        <Drop icon="plus" title="Add a value" text={<span className="bbmd-wide">Add</span>} disabled={readOnly || !selected} items={selected ? [
          { label: "In it", icon: "plus", disabled: !isBranch(selected), run: () => add(selected, "in") },
          { label: "Before it", icon: "row-above", disabled: !parentOf(selected), run: () => add(selected, "before") },
          { label: "After it", icon: "row-below", keys: "⌘Enter", disabled: !parentOf(selected), run: () => add(selected, "after") },
        ] : []} />
        <Tool icon="duplicate" title="Duplicate (⌘D)" disabled={readOnly || !selected || !parentOf(selected)} run={() => duplicate(selected!)} />
        <Tool icon="delete" title="Delete" disabled={readOnly || !selected || !parentOf(selected)} run={() => remove(selected!)} />
        <Divider />
        <Drop icon="outline" title="Open and close" text={<span className="bbmd-wide">Levels</span>} items={[
          { label: "Open all", run: () => openTo(root, Infinity) },
          { label: "Close all", run: () => openTo(root, 1) },
          "-",
          ...[2, 3, 4, 5].map((level): Entry => ({ label: `Show ${level} levels`, run: () => openTo(root, level) })),
        ]} />
        <Drop icon="sort-down" title="Sort" disabled={readOnly || !selected || !isBranch(selected)} items={selected && isBranch(selected) ? (selected.type === "object" ? [
          { label: "Sort these keys", run: () => void change(sortKeys(doc, selected, false)) },
          { label: "Sort these keys, and all below", run: () => void change(sortKeys(doc, selected, true)) },
        ] : [{ label: "Sort this list…", disabled: selected.children!.length < 2, run: () => setSorting(selected) }]) : []} />
        <Divider />
        <Tool icon="chat" title="Quote the value in the chat" disabled={!selected} run={() => void chat(selected!, false)} />
        <Tool icon="ask" title="Ask the agent about the value" disabled={!selected} run={() => void chat(selected!, true)} />
      </Bar>
      <FindReplace
        open={searching.open}
        focus={searching.focus}
        placeholder="Words, or a path like $.users[*].name"
        problem={found === null ? "Not a path" : null}
        found={{ total: found?.length ?? 0, at: Math.min(current, Math.max(0, (found?.length ?? 1) - 1)) }}
        extra={
          <>
            <button type="button" className="bbmd-tool" aria-pressed={searching.only} title="Show only what was found, and what it is in" onClick={() => setSearching((old) => ({ ...old, only: !old.only }))}>Only these</button>
            <button type="button" className="bbmd-tool bbmd-square" disabled={!found?.length} title="Copy all that was found, as a list" aria-label="Copy all that was found" onClick={() => void copy(`[\n${found!.map((value) => copyOf(doc, value)).join(",\n")}\n]`, "values")}><Icon name="copy" /></button>
          </>
        }
        onFind={(query) => {
          setSearching((old) => ({ ...old, query }));
          setCurrent(0);
          const [first] = search(root, doc, query) ?? [];
          if (first) select(first);
        }}
        onGo={go}
        onClose={() => {
          setSearching((old) => ({ ...old, open: false }));
          if (selected) select(selected);
          focus();
        }}
      />
      <nav aria-label="Where the value is" className="bbmd-json-path">
        {path.map((value, i) => (
          <span key={value.offset}>
            {i ? <Icon name="chevron" /> : null}
            <button type="button" aria-current={i === path.length - 1 ? "true" : undefined} onClick={() => { select(value); focus(); }}>{i ? (keyOf(itemOf(value)) ?? `[${placeOf(value)}]`) : "$"}</button>
          </span>
        ))}
        <button type="button" className="bbmd-json-copy" title="Copy the path" aria-label="Copy the path" onClick={() => selected && void copy(jsonPath(stepsOf(selected)), "path")}><Icon name="copy" /></button>
      </nav>
      <div
        ref={scroller}
        role="tree"
        tabIndex={0}
        aria-label="JSON"
        aria-activedescendant={selected ? `${id}-${selected.offset}` : undefined}
        className="bbmd-json-tree"
        data-dragging={drag ? "" : undefined}
        onScroll={list.onScroll}
        onKeyDown={onKeyDown}
        onPaste={(event) => {
          if (event.target !== scroller.current || !selected) return;
          event.preventDefault();
          paste(selected, event.clipboardData.getData("text/plain"), "in");
        }}
      >
        <div role="presentation" style={{ height: list.height, position: "relative", minWidth: "fit-content" }}>
          {rows.slice(list.first, list.last).map(({ value, depth, index }, i) => (
            <TreeRow
              key={value.offset}
              id={`${id}-${value.offset}`}
              doc={doc}
              value={value}
              depth={depth}
              index={index}
              top={list.top(list.first + i)}
              open={kept ? kept.around.has(value) || open.has(value.offset) : open.has(value.offset)}
              selected={value === selected}
              found={marked.has(value)}
              drop={drag?.over === value ? drag.where : null}
              readOnly={readOnly}
              editing={editing?.value === value ? editing : null}
              onEditing={(text) => setEditing({ ...editing!, text })}
              onFinish={finishEdit}
              onSelect={() => { set({ at: value.offset }); }}
              onToggle={() => { set({ at: value.offset }); toggle(value); }}
              onEdit={(part) => startEdit(value, part)}
              onSwitch={() => change(setValue(doc, value, String(!value.value)))}
              onLink={(link) => navigate.openUrl(link)}
              onMenu={(at) => { set({ at: value.offset }); setMenu(at); }}
              onDrag={(event) => startDrag(event, value)}
            />
          ))}
        </div>
      </div>
      {menu && selected ? <Menu at={menu} items={entries(selected)} label="This value" onClose={() => setMenu(null)} /> : null}
      {large ? <LargeText readOnly={readOnly} text={large.text} at={large.at} onClose={() => { setLarge(null); focus(); }} onSave={(text) => { setLarge(null); focus(); change(setValue(doc, large.value, sourceOfTyped(doc, text, large.value))); }} /> : null}
      {sorting ? <SortList doc={doc} list={sorting} onClose={() => setSorting(null)} onSort={(order) => { setSorting(null); change(rearrange(doc, sorting, order)); }} /> : null}
    </div>
  );
}

const short = (path: string) => (path.length > 40 ? `…${path.slice(-38)}` : path);
const LOOK: Record<string, IconName> = { object: "json", array: "bullet" };

function TreeRow(props: {
  id: string;
  doc: Doc;
  value: Node;
  depth: number;
  index: number;
  top: number;
  open: boolean;
  selected: boolean;
  found: boolean;
  drop: "before" | "after" | "in" | null;
  readOnly: boolean;
  editing: { part: "key" | "value"; text: string } | null;
  onEditing(text: string): void;
  onFinish(save: boolean): void;
  onSelect(): void;
  onToggle(): void;
  onEdit(part: "key" | "value"): void;
  onSwitch(): void;
  onLink(link: string): void;
  onMenu(at: At): void;
  onDrag(event: PointerEvent<HTMLElement>): void;
}) {
  const { value, depth, doc, editing } = props;
  const key = keyOf(itemOf(value));
  const branch = isBranch(value);
  const count = branch ? value.children!.length : 0;
  const hint = branch ? null : hintOf(value, key);
  const text = value.type === "string" ? (value.value as string).slice(0, SHOWN) : branch ? "" : sourceOf(doc, value).slice(0, SHOWN);
  const field = (label: string) => (
    <input
      autoFocus
      aria-label={label}
      spellCheck={false}
      className="bbmd-json-field"
      style={{ width: `${Math.min(70, Math.max(8, editing!.text.length + 3))}ch` }}
      value={editing!.text}
      onFocus={(event) => (editing!.part === "key" ? event.target.select() : event.target.setSelectionRange(editing!.text.length, editing!.text.length))}
      onChange={(event) => props.onEditing(event.target.value)}
      onBlur={() => props.onFinish(true)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
        event.preventDefault();
        props.onFinish(event.key === "Enter");
      }}
    />
  );
  return (
    <div
      id={props.id}
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={count ? props.open : undefined}
      aria-selected={props.selected}
      className="bbmd-json-row"
      data-found={props.found || undefined}
      data-drop={props.drop ?? undefined}
      style={{ top: props.top, paddingLeft: 26 + depth * STEP, backgroundImage: depth ? undefined : "none", "--bbmd-depth": `${depth * STEP}px` } as never}
      onPointerDown={(event) => event.button !== 1 && !(event.target as Element).closest("input") && props.onSelect()}
      onDoubleClick={(event) => {
        const part = (event.target as Element).closest<HTMLElement>("[data-part]")?.dataset.part;
        if ((event.target as Element).closest("input, button")) return;
        if (part === "key" && key !== null) props.onEdit("key");
        else if (branch) props.onToggle();
        else props.onEdit("value");
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        props.onMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      {!props.readOnly && depth ? <span aria-hidden className="bbmd-json-grip" onPointerDown={props.onDrag}><Icon name="grip" /></span> : null}
      {count ? <button type="button" tabIndex={-1} aria-label={props.open ? "Close" : "Open"} className="bbmd-json-turn" data-open={props.open || undefined} onClick={props.onToggle}><Icon name="chevron" /></button> : <span className="bbmd-json-turn" />}
      {editing?.part === "key" ? field("Key") : depth ? <span data-part="key" className={key === null ? "bbmd-json-index" : "bbmd-json-key"}>{key === null ? props.index : key || "(empty)"}</span> : null}
      {depth ? <span className="bbmd-json-colon">:</span> : null}
      {editing?.part === "value" ? field("Value") : branch ? (
        <span data-part="value" className="bbmd-json-count"><Icon name={LOOK[value.type]!} />{value.type === "object" ? plural(count, "key") : plural(count, "item")}</span>
      ) : (
        <>
          {value.type === "boolean" ? <input type="checkbox" tabIndex={-1} className="bbmd-json-check" aria-label={key ?? "Value"} checked={value.value as boolean} disabled={props.readOnly} onChange={props.onSwitch} /> : null}
          {hint?.color ? <span aria-hidden className="bbmd-json-color" style={{ background: hint.color }} /> : null}
          <span data-part="value" data-type={value.type} className="bbmd-json-value" data-link={hint?.link ? "" : undefined} title={hint?.link ? "⌘-click opens it" : undefined} onClick={(event) => hint?.link && (event.metaKey || event.ctrlKey) && props.onLink(hint.link)}>
            {value.type === "string" ? (text ? text.replace(/\n/g, "⏎") : "(empty)") : text}
          </span>
          {hint?.text ? <span className="bbmd-json-hint">{hint.text}</span> : null}
        </>
      )}
      <button type="button" tabIndex={-1} className="bbmd-json-more" aria-label="More" onClick={(event) => props.onMenu(event.currentTarget)}><Icon name="more" /></button>
    </div>
  );
}

function LargeText(props: { readOnly: boolean; text: string; at: Element; onSave(text: string): void; onClose(): void }) {
  const [text, setText] = useState(props.text);
  return (
    <Popup at={props.at} onClose={() => (props.readOnly ? props.onClose() : props.onSave(text))} role="dialog" label="Text" className="bbmd-json-large">
      <textarea autoFocus aria-label="Text" className="bbmd-field" spellCheck={false} readOnly={props.readOnly} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          event.nativeEvent.stopImmediatePropagation();
          props.onClose();
        } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !props.readOnly) {
          event.preventDefault();
          props.onSave(text);
        }
        event.stopPropagation();
      }} />
      <footer>
        <span>{plural(text.length, "letter")}</span>
        {props.readOnly ? <button type="button" className="bbmd-tool" onClick={props.onClose}>Close</button> : (
          <>
            <button type="button" className="bbmd-tool" onClick={props.onClose}>Cancel</button>
            <button type="button" className="bbmd-tool bbmd-main" onClick={() => props.onSave(text)}>Done</button>
          </>
        )}
      </footer>
    </Popup>
  );
}

const RANK: Record<string, number> = { null: 0, boolean: 1, number: 2, string: 3, array: 4, object: 5 };
let words: Intl.Collator | undefined;
/** From small to large. What isn't there comes last, in both directions. */
export function compareValues(a: Node | undefined, b: Node | undefined, down: boolean): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  const by = RANK[a.type]! - RANK[b.type]! || (a.type === "string" ? (words ??= new Intl.Collator(undefined, { numeric: true })).compare(a.value, b.value) : isBranch(a) ? a.children!.length - b.children!.length : Number(a.value) - Number(b.value));
  return down ? -by : by;
}
/** Of two with the same key it is the last one, as in most programs. */
export function fieldOf(row: Node, key: string): Node | undefined {
  if (row.type !== "object") return undefined;
  const { children } = row;
  for (let i = children!.length - 1; i >= 0; i -= 1) if (keyOf(children![i]!) === key) return valueOf(children![i]!);
  return undefined;
}

function SortList({ list, onSort, onClose }: { doc: Doc; list: Node; onSort(order: number[]): void; onClose(): void }) {
  const values = list.children!;
  const keys = useMemo(() => [...new Set(values.slice(0, 1000).flatMap((value) => (value.type === "object" ? value.children!.map((item) => keyOf(item)!) : [])))], [values]);
  const [key, setKey] = useState(keys[0] ?? "");
  const [down, setDown] = useState(false);
  const sort = () => {
    const by = values.map((value) => (keys.length ? fieldOf(value, key) : value));
    onSort(values.map((_, i) => i).sort((a, b) => compareValues(by[a], by[b], down) || a - b));
  };
  return (
    <Dialog title={`Sort ${plural(values.length, "item")}`} onClose={onClose} onSubmit={sort} actions={
      <>
        <button type="button" className="bbmd-tool bbmd-lined" onClick={onClose}>Cancel</button>
        <button type="submit" className="bbmd-tool bbmd-main">Sort</button>
      </>
    }>
      {keys.length ? <label>By<select className="bbmd-field" value={key} onChange={(event) => setKey(event.target.value)}>{keys.map((one) => <option key={one}>{one}</option>)}</select></label> : null}
      <label>Order<select className="bbmd-field" value={String(down)} onChange={(event) => setDown(event.target.value === "true")}><option value="false">Small to large, A to Z</option><option value="true">Large to small, Z to A</option></select></label>
      <p className="text-muted-foreground">This changes the order in the file. Values that aren't there come last.</p>
    </Dialog>
  );
}
