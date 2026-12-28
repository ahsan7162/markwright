// Finds a tool by its name, in every editor. It reads the toolbars and the menus behind them, so an editor doesn't list
// its tools a second time. What is only in a right-click menu comes from `useMoreTools`.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { Icon, type IconName } from "../../editor/icons";
import { wordsAndKeys } from "../../editor/Tips";
import { itemsOf, Popup, type Entry } from "./popup";

export type MoreTools = Set<MutableRefObject<() => Entry[]>>;
export const MoreToolsContext = createContext<MoreTools | null>(null);
/** The tools for what is chosen now, such as those of the right-click menu. Asked for only when the search opens. */
export function useMoreTools(tools: () => Entry[]) {
  const all = useContext(MoreToolsContext);
  const own = useRef(tools);
  own.current = tools;
  useEffect(() => {
    all?.add(own);
    return () => void all?.delete(own);
  }, [all]);
}

export interface Found {
  label: string;
  /** The menu it is in. */
  group: string;
  keys: string | null;
  icon?: IconName;
  on?: boolean;
  disabled: boolean;
  run(): void;
}

function flat(entries: readonly Entry[], group: string): Found[] {
  return entries.flatMap((entry): Found[] => {
    if (!entry || entry === "-") return [];
    if (entry.items) return entry.disabled ? [] : flat(entry.items, group ? `${group} › ${entry.label}` : entry.label);
    return [{ label: entry.label, group, keys: entry.keys ?? null, icon: entry.icon, on: entry.on, disabled: entry.disabled ?? false, run: () => entry.run?.() }];
  });
}

/** All tools in `root`, each once. */
export function toolsIn(root: Element, more: MoreTools): Found[] {
  const found: Found[] = [];
  for (const element of Array.from(root.querySelectorAll<HTMLElement>("[data-tip]"))) {
    if (element.closest("[popover], [data-no-search]")) continue;
    const [label, keys] = wordsAndKeys(element.dataset.tip!);
    const field = element.matches("button") ? null : element.querySelector<HTMLElement>("input, select, button");
    const disabled = (field ?? element).matches(":disabled");
    const items = itemsOf(element);
    if (items && !disabled) found.push(...flat(items, label));
    else found.push({ label, group: "", keys, on: element.getAttribute("aria-pressed") === "true" || undefined, disabled, run: () => (field ? field.focus() : element.click()) });
  }
  for (const one of more) found.push(...flat(one.current(), ""));
  const seen = new Set<string>();
  return found.filter(({ label, group }) => {
    const name = group ? `${label}\n${group}` : label;
    // The same tool in the bar and in the right-click menu.
    if (seen.has(name) || (!group && seen.has(`${label}\n`))) return false;
    seen.add(name);
    seen.add(`${label}\n`);
    return true;
  });
}

// Other programs' names for things.
const ALSO: Record<string, string> = {
  bold: "strong", strikethrough: "cross out", "find and replace": "search", undo: "back", freeze: "pane sticky", "keep rows": "freeze panes",
  totals: "autosum sum", "colour rules": "conditional formatting", "allowed values": "data validation dropdown", picture: "image photo", colour: "color",
  "copy looks": "format painter", looks: "format style", "line or connector": "arrow", present: "slideshow play", chart: "graph plot", link: "hyperlink url",
};
const alsoOf = (name: string) => Object.entries(ALSO).filter(([word]) => name.includes(word)).map(([, more]) => more).join(" ");

/** Best first: those that begin with it, then those with words that begin with each word typed. */
export function search(tools: readonly Found[], text: string): Found[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...tools];
  return tools
    .map((tool, order) => {
      const name = tool.label.toLowerCase();
      const all = ` ${name} ${tool.group.toLowerCase()} ${alsoOf(`${name} ${tool.group.toLowerCase()}`)}`;
      if (!words.every((word) => all.includes(word))) return null;
      const rank = name.startsWith(words.join(" ")) ? 0 : words.every((word) => ` ${name}`.includes(` ${word}`)) ? 1 : words.every((word) => all.includes(` ${word}`)) ? 2 : 3;
      return { tool, rank: rank + (tool.disabled ? 10 : 0), order };
    })
    .filter((one) => one !== null)
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .map(({ tool }) => tool);
}

const LAST_KEY = "bbmd-last-tools";
const lastUsed = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
};
const nameOf = ({ label, group }: Found) => `${label}\n${group}`;

export function Finder({ root, more, at, onClose }: { root: Element; more: MoreTools; at: Element; onClose(): void }) {
  const [tools] = useState(() => {
    const last = lastUsed();
    const all = toolsIn(root, more);
    const place = (tool: Found) => (tool.disabled ? 99 : last.indexOf(nameOf(tool)) + 1 || 9);
    return all.map((tool, i) => ({ tool, i })).sort((a, b) => (place(a.tool) === place(b.tool) ? a.i - b.i : place(a.tool) - place(b.tool))).map(({ tool }) => tool);
  });
  const [text, setText] = useState("");
  const [at_, setAt] = useState(0);
  const shown = useMemo(() => search(tools, text).slice(0, 80), [tools, text]);
  const chosen = Math.min(at_, shown.length - 1);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => void list.current?.children[chosen]?.scrollIntoView?.({ block: "nearest" }), [chosen, shown]); // it can return a promise
  const run = (tool: Found | undefined) => {
    if (!tool || tool.disabled) return;
    try {
      localStorage.setItem(LAST_KEY, JSON.stringify([nameOf(tool), ...lastUsed().filter((name) => name !== nameOf(tool))].slice(0, 5)));
    } catch {
      // It just isn't first the next time.
    }
    onClose();
    setTimeout(() => tool.run()); // when the focus is back in the document
  };
  return (
    <Popup at={at} onClose={onClose} role="dialog" label="Find a tool" className="bbmd-finder">
      <input
        className="bbmd-field"
        role="combobox"
        aria-expanded
        aria-controls="bbmd-finder-list"
        aria-activedescendant={shown.length ? `bbmd-tool-${chosen}` : undefined}
        aria-label="Find a tool"
        placeholder="What do you want to do?"
        spellCheck={false}
        value={text}
        onChange={(event) => { setText(event.target.value); setAt(0); }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") setAt((chosen + (event.key === "ArrowDown" ? 1 : -1) + shown.length) % Math.max(1, shown.length));
          else if (event.key === "Enter") run(shown[chosen]);
          else if (event.key === "Escape") onClose();
          else return;
          event.preventDefault();
        }}
      />
      <div ref={list} id="bbmd-finder-list" role="listbox" aria-label="Tools" className="bbmd-finder-list">
        {shown.map((tool, i) => (
          <div key={nameOf(tool)} id={`bbmd-tool-${i}`} role="option" aria-selected={i === chosen} aria-disabled={tool.disabled || undefined} className="bbmd-popup-item" onPointerMove={() => i !== chosen && setAt(i)} onClick={() => run(tool)}>
            <span aria-hidden className="bbmd-popup-icon">{tool.on ? <Icon name="tick" /> : tool.icon ? <Icon name={tool.icon} /> : null}</span>
            <span className="bbmd-finder-name">{tool.label}{tool.group ? <em>{tool.group}</em> : null}</span>
            {tool.keys ? <small>{tool.keys}</small> : null}
          </div>
        ))}
        {shown.length ? null : <p>No tool is called that. Try another word.</p>}
      </div>
    </Popup>
  );
}
