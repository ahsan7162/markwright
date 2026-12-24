// The user's notes on the open file: the list, and the one message that gives them to an agent.
import { useState } from "react";
import type { Quote } from "../fidelity/quote";
import type { Note, NoteState } from "../notes/store";

/** Longer quotes go to the chat as the place only. */
export const MAX_QUOTE = 20_000;

/** `docs/plan.md:12-14`, as code. */
export const placeText = (path: string, lines: Quote["lines"] = null) => `\`${path}${lines ? `:${[...new Set(lines)].join("-")}` : ""}\``;
export const quoted = (text: string) => text.split("\n").map((line) => (line ? `\n> ${line}` : "\n>")).join("");

/** `quotes`: in the order of the message. Null: the text a note is on has changed since. */
export function notesMessage(path: string, unsaved: boolean, notes: readonly Note[], quotes: readonly { id: number; quote: Quote | null }[]): string {
  let room = MAX_QUOTE;
  const parts = quotes.map(({ id, quote }) => {
    const note = notes.find((one) => one.id === id)!;
    const text = quote?.text ?? note.words.replaceAll("\uFFFC", " ").trim().slice(0, 1000);
    room -= text.length;
    return `**Note ${id}**, ${placeText(path, quote?.lines)}${quote ? "" : " (this text has changed since)"}${room >= 0 || !quote ? quoted(text) : ""}\n\n${note.note}\n\n`;
  });
  const ids = quotes.map(({ id }) => id);
  return `I left ${ids.length === 1 ? "a note" : `${ids.length} notes`} on ${placeText(path)}${unsaved ? " (not saved yet)" : ""}.\n\n${parts.join("")}Mark ${ids.length === 1 ? "it" : "each one"} as done when you have dealt with it: \`bb markwright done ${ids.join(" ")}\`.\n\n`;
}

const STATE_TEXT: Record<NoteState, string> = { new: "New", chat: "In chat", done: "Done" };
const action = "rounded border border-border px-2 py-0.5 hover:bg-state-hover disabled:opacity-50";

export function NoteList(props: {
  notes: readonly Note[];
  /** Why notes can't be sent or gone to now. */
  blocked: string | null;
  onSend(): Promise<void>;
  onGo(id: number): void;
  onMark(id: number, state: NoteState): void;
  onRemove(id: number): void;
  onClose(): void;
}) {
  const [sending, setSending] = useState(false);
  const fresh = props.notes.filter(({ state }) => state === "new").length;
  return (
    <div role="region" aria-label="Notes" className="max-h-[40vh] shrink-0 overflow-auto border-b border-border text-xs">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2">
        <button
          type="button"
          className={action}
          disabled={fresh === 0 || sending || props.blocked !== null}
          title={props.blocked ?? "Put all new notes in the chat box, as one message"}
          onClick={() => {
            setSending(true);
            void props.onSend().finally(() => setSending(false));
          }}
        >
          {fresh === 0 ? "No new notes" : `Put ${fresh} ${fresh === 1 ? "note" : "notes"} in chat`}
        </button>
        <span className="flex-1 text-muted-foreground">{props.blocked}</span>
        <button type="button" className={action} onClick={props.onClose}>
          Close
        </button>
      </div>
      <ul className="m-0 list-none border-t border-border p-0">
        {props.notes.map(({ id, state, note, words }) => (
          <li key={id} className="flex flex-wrap items-start gap-2 border-b border-border px-4 py-2 last:border-b-0">
            <span className={`w-12 shrink-0 ${state === "done" ? "text-muted-foreground" : "font-medium"}`}>{state === "done" ? "✓ " : ""}{STATE_TEXT[state]}</span>
            <div className="min-w-40 flex-1">
              <button type="button" disabled={props.blocked !== null} title={props.blocked ?? "Go to this text"} onClick={() => props.onGo(id)} className="block max-w-full truncate text-left text-muted-foreground enabled:hover:underline">
                {words.replaceAll("\uFFFC", " ").trim().slice(0, 200) || "(no text)"}
              </button>
              <p className="m-0 whitespace-pre-wrap break-words text-sm">{note}</p>
            </div>
            <span className="flex gap-1">
              <button type="button" className={action} title={state === "done" ? "Make it a new note again" : undefined} onClick={() => props.onMark(id, state === "done" ? "new" : "done")}>
                {state === "done" ? "Reopen" : "Done"}
              </button>
              {state === "chat" ? (
                <button type="button" className={action} title="Make it a new note again, to put it in the chat box once more" onClick={() => props.onMark(id, "new")}>
                  Reopen
                </button>
              ) : null}
              <button type="button" className={action} onClick={() => props.onRemove(id)}>
                Remove
              </button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
