// The user's notes on the open file: the list, and the one message that gives them to an agent.
import { useState } from "react";
import type { Quote } from "../fidelity/quote";
import { Icon, type IconName } from "../editor/icons";
import type { Note, NoteState } from "../notes/store";
import { Panel } from "./Panel";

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
  return around(path, unsaved, quotes.map(({ id }) => id), parts);
}

/** The same for a file that isn't Markdown. Each note has its place, and what was there when it was written. */
export function fileNotesMessage(path: string, unsaved: boolean, notes: readonly Note[]): string {
  let room = MAX_QUOTE;
  return around(path, unsaved, notes.map(({ id }) => id), notes.map(({ id, place, words, note }) => {
    room -= words.length;
    return `**Note ${id}**${place ? `, ${place}` : ""}${words && room >= 0 ? quoted(words) : ""}\n\n${note}\n\n`;
  }));
}

function around(path: string, unsaved: boolean, ids: readonly number[], parts: readonly string[]): string {
  return `I left ${ids.length === 1 ? "a note" : `${ids.length} notes`} on ${placeText(path)}${unsaved ? " (not saved yet)" : ""}.\n\n${parts.join("")}Mark ${ids.length === 1 ? "it" : "each one"} as done when you have dealt with it: \`bb markwright done ${ids.join(" ")}\`.\n\n`;
}

const STATE_TEXT: Record<NoteState, string> = { new: "New", chat: "In chat", done: "Done" };
const STATE_ICON: Record<NoteState, IconName> = { new: "note", chat: "chat", done: "tick" };

export function NoteList(props: {
  notes: readonly Note[];
  /** Why notes can't be sent or gone to now. */
  blocked: string | null;
  onSend(): Promise<void>;
  onGo?: ((id: number) => void) | undefined;
  onMark(id: number, state: NoteState): void;
  onRemove(id: number): void;
  onClose(): void;
}) {
  const [sending, setSending] = useState(false);
  const fresh = props.notes.filter(({ state }) => state === "new").length;
  const act = (icon: IconName, name: string, title: string, run: () => void) => (
    <button type="button" aria-label={name} title={title} className="bbmd-tool bbmd-square" onClick={run}>
      <Icon name={icon} />
    </button>
  );
  return (
    <Panel
      label="Notes"
      icon="note"
      onClose={props.onClose}
      body={
        <ul className="bbmd-notes">
          {props.notes.map(({ id, state, note, words, place }) => (
            <li key={id} data-state={state}>
              <span className="bbmd-chip">
                <Icon key={state} name={STATE_ICON[state]} className="bbmd-popped" />
                {STATE_TEXT[state]}
              </span>
              <div>
                <button type="button" disabled={props.blocked !== null || !props.onGo} title={props.blocked ?? "Go to this text"} onClick={() => props.onGo?.(id)} className="bbmd-quoted">
                  {place ? <strong>{place} </strong> : null}
                  {words.replaceAll("\uFFFC", " ").trim().slice(0, 200) || (place ? "" : "(no text)")}
                </button>
                <p>{note}</p>
              </div>
              <span className="flex">
                {state === "new" ? null : act("undo", "Reopen", state === "chat" ? "Make it a new note again, to put it in the chat box once more" : "Make it a new note again", () => props.onMark(id, "new"))}
                {state === "done" ? null : act("tick", "Done", "Mark it as done", () => props.onMark(id, "done"))}
                {act("delete", "Remove", "Remove this note", () => props.onRemove(id))}
              </span>
            </li>
          ))}
        </ul>
      }
    >
      <strong>Your notes</strong>
      <span className="bbmd-panel-text">{props.blocked}</span>
      <button
        type="button"
        className="bbmd-tool bbmd-main"
        disabled={fresh === 0 || sending || props.blocked !== null}
        title={props.blocked ?? "Put all new notes in the chat box, as one message"}
        onClick={() => {
          setSending(true);
          void props.onSend().finally(() => setSending(false));
        }}
      >
        <Icon name="send" />
        {fresh === 0 ? "No new notes" : `Put ${fresh} ${fresh === 1 ? "note" : "notes"} in chat`}
      </button>
    </Panel>
  );
}
