// Finds a tool by its name, in every editor: the button and the keys. The list is in FinderList.tsx.
import { createContext, Suspense, useContext, useEffect, useRef, useState, type KeyboardEvent, type MutableRefObject, type ReactNode, type RefObject } from "react";
import { Icon } from "../../editor/icons";
import { later } from "./later";
import type { Entry } from "./popup";

const FinderList = later(() => import("./FinderList").then((module) => module.FinderList));

export type MoreTools = Set<MutableRefObject<() => Entry[]>>;
const MoreToolsContext = createContext<MoreTools | null>(null);
/** The tools that no toolbar has, such as those of the right-click menu for what is chosen. Asked for only when the search opens. */
export function useMoreTools(tools: () => Entry[]) {
  const all = useContext(MoreToolsContext);
  const own = useRef(tools);
  own.current = tools;
  useEffect(() => {
    all?.add(own);
    return () => void all?.delete(own);
  }, [all]);
}

/** For the window around an editor. `root`: all of it. `onKey` says whether the key was for it. */
export function useFinder(root: RefObject<HTMLElement | null>) {
  const [open, setOpen] = useState(false);
  const [more] = useState((): MoreTools => new Set());
  const button = useRef<HTMLButtonElement>(null);
  return {
    onKey(event: KeyboardEvent): boolean {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key !== "/" || (event.target as Element).closest("dialog")) return false;
      event.preventDefault();
      event.stopPropagation();
      setOpen(!open);
      return true;
    },
    button: (
      // The focus stays in the document, so the tool is for what is selected there.
      <button ref={button} type="button" data-no-search className="bbmd-tool bbmd-square" aria-label="Find a tool" aria-expanded={open} title="Find a tool by its name, and see its shortcut (⌘/)" onMouseDown={(event) => event.preventDefault()} onClick={() => setOpen(!open)}>
        <Icon name="command" />
      </button>
    ),
    list: open ? <Suspense><FinderList root={root.current!} more={more} at={button.current!} onClose={() => setOpen(false)} /></Suspense> : null,
    around: (children: ReactNode) => <MoreToolsContext.Provider value={more}>{children}</MoreToolsContext.Provider>,
  };
}
