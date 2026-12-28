// Menus and popovers drawn inside the editor's own container (no portals), so
// they stay inside the plugin root and pick up its styles.
import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";
import type { LinkIdea } from "./broken-links";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Editor } from "@tiptap/core";
import type { CatalogItem } from "./catalog";
import { scrollerOf } from "./hold-caret";

export interface Anchor {
  x: number;
  y: number;
}

/** What opens a menu, and where: at the start of a block or after a space. A `:` can also follow a "(" or another emoji. */
const SIGNS = {
  slash: /(?:^|\s)\/([\w-]{0,30})$/,
  emoji: /(?:^|[\s(\uFFFC\p{Emoji_Presentation}\uFE0F\u20E3\u{E007F}]):([\w+-]{0,50})$/u,
};

/** `/query` or `:query` typed before the caret, outside code. */
export function detectTyped(editor: Editor): { kind: keyof typeof SIGNS; from: number; to: number; query: string } | null {
  const { selection } = editor.state;
  if (!selection.empty) return null;
  const $from = selection.$from;
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) return null;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "￼");
  for (const kind of ["slash", "emoji"] as const) {
    const query = SIGNS[kind].exec(before)?.[1];
    if (query !== undefined) return { kind, from: $from.pos - query.length - 1, to: $from.pos, query };
  }
  return null;
}

/** Viewport coordinates of a document position, relative to `container`. */
export function anchorAt(editor: Editor, pos: number, container: HTMLElement | null, below = true): Anchor | null {
  if (!container) return null;
  try {
    const coords = editor.view.coordsAtPos(pos);
    const box = container.getBoundingClientRect();
    return { x: coords.left - box.left, y: (below ? coords.bottom + 6 : coords.top - 6) - box.top };
  } catch {
    return null;
  }
}

/** As in editor.css, and what is between it and its line. */
const MENU_HEIGHT = 326;

/** Whether a menu at this position goes above the line: below it is no room, and above is more. `bar`: what covers the top. */
export function opensUp(editor: Editor, pos: number, bar: HTMLElement | null): boolean {
  const { top, bottom } = editor.view.coordsAtPos(pos);
  const end = Math.min(scrollerOf(editor.view.dom)?.getBoundingClientRect().bottom ?? innerHeight, innerHeight);
  return end - bottom < MENU_HEIGHT && top - (bar?.getBoundingClientRect().bottom ?? 0) > end - bottom;
}

export function floating(anchor: Anchor, above = false): CSSProperties {
  return { position: "absolute", left: Math.max(0, anchor.x), top: anchor.y, zIndex: 30, transform: above ? "translateY(-100%)" : undefined, transformOrigin: above ? "0 0" : undefined };
}

export function CatalogMenu(props: {
  anchor: Anchor;
  above?: boolean;
  items: CatalogItem[];
  index: number;
  onHover(index: number): void;
  onChoose(item: CatalogItem): void;
  query?: string;
  /** Opened by typing, which happens all day. */
  typed?: boolean;
  label: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${props.index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [props.index]);
  const rows: ReactNode[] = [];
  let group: string | null = null;
  props.items.forEach((item, index) => {
    if (item.group !== group) {
      group = item.group;
      rows.push(
        <div key={`g-${group}`} className="bbmd-menu-group" role="presentation">
          {group}
        </div>,
      );
    }
    rows.push(
      <button
        key={`${group}-${item.id}`} // a recent one is in its own group, too
        type="button"
        role="option"
        data-index={index}
        aria-selected={index === props.index}
        className="bbmd-menu-item"
        onMouseMove={() => props.onHover(index)} // not when it opens under a mouse at rest
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => props.onChoose(item)}
      >
        <span aria-hidden className="w-6 text-center text-muted-foreground">
          {item.glyph}
        </span>
        {item.label}
        {item.hint ? <small>{item.hint}</small> : null}
      </button>,
    );
  });
  return (
    <div ref={list} className={`bbmd-menu ${props.typed ? "bbmd-typed" : ""}`} role="listbox" aria-label={props.label} style={{ ...floating(props.anchor, props.above), left: `max(0px, min(${props.anchor.x}px, 100% - 250px))` }}>
      {rows.length ? rows : <div className="px-2 py-1.5 text-muted-foreground">No block matches “{props.query}”. Try “table”, “code” or “list”.</div>}
    </div>
  );
}

export function UrlPrompt(props: {
  anchor: Anchor;
  label: string;
  initial: string;
  placeholder: string;
  validate(url: string): string | null;
  onSubmit(url: string, label?: string): void;
  onRemove?: () => void;
  onClose(value: string): void;
  suggest?(typed: string): Promise<LinkIdea[]>;
  /** It goes on from a typed `[words](`, so `)` ends it. */
  typed?: boolean;
}) {
  const [value, setValue] = useState(props.initial);
  const [ideas, setIdeas] = useState<LinkIdea[]>([]);
  const [index, setIndex] = useState(-1);
  const { suggest } = props;
  const latestSuggest = useRef(suggest);
  latestSuggest.current = suggest;
  useEffect(() => {
    if (value && value === props.initial) return; // a link that is there already
    let cancelled = false;
    const timer = setTimeout(() => {
      void latestSuggest.current?.(value.trim()).then((found) => {
        if (cancelled) return;
        setIdeas(found);
        setIndex(-1);
      });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [value, props.initial]);
  const apply = (url: string, label?: string) => {
    const problem = props.validate(url);
    if (problem) setError(problem);
    else props.onSubmit(url, label);
  };
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  return (
    <form
      className="bbmd-menu flex flex-wrap items-center gap-2"
      style={{ ...floating(props.anchor), minWidth: 320 }}
      onSubmit={(event) => {
        event.preventDefault();
        const idea = ideas[index];
        if (idea) apply(idea.href, idea.label);
        else apply(value.trim());
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          props.onClose(value);
        } else if (ideas.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
          event.preventDefault();
          setIndex(event.key === "ArrowDown" ? (index + 1) % ideas.length : (Math.max(index, 0) + ideas.length - 1) % ideas.length);
        } else if (event.key === "Tab" && !event.shiftKey && ideas[index]) {
          event.preventDefault(); // to go on with `#heading`, say
          setValue(ideas[index].href);
        }
      }}
    >
      <label className="sr-only" htmlFor="bbmd-url">
        {props.label}
      </label>
      <input
        id="bbmd-url"
        ref={input}
        value={value}
        placeholder={props.placeholder}
        {...(suggest ? { role: "combobox", autoComplete: "off", "aria-autocomplete": "list" as const, "aria-expanded": ideas.length > 0, "aria-controls": "bbmd-link-ideas", "aria-activedescendant": ideas[index] ? `bbmd-idea-${index}` : undefined } : {})}
        onChange={(event) => {
          const next = event.target.value;
          if (props.typed && next.endsWith(")") && next.split(")").length > next.split("(").length) return apply(next.slice(0, -1).trim());
          setValue(next);
          setError(null);
        }}
        className="min-w-0 flex-1 rounded border border-border bg-transparent px-2 py-1 text-sm outline-none focus:border-ring"
        aria-invalid={error !== null}
      />
      <button type="submit" className="rounded px-2 py-1 text-sm hover:bg-state-hover">
        Apply
      </button>
      {props.onRemove ? (
        <button type="button" className="rounded px-2 py-1 text-sm text-destructive hover:bg-state-hover" onClick={props.onRemove}>
          Remove
        </button>
      ) : null}
      {error ? (
        <div role="alert" className="absolute left-2 top-full mt-1 rounded bg-card px-2 py-1 text-xs text-destructive shadow">
          {error}
        </div>
      ) : null}
      {ideas.length ? (
        <div id="bbmd-link-ideas" role="listbox" aria-label="Files and headings" className="basis-full">
          {ideas.map((idea, at) => (
            <button
              key={idea.href}
              id={`bbmd-idea-${at}`}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={at === index}
              title={idea.href}
              className="bbmd-menu-item"
              onMouseMove={() => setIndex(at)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => apply(idea.href, idea.label)}
            >
              <span className="truncate">{idea.label}</span>
              {idea.hint ? <small className="truncate">{idea.hint}</small> : null}
            </button>
          ))}
        </div>
      ) : null}
    </form>
  );
}

export function LinkBubble(props: { anchor: Anchor; href: string; onOpen(): void; onEdit(): void; onRemove(): void }) {
  return (
    <div className="bbmd-menu flex items-center gap-1" style={{ ...floating(props.anchor), minWidth: 0 }} onMouseDown={(event) => event.preventDefault()}>
      <span className="max-w-[260px] truncate px-1 text-xs text-muted-foreground" title={props.href}>
        {props.href}
      </span>
      <button type="button" className="rounded px-2 py-0.5 text-xs hover:bg-state-hover" onClick={props.onOpen}>
        Open
      </button>
      <button type="button" className="rounded px-2 py-0.5 text-xs hover:bg-state-hover" onClick={props.onEdit}>
        Edit
      </button>
      <button type="button" className="rounded px-2 py-0.5 text-xs text-destructive hover:bg-state-hover" onClick={props.onRemove}>
        Remove
      </button>
    </div>
  );
}

/** `format` off: only what is for agents. Without `onChat` and `onNote`: only what formats. */
export function SelectionBar(props: { anchor: Anchor; measure(): Anchor | null; editor: Editor; format: boolean; below?: boolean; onLink(): void; onChat?(ask: boolean): Promise<boolean>; onNote?(): void }) {
  const { editor, onChat, onNote } = props;
  const [quoted, setQuoted] = useState(false);
  useEffect(() => {
    if (!quoted) return;
    const timer = setTimeout(() => setQuoted(false), 2000);
    return () => clearTimeout(timer);
  }, [quoted]);
  const [anchor, setAnchor] = useState(props.anchor);
  // Again once the page is laid out: in a table the toolbar has more buttons, maybe a row more.
  useLayoutEffect(() => setAnchor(props.measure() ?? props.anchor), [props.anchor]);
  const button = (label: ReactNode, title: string, active: boolean, run: () => void, className = "") => (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      className={`min-w-7 rounded px-1.5 py-0.5 text-sm hover:bg-state-hover aria-pressed:bg-state-active ${className}`}
      onClick={run}
    >
      {label}
    </button>
  );
  const chat = "rounded px-1.5 py-0.5 text-sm hover:bg-state-hover";
  return (
    <div className="bbmd-menu flex flex-wrap items-center gap-0.5 whitespace-nowrap" style={{ ...floating(anchor, !props.below), left: `max(0px, min(${anchor.x}px, 100% - ${(props.format ? 180 : 10) + (onChat ? 170 : 0) + (onNote ? 75 : 0)}px))`, minWidth: 0 }} onMouseDown={(event) => event.preventDefault()}>
      {props.format ? (
        <>
          {button("B", "Bold (⌘B)", editor.isActive("bold"), () => editor.chain().focus().toggleBold().run(), "font-bold")}
          {button("I", "Italic (⌘I)", editor.isActive("italic"), () => editor.chain().focus().toggleItalic().run(), "italic")}
          {button("S", "Strikethrough (⌘⇧X)", editor.isActive("strike"), () => editor.chain().focus().toggleStrike().run(), "line-through")}
          {button("<>", "Inline code (⌘E)", editor.isActive("code"), () => editor.chain().focus().toggleCode().run(), "font-mono text-xs")}
          {button(<Icon name="Link" aria-hidden className="bbmd-icon" />, "Link (⌘K)", editor.isActive("link"), props.onLink)}
          {button("H", "Highlight (⌘⇧H)", editor.isActive("mark"), () => editor.chain().focus().toggleMark("mark").run(), "bbmd-highlight-button")}
        </>
      ) : null}
      {onChat ? (
        <>
          <button type="button" title="Put this in the chat box, with its lines" className={chat} onClick={() => void onChat(false).then(setQuoted)}>
            <span aria-live="polite">{quoted ? "Added to chat" : "Quote in chat"}</span>
          </button>
          <button type="button" title="Put this in the chat box and type a question" className={chat} onClick={() => void onChat(true)}>
            Ask agent
          </button>
        </>
      ) : null}
      {onNote ? (
        <button type="button" title="Leave a note here, and send all your notes at once later" className={chat} onClick={onNote}>
          Add note
        </button>
      ) : null}
    </div>
  );
}

/** Stays open, with what was typed, until the note is kept. */
export function NoteForm(props: { anchor: Anchor; onSubmit(note: string): Promise<void>; onClose(): void }) {
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => input.current?.focus(), []);
  const submit = async () => {
    if (busy || !note.trim()) return;
    setBusy(true);
    try {
      await props.onSubmit(note.trim());
    } catch (cause) {
      setError(`Couldn't keep the note: ${cause instanceof Error ? cause.message : String(cause)}`);
      setBusy(false);
    }
  };
  return (
    <form
      aria-label="New note"
      className="bbmd-menu"
      style={{ ...floating(props.anchor), left: `max(0px, min(${props.anchor.x}px, 100% - 300px))`, width: 300, maxWidth: "100%" }}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") props.onClose();
        else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void submit();
        else return;
        event.preventDefault();
      }}
    >
      <textarea
        ref={input}
        rows={3}
        aria-label="Note for the agent"
        placeholder="What should change here?"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        className="block w-full resize-y rounded border font-sans border-border bg-transparent px-2 py-1 text-sm outline-none focus:border-ring"
      />
      {error ? <p role="alert" className="px-1 pt-1 text-xs text-destructive">{error}</p> : null}
      <div className="flex justify-end gap-1 pt-1">
        <button type="button" className="rounded px-2 py-0.5 text-sm hover:bg-state-hover" onClick={props.onClose}>
          Cancel
        </button>
        <button type="submit" title="Add note (⌘Enter)" disabled={busy || !note.trim()} className="rounded border border-border px-2 py-0.5 text-sm hover:bg-state-hover disabled:opacity-50">
          Add note
        </button>
      </div>
    </form>
  );
}
