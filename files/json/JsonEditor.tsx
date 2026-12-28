// A JSON file as a tree, as a table, and as its text. The text is what counts: each edit changes only its own place in
// it, so comments, the order of the keys, long numbers and the way it is written stay.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Writer } from "../../opener/document-session";
import type { EditorProps, FileEditor } from "../editor";
import { merging } from "../kit/merge";
import { readDoc } from "./doc";
import { isBranch, type Edit } from "./edit";
import { atPlace, placeText, stepsOf } from "./path";
import { Source } from "./Source";
import { nodeAt, useJson } from "./state";
import { hasTable, Table } from "./Table";
import { plural, Tree, typeName } from "./Tree";
import "./json.css";

/** After typing. The whole text is read then, so a long one waits for a longer pause. */
const pauseFor = (length: number) => (length > 500_000 ? 1200 : 400);

export const views: FileEditor["views"] = (path, content) => {
  const doc = readDoc(content, path);
  const tree = { value: "tree", label: "Tree" };
  const source = { value: "source", label: "Source" };
  if (doc.lines && hasTable(doc.root)) return [{ value: "table", label: "Table" }, tree, source];
  if (doc.broken) return [source, tree];
  return hasTable(doc.root) ? [tree, { value: "table", label: "Table" }, source] : [tree, source];
};

export function Editor({ text, file, writer, onDirty, view, onView, onChat, onNotice, place }: EditorProps) {
  const json = useJson(text, file.absPath, onDirty, place);
  const { state } = json;
  const { doc } = state;
  /** The view that is drawn. It follows `view` once what was typed is read. */
  const [shown, setShown] = useState(view);
  const inner = useRef<Writer | null>(null);
  const goTo = useRef<((from: number, to: number) => void) | null>(null);
  /** Runs while something typed isn't read yet. */
  const typing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [finding, setFinding] = useState(0);
  /** What the source pane starts with, and a number to make a new one. */
  const start = useRef(text);

  const { take, step: stepBack, apply } = json;
  const settle = useCallback(() => {
    if (typing.current === undefined) return;
    clearTimeout(typing.current);
    typing.current = undefined;
    if (inner.current) take(inner.current.getText());
  }, [take]);
  useEffect(() => () => clearTimeout(typing.current), []);
  const onTyped = () => {
    if (inner.current?.getText() === json.now.current.doc.text) return; // it came from here
    clearTimeout(typing.current);
    typing.current = setTimeout(settle, pauseFor(json.now.current.doc.text.length));
  };

  useLayoutEffect(() => {
    settle();
    start.current = json.now.current.doc.text;
    if (view === "table") {
      // The list around what is selected in the tree.
      for (let node = nodeAt(json.now.current.doc.root, json.now.current.at); node; node = node.parent ?? null) {
        if (node.type !== "array" || !node.children!.length || !node.children!.every(({ type }) => type === "object")) continue;
        json.set({ list: node.offset });
        break;
      }
    }
    setShown(view);
    if (view !== "source") inner.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  /** Puts the caret of the source at what changed. */
  const show = (edit: Edit) => {
    if (!inner.current) return;
    inner.current.applyExternal(json.now.current.doc.text);
    const { splices } = edit;
    const last = splices.at(-1);
    if (!last) return;
    const shift = splices.slice(0, -1).reduce((sum, { insert, remove }) => sum + insert.length - remove, 0);
    const from = last.at + shift;
    // The field has one letter for each line end, and is drawn with the new text after this.
    const plain = (at: number) => json.now.current.doc.text.slice(0, at).replace(/\r\n/g, "\n").length;
    requestAnimationFrame(() => goTo.current?.(plain(from), splices.length === 1 && last.insert.length < 2000 ? plain(from + last.insert.length) : plain(from)));
  };
  const step = (which: "undo" | "redo") => {
    settle();
    const edit = stepBack(which);
    if (edit) show(edit);
  };
  const change = (edit: Edit) => {
    if (apply(edit)) show({ splices: edit.splices.slice(0, 1).map(({ at }) => ({ at, remove: 0, insert: "" })) });
  };

  const live = useRef({ step });
  live.current = { step };
  useEffect(() => {
    const getText = () => (typing.current !== undefined && inner.current ? inner.current.getText() : json.now.current.doc.text);
    const applyExternal = (next: string) => {
      settle();
      if (take(next)) inner.current?.applyExternal(next);
      return true;
    };
    const own: Writer = {
      getText,
      applyExternal,
      saved: () => {},
      undo: () => live.current.step("undo"),
      command: (command) => {
        if (command !== "find") return;
        if (inner.current) inner.current.command?.(command);
        else setFinding((old) => old + 1);
      },
      goTo: (where) => {
        if (inner.current) return inner.current.goTo?.(where) ?? false;
        const node = atPlace(json.now.current.doc, where);
        if (!node) return false;
        const open = new Set(json.now.current.open);
        for (let up = node.parent; up; up = up.parent) if (isBranch(up)) open.add(up.offset);
        json.set({ at: node.offset, open });
        onView("tree");
        return true;
      },
      merge: merging(getText, applyExternal),
    };
    writer.current = own;
    return () => {
      if (writer.current === own) writer.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [writer]);

  // The window makes its list of views from the text the file had first.
  const [offersTable] = useState(() => views!(file.absPath, text).some(({ value }) => value === "table"));
  const size = useMemo(() => new Blob([doc.text]).size, [doc]);

  const selected = useMemo(() => nodeAt(doc.root, state.at), [doc, state.at]);
  if (shown === "source") {
    return <Source json={json} text={start.current} writer={inner} goTo={goTo} onDirty={onDirty} onTyped={onTyped} onChat={onChat} place={place} settle={settle} change={change} step={step} />;
  }
  if (!doc.root) {
    return (
      <div className="bbmd-json-none">
        <p>{doc.broken ? "Nothing in this file could be read as JSON." : "This file is empty."}</p>
        {doc.broken || doc.lines ? <button type="button" className="bbmd-tool bbmd-lined" onClick={() => onView("source")}>See the source</button> : (
          <div>
            {(["{}", "[]"] as const).map((source) => <button key={source} type="button" className="bbmd-tool bbmd-lined" onClick={() => apply({ splices: [{ at: doc.text.startsWith("\uFEFF") ? 1 : 0, remove: 0, insert: source }] })}>{source === "{}" ? "Start with an object" : "Start with a list"}</button>)}
          </div>
        )}
      </div>
    );
  }
  const broken = doc.broken || !!doc.lines;
  const foot = doc.lines ? <button type="button" title="Each line is a value of its own. They can be changed as text" onClick={() => onView("source")}>Edit in Source</button> : null;
  return (
    <div className="bbmd-pane">
      {doc.broken ? (
        <div role="alert" className="bbmd-json-problems" data-broken="">
          <ul><li><span>{doc.lines ? `${plural(doc.problems.length, "line")} can’t be read as JSON, and ${doc.problems.length === 1 ? "isn’t" : "aren’t"} shown here.` : `This file has ${plural(doc.problems.length, "error")}, so it can only be looked at here. What could be read is shown.`}</span><button type="button" className="bbmd-tool" onClick={() => onView("source")}>See the source</button></li></ul>
        </div>
      ) : null}
      {shown === "table" ? (
        <Table json={json} readOnly={broken} foot={foot} onChat={onChat} onNotice={onNotice} finding={finding} step={step} onTree={(value) => { json.set({ at: value.offset, ...(isBranch(value) ? { open: new Set([...json.now.current.open, value.offset]) } : {}) }); onView("tree"); }} />
      ) : (
        <>
          <Tree json={json} readOnly={broken} onChat={onChat} onNotice={onNotice} finding={finding} step={step} onTable={offersTable ? (list) => { json.set({ at: list.offset }); onView("table"); } : null} />
          <footer className="bbmd-status-bar">
            <span className="bbmd-json-where">{selected ? placeText(doc, stepsOf(selected)) : ""}</span>
            <span className="flex-1" />
            {selected ? <span>{typeName(selected.type)}{isBranch(selected) ? `, ${plural(selected.children!.length, selected.type === "object" ? "key" : "item")}` : selected.type === "string" ? `, ${plural(selected.value.length, "letter")}` : ""}</span> : null}
            {foot}
            <span>{sizeText(size)}</span>
          </footer>
        </>
      )}
    </div>
  );
}

const sizeText = (bytes: number) => (bytes < 1000 ? plural(bytes, "byte") : bytes < 1e6 ? `${(bytes / 1000).toFixed(1)} KB` : `${(bytes / 1e6).toFixed(1)} MB`);
