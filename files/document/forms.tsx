// The small forms over a document: a link, a comment, a footnote, and what a picture shows.
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { NodeSelection } from "@tiptap/pm/state";
import { Icon } from "../../editor/icons";
import { Popup, type At } from "../kit/popup";
import { addComment, addressOf, insertNote, isSafe, linkRange, notesOf, removeLink, setLink, setNote, type Doc } from "./commands";

interface FormProps {
  doc: Doc;
  at: At;
  onClose(): void;
}
const onEnter = (run: () => void) => (event: KeyboardEvent) => {
  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
  event.preventDefault();
  run();
};
function Form({ at, onClose, label, onDone, disabled, children, word }: { at: At; onClose(): void; label: string; onDone(): void; disabled?: boolean; children: ReactNode; word: string }) {
  return (
    <Popup at={at} onClose={onClose} role="dialog" label={label} className="bbmd-doc-form">
      {children}
      <div className="bbmd-doc-form-end">
        <button type="button" className="bbmd-tool" onClick={onClose}>Cancel</button>
        <button type="button" className="bbmd-tool bbmd-main" disabled={disabled} onClick={onDone}>{word}</button>
      </div>
    </Popup>
  );
}

export function LinkForm({ doc, at, onClose }: FormProps) {
  const { state } = doc.view;
  const old = linkRange(state);
  const { from, to } = old ?? state.selection;
  const [text, setText] = useState(() => state.doc.textBetween(from, to));
  const [address, setAddress] = useState(() => (old ? old.mark.attrs.href || `#${old.mark.attrs.anchor}` : (addressOf(text) ?? "")));
  // Over more than one paragraph, only the address can be given.
  const one = state.doc.resolve(from).sameParent(state.doc.resolve(to));
  const href = addressOf(address);
  const done = () => {
    if (!href) return;
    onClose();
    setLink(doc, href, one ? text : state.doc.textBetween(from, to));
  };
  return (
    <Form at={at} onClose={onClose} label="Link" onDone={done} disabled={!href || !one} word={old ? "Change" : "Add"}>
      <label>Address<input autoFocus data-first className="bbmd-field" value={address} placeholder="https://" spellCheck={false} aria-invalid={(address.trim() !== "" && !href) || undefined} onChange={(event) => setAddress(event.target.value)} onKeyDown={onEnter(done)} /></label>
      {one ? <label>Text<input className="bbmd-field" value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onEnter(done)} /></label> : <p>Select text in one paragraph for a link.</p>}
    </Form>
  );
}

export function LinkView({ doc, at, onClose, onOpen, onEdit }: FormProps & { onOpen(href: string): void; onEdit(): void }) {
  const link = linkRange(doc.view.state);
  if (!link) return null;
  const { href, anchor } = link.mark.attrs as { href: string; anchor: string };
  const square = "bbmd-tool bbmd-square";
  return (
    <Popup at={at} quiet onClose={onClose} role="dialog" label="Link" className="bbmd-doc-link-view">
      <span title={href || anchor}>{href || `A place in this document: ${anchor}`}</span>
      {isSafe(href) ? <button type="button" className={square} aria-label="Open the link" title="Open (⌘-click)" onClick={() => { onClose(); onOpen(href); }}><Icon name="open" /></button> : null}
      <button type="button" className={square} aria-label="Change the link" title="Change" onClick={onEdit}><Icon name="edit" /></button>
      <button type="button" className={square} aria-label="Remove the link" title="Remove the link" onClick={() => { onClose(); removeLink(doc); }}><Icon name="close" /></button>
    </Popup>
  );
}

export function CommentForm({ doc, at, onClose, onDone }: FormProps & { onDone(): void }) {
  const [text, setText] = useState("");
  const done = () => {
    if (!text.trim()) return;
    onClose();
    addComment(doc, text.trim());
    onDone();
  };
  return (
    <Form at={at} onClose={onClose} label="Comment" onDone={done} disabled={!text.trim()} word="Comment">
      <textarea autoFocus data-first aria-label="Comment" placeholder="Comment on this text" className="bbmd-field" rows={3} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onEnter(done)} />
    </Form>
  );
}

/** `pos`: of a note that is there. Null: a new one. */
export function NoteForm({ doc, at, onClose, pos }: FormProps & { pos: number | null }) {
  const note = pos === null ? null : (notesOf(doc.view.state).find((one) => one.pos === pos) ?? null);
  const [text, setText] = useState(note?.text ?? "");
  const locked = note !== null && !note.simple;
  const done = () => {
    if (!text.trim()) return;
    onClose();
    if (pos === null) insertNote(doc, text.trim());
    else if (text.trim() !== note?.text) setNote(doc, pos, text.trim());
  };
  const label = note ? `${note.end ? "Endnote" : "Footnote"} ${note.number}` : "Footnote";
  if (locked) return <Popup at={at} onClose={onClose} role="dialog" label={label} className="bbmd-doc-form"><strong>{label}</strong><p className="bbmd-doc-said">{text}</p><p>It has formatting of its own, so it can only be edited in Word.</p></Popup>;
  return (
    <Form at={at} onClose={onClose} label={label} onDone={done} disabled={!text.trim()} word={note ? "Change" : "Add"}>
      <textarea autoFocus data-first aria-label={label} placeholder="Text of the footnote" className="bbmd-field" rows={3} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onEnter(done)} />
    </Form>
  );
}

export function AltForm({ doc, at, onClose }: FormProps) {
  const { selection } = doc.view.state;
  const node = selection instanceof NodeSelection ? selection.node : null;
  const [text, setText] = useState<string>(node?.attrs.alt ?? "");
  if (!node) return null;
  const done = () => {
    const { tr } = doc.view.state;
    tr.setNodeMarkup(selection.from, null, { ...node.attrs, alt: text.trim() }, node.marks);
    doc.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, selection.from)));
    onClose();
  };
  return (
    <Form at={at} onClose={onClose} label="What the picture shows" onDone={done} word="Save">
      <label>What the picture shows, for those who can't see it<textarea autoFocus data-first className="bbmd-field" rows={3} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onEnter(done)} /></label>
    </Form>
  );
}
