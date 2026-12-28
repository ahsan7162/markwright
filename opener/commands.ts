// What Markwright adds to bb's command menu. It is for the document the user was in last, of those on screen.
import type { definePluginApp } from "@get-bb/plugin-sdk/app";
import { useEffect, useRef } from "react";
import type { EditorCommand } from "../editor/RichEditor";

export type Command = EditorCommand | "source" | "save";
export interface Panel {
  can(command: Command): boolean;
  run(command: Command): void;
}

/** The last one is the one the user was in last. */
const panels: { current: Panel }[] = [];
const top = () => panels[panels.length - 1]?.current;

type Shortcut = { key: string; mod: true; alt: true };
const key = (letter: string): Shortcut => ({ key: letter, mod: true, alt: true });
export const COMMANDS: { id: Command; title: string; defaultShortcut?: Shortcut }[] = [
  { id: "source", title: "Switch between rich text and source", defaultShortcut: key("u") },
  { id: "save", title: "Save the document now" },
  { id: "find", title: "Find and replace in the document" },
  { id: "outline", title: "Show or hide the outline", defaultShortcut: key("o") },
  { id: "table", title: "Insert table", defaultShortcut: key("t") },
  { id: "checklist", title: "Insert checklist" },
  { id: "code", title: "Insert code block" },
];

export function registerCommands(app: Parameters<Parameters<typeof definePluginApp>[0]>[0]) {
  for (const { id, ...command } of COMMANDS) app.commands.register({ id, ...command, isAvailable: () => top()?.can(id) ?? false, run: () => top()?.run(id) });
}

/** Take commands while `on`. Call the result when the user goes into this panel. */
export function useCommands(on: boolean, panel: Panel): () => void {
  const own = useRef(panel);
  own.current = panel;
  const leave = () => void (panels.includes(own) && panels.splice(panels.indexOf(own), 1));
  useEffect(() => {
    if (!on) return;
    panels.push(own);
    return leave;
  }, [on]);
  return () => {
    if (!panels.includes(own) || panels[panels.length - 1] === own) return;
    leave();
    panels.push(own);
  };
}
