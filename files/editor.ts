// What an editor for one kind of file is to the window around it (FileOpener.tsx), which loads and saves the file.
import type { ComponentType, MutableRefObject } from "react";
import type { useSdk } from "@get-bb/plugin-sdk/app";
import type { Writer } from "../opener/document-session";
import type { Place } from "../opener/place";
import type { ResolvedFile } from "../opener/resolve-file";

export interface EditorProps {
  /** The file: its text, or base64 for Office files. It is what the editor starts with. A new one makes a new editor. */
  text: string;
  file: ResolvedFile;
  sdk: ReturnType<typeof useSdk>;
  /** Where the user was in this file, to begin there, and to keep it. */
  place: Place;
  /**
   * The editor puts itself here. `getText()` gives the file with all edits, at once, and exactly `text` without any.
   * `applyExternal(text)` shows another version and can keep the place; false asks for a new editor.
   */
  writer: MutableRefObject<Writer | null>;
  /** Call it at each edit. */
  onDirty(): void;
  /** One of `views`. */
  view: string;
  onView(view: string): void;
  /**
   * Put a part of the file in the chat box: `place` says where it is, such as `Sheet1!A1:B4`. `ask`: the user writes what
   * they want of it first. `long`: `text` is not all of it, so only the place is given.
   */
  onChat(place: string, text: string, ask: boolean, long?: boolean): boolean;
  /** Say something above the editor. Null takes it back. */
  onNotice(text: string | null): void;
}

export interface FileEditor {
  /** It throws an error, with the reason for the user, when it can't open the file. bb's own preview is shown then. */
  Editor: ComponentType<EditorProps>;
  /** The file in lines that people can read, to show what changed. Without it, the file is such text. */
  toText?(content: string): string;
  /** Ways to look at this file, the first one first. */
  views?(path: string, content: string): readonly { value: string; label: string }[];
}
