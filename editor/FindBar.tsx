// The bar for find and replace, below the toolbar.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { useEditorState } from "@tiptap/react";
import { endFind, find, foundIn, goToMatch, replaceAll, replaceMatch } from "./find";

/** A new one each time the user asks for the bar. `text`: what was selected, to look for. */
export interface Finding {
  replace: boolean;
  text: string;
}

const button = "rounded px-1.5 py-0.5 text-sm text-muted-foreground hover:bg-state-hover hover:text-foreground disabled:opacity-40 aria-pressed:bg-state-active aria-pressed:text-foreground";
const field = "h-7 min-w-24 flex-1 rounded border border-border bg-transparent px-2 text-sm";

/** Always there, hidden while closed: on a long page, every element added or removed makes bb restyle the whole page. */
export function FindBar({ editor, finding, onFinding }: { editor: Editor; finding: Finding | null; onFinding(finding: Finding | null): void }) {
  const { total, now, fixed } = useEditorState({ editor, selector: ({ editor: e }) => foundIn(e.state) });
  const [text, setText] = useState("");
  const [other, setOther] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  /** What "Replace all" did, and to what that led: ⌘Z ends it. */
  const [did, setDid] = useState<{ text: string; doc: PMNode } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const open = finding !== null;

  useEffect(() => {
    if (!finding || !input.current) return;
    if (finding.text) setText((input.current.value = finding.text));
    input.current.focus();
    input.current.select();
  }, [finding]);
  useEffect(() => {
    setDid(null);
    if (finding) find(editor.view, { text, matchCase });
  }, [editor, finding, text, matchCase]);

  const close = () => {
    onFinding(null);
    endFind(editor.view);
  };
  const go = (by: 1 | -1) => {
    setDid(null);
    goToMatch(editor.view, by);
  };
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
      role="search"
      aria-label="Find in this document"
      hidden={!open}
      className="border-b border-border px-3 py-1.5"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        close();
      }}
    >
      <div className="flex flex-wrap items-center gap-1">
        <button type="button" className={button} aria-expanded={finding?.replace ?? false} title="Show or hide Replace" aria-label="Replace" onClick={() => onFinding({ replace: !finding?.replace, text: "" })}>
          {finding?.replace ? "▾" : "▸"}
        </button>
        <input ref={input} aria-label="Find" placeholder="Find" spellCheck={false} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onEnter((event) => go(event.shiftKey ? -1 : 1))} className={field} />
        <button type="button" className={button} aria-pressed={matchCase} title="Match case" aria-label="Match case" onClick={() => setMatchCase(!matchCase)}>
          Aa
        </button>
        <span aria-live="polite" className="min-w-16 text-center text-xs text-muted-foreground">
          {did?.doc === editor.state.doc ? did.text : !text ? "" : total ? `${now + 1} of ${total}` : "No results"}
        </span>
        <button type="button" className={button} disabled={!total} title="Previous (⇧Enter)" aria-label="Previous match" onClick={() => go(-1)}>
          ↑
        </button>
        <button type="button" className={button} disabled={!total} title="Next (Enter)" aria-label="Next match" onClick={() => go(1)}>
          ↓
        </button>
        <button type="button" className={button} title="Close (Esc)" aria-label="Close find" onClick={close}>
          ✕
        </button>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1 pl-6" hidden={!finding?.replace}>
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
