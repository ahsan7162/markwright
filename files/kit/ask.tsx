// Asking an agent about a part of a file: a box under the editor for the question. It goes to the chat box, or is kept
// as a note, and all notes go to the chat as one message. ../../opener/MarkdownOpener.tsx does the same for Markdown.
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type { useComposer } from "@get-bb/plugin-sdk/app";
import { Icon } from "../../editor/icons";
import type { NoteState } from "../../notes/store";
import { useNotes } from "../../notes/use-notes";
import { useFoldAway } from "../../opener/Panel";
import { fileNotesMessage, MAX_QUOTE, NoteList, quoted } from "../../opener/Notes";
import { shownPath, type ResolvedFile } from "../../opener/resolve-file";

/** Letters of a quote that a note keeps. */
const KEPT = 4000;

interface Asked {
  place: string;
  text: string;
  /** Too long to be quoted. */
  long: boolean;
}
interface AskOptions {
  file: ResolvedFile | null;
  chatBox: MutableRefObject<ReturnType<typeof useComposer> | null>;
  /** The file doesn't have the last edits, and won't soon. */
  unsaved(): boolean;
  /** Something is in the chat now: the agent will look into the file. */
  onSent?(): void;
  /** Shows a place that `onChat` got. */
  goTo?(place: string): boolean;
  onNotice(text: string | null): void;
}

export function useAsk({ file, chatBox, unsaved, onSent, goTo, onNotice }: AskOptions) {
  const store = useNotes(file);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [listed, setListed] = useState(false);
  const { notes } = store;
  const fresh = notes.filter(({ state }) => state === "new");
  const path = file ? (file.target.kind === "workspace" ? shownPath(file) : file.absPath) : "";
  const failed = (cause: unknown) => onNotice(`Couldn't change the note: ${cause instanceof Error ? cause.message : String(cause)}`);

  const insert = (message: string, focus: boolean): boolean => {
    if (!chatBox.current) {
      onNotice("There is no chat box to put that in.");
      return false;
    }
    try {
      chatBox.current.insert(message, { at: "end", block: true });
      if (focus) chatBox.current.focus();
    } catch (cause) {
      onNotice(`Couldn't put that in the chat: ${cause instanceof Error ? cause.message : String(cause)}`);
      return false;
    }
    onSent?.();
    return true;
  };
  const send = ({ place, text, long }: Asked, question = "") =>
    insert(`${path}${place ? ` (${place})` : ""}${unsaved() ? " (not saved yet)" : ""}${long ? "" : quoted(text)}\n\n${question ? `${question}\n\n` : ""}`, question !== "");
  const keep = ({ place, text, long }: Asked, note: string) =>
    store.add({ note, place, words: long ? "" : text.slice(0, KEPT), before: "", after: "", once: false });
  const sendNotes = async () => {
    const waiting = (await store.read()).filter(({ state }) => state === "new");
    if (waiting.length && insert(fileNotesMessage(path, unsaved(), waiting), true)) await store.mark(waiting.map(({ id }) => id), "chat").catch(failed);
  };

  return {
    /** `long`: the text is not all of it, and only its place goes to the chat. */
    onChat(place: string, text: string, ask: boolean, long = text.length > MAX_QUOTE): boolean {
      const what = { place, text, long };
      if (ask) {
        setAsked(what);
        return true;
      }
      if (!send(what)) return false;
      if (long) onNotice("That is too much to quote, so only its place was put in the chat.");
      return true;
    },
    button: notes.length ? (
      <button type="button" className="bbmd-tool" aria-expanded={listed} title="Your notes on this file, for the agent" onClick={() => setListed(!listed)}>
        <Icon name="note" />
        {fresh.length || notes.length}
        <span className="sr-only">{fresh.length ? "new notes" : "notes"}</span>
      </button>
    ) : null,
    list: listed && notes.length ? (
      <NoteList
        notes={notes}
        blocked={null}
        onSend={sendNotes}
        onGo={goTo && ((id) => onNotice(goTo(notes.find((one) => one.id === id)!.place) ? null : "This place isn't there any more, or this view can't show it."))}
        onMark={(id: number, state: NoteState) => void store.mark([id], state).catch(failed)}
        onRemove={(id) => void store.remove(id).catch(failed)}
        onClose={() => setListed(false)}
      />
    ) : null,
    box: asked ? (
      <AskBox
        key={`${asked.place}\n${asked.text.length}`}
        asked={asked}
        waiting={fresh.length}
        onClose={() => setAsked(null)}
        onKeep={async (note) => {
          await keep(asked, note);
          setAsked(null);
        }}
        onSend={async (question) => {
          if (fresh.length) {
            await keep(asked, question);
            await sendNotes();
          } else if (!send(asked, question)) return;
          setAsked(null);
        }}
      />
    ) : null,
  };
}

function AskBox({ asked, waiting, onClose, onKeep, onSend }: { asked: Asked; waiting: number; onClose(): void; onKeep(note: string): Promise<void>; onSend(question: string): Promise<void> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const from = useRef<Element | null>(null);
  useEffect(() => {
    from.current = document.activeElement;
    field.current!.focus();
  }, []);
  const close = () => {
    onClose();
    if (from.current instanceof HTMLElement) from.current.focus({ preventScroll: true });
  };
  const run = async (what: (text: string) => Promise<void>, then?: () => void) => {
    if (busy || !text.trim()) return;
    setBusy(true);
    try {
      await what(text.trim());
      then?.();
    } catch (cause) {
      setProblem(`Couldn't keep the note: ${cause instanceof Error ? cause.message : String(cause)}`);
      setBusy(false);
    }
  };
  const keepIt = () => void run(onKeep, () => from.current instanceof HTMLElement && from.current.focus({ preventScroll: true }));
  return (
    <form
      ref={useFoldAway<HTMLFormElement>()}
      aria-label="Ask about this"
      className="bbmd-ask"
      onSubmit={(event) => {
        event.preventDefault();
        void run(onSend);
      }}
      onKeyDown={(event) => {
        event.stopPropagation(); // the editor has the same keys
        if (event.key === "Escape") close();
        else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) (event.metaKey || event.ctrlKey) ? void run(onSend) : keepIt();
        else return;
        event.preventDefault();
      }}
    >
      <div className="bbmd-ask-place">
        <Icon name="ask" />
        <strong>{asked.place || "This part"}</strong>
        <span>{asked.long ? "Too much to quote: only the place is sent." : asked.text.trim().slice(0, 200)}</span>
      </div>
      <textarea ref={field} rows={2} aria-label="What the agent should do here" placeholder="What should change here?" value={text} onChange={(event) => setText(event.target.value)} className="bbmd-field" />
      {problem ? <p role="alert">{problem}</p> : null}
      <div className="bbmd-ask-foot">
        <button type="button" className="bbmd-tool" onClick={close}>Cancel</button>
        <button type="button" className="bbmd-tool bbmd-lined" disabled={busy || !text.trim()} title="Keep it here, and send all your notes at once later" onClick={keepIt}>Keep as note <kbd>↵</kbd></button>
        <button type="submit" className="bbmd-tool bbmd-main" disabled={busy || !text.trim()}>{waiting ? `Put in chat with ${waiting} ${waiting === 1 ? "note" : "notes"}` : "Put in chat"} <kbd>⌘↵</kbd></button>
      </div>
    </form>
  );
}
