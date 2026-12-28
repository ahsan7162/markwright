// The bar for find and replace, below the toolbar.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { useEditorState } from "@tiptap/react";
import { Icon } from "./icons";
import { HowToFind } from "../files/kit/bar";
import { nextKey, ruleOf, useNextKeys } from "./query";
import { endFind, find, foundIn, goToMatch, replaceAll, replaceMatch } from "./find";

/** A new one each time the user asks for the bar. `text`: what was selected, to look for. */
export interface Finding {
  replace: boolean;
  text: string;
}

const button = "bbmd-tool";
const square = `${button} bbmd-square`;
const field = "bbmd-field min-w-24 flex-1";

/** Always there, hidden while closed: on a long page, every element added or removed makes bb restyle the whole page. */
export function FindBar({ editor, finding, onFinding }: { editor: Editor; finding: Finding | null; onFinding(finding: Finding | null): void }) {
  const { total, now, fixed } = useEditorState({ editor, selector: ({ editor: e }) => foundIn(e.state) });
  const [text, setText] = useState("");
  const [other, setOther] = useState("");
  const [how, setHow] = useState({ matchCase: false, word: false, pattern: false });
  /** What "Replace all" did, and to what that led: ⌘Z ends it. */
  const [did, setDid] = useState<{ text: string; doc: PMNode } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const open = finding !== null;
  const bar = useRef<HTMLDivElement>(null);
  const bad = useMemo(() => {
    try {
      return ruleOf({ text, ...how }) === undefined;
    } catch {
      return true;
    }
  }, [text, how]);

  useEffect(() => {
    if (!finding || !input.current) return;
    if (finding.text) setText((input.current.value = finding.text));
    input.current.focus();
    input.current.select();
  }, [finding]);
  useEffect(() => {
    setDid(null);
    if (finding) find(editor.view, { text: bad ? "" : text, ...how });
  }, [editor, finding, text, how, bad]);

  const close = () => {
    onFinding(null);
    endFind(editor.view);
  };
  const go = (by: 1 | -1) => {
    setDid(null);
    goToMatch(editor.view, by);
  };
  useNextKeys(bar, open, go);
  const replace = () => {
    setDid(null);
    replaceMatch(editor.view, other);
  };
  const all = () => {
    const { replaced, left } = replaceAll(editor.view, other);
    setDid({ text: `${replaced} replaced${left ? `, ${left} left: change under Source` : ""}`, doc: editor.state.doc });
  };
  /** Not the Enter that ends a word of Chinese or Japanese. */
  const onEnter = (does: (event: KeyboardEvent) => void) => (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    does(event);
  };
  const canReplace = now >= 0 && !fixed;

  return (
    <div
      ref={bar}
      role="search"
      aria-label="Find in this document"
      hidden={!open}
      className="bbmd-find"
      onKeyDown={(event) => {
        const by = nextKey(event);
        if (by) {
          event.preventDefault();
          go(by);
        }
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        close();
      }}
    >
      <div className="flex flex-wrap items-center gap-1">
        <button type="button" className={`${square} bbmd-turns`} aria-expanded={finding?.replace ?? false} title="Show or hide Replace" aria-label="Replace" onClick={() => onFinding({ replace: !finding?.replace, text: "" })}>
          <Icon name="chevron" />
        </button>
        <input ref={input} aria-label="Find" placeholder="Find" spellCheck={false} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onEnter((event) => go(event.shiftKey ? -1 : 1))} className={field} />
        <HowToFind how={how} onHow={setHow} />
        <span className="ml-auto flex items-center gap-1">
          <span aria-live="polite" className="min-w-16 text-center text-xs text-muted-foreground">
            {did?.doc === editor.state.doc ? did.text : !text ? "" : bad ? "Not a pattern" : total ? `${now + 1} of ${total}` : "No results"}
          </span>
          <button type="button" className={square} disabled={!total} title="Previous (⇧Enter, ⇧⌘G)" aria-label="Previous match" onClick={() => go(-1)}>
            <Icon name="up" />
          </button>
          <button type="button" className={square} disabled={!total} title="Next (Enter, ⌘G)" aria-label="Next match" onClick={() => go(1)}>
            <Icon name="down" />
          </button>
          <button type="button" className={square} title="Close (Esc)" aria-label="Close find" onClick={close}>
            <Icon name="close" />
          </button>
        </span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1 pl-8" hidden={!finding?.replace}>
        <input aria-label="Replace with" placeholder="Replace with" spellCheck={false} value={other} onChange={(event) => setOther(event.target.value)} onKeyDown={onEnter(replace)} className={field} />
        <button type="button" className={button} disabled={!canReplace} title={fixed ? "This part is kept as written. Change it under Source." : "Replace this one (Enter)"} onClick={replace}>
          Replace
        </button>
        <button type="button" className={button} disabled={!total} title="⌘Z takes them all back" onClick={all}>
          Replace all
        </button>
      </div>
    </div>
  );
}
