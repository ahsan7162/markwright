// Menus and popovers drawn inside the editor's own container (no portals), so
// they stay inside the plugin root and pick up its styles.
import { experimental_Diff as Diff } from "@get-bb/plugin-sdk/app";
import type { LinkIdea } from "./broken-links";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import type { Editor } from "@tiptap/core";
import type { CatalogItem } from "./catalog";
import { scrollerOf } from "./hold-caret";
import { Icon, ICONS, type IconName } from "./icons";
import { leaveCopy } from "./leave";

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
const MENU_HEIGHT = 366;

/** Whether a menu at this position goes above the line: below it is no room, and above is more. `bar`: what covers the top. */
export function opensUp(editor: Editor, pos: number, bar: HTMLElement | null): boolean {
  const { top, bottom } = editor.view.coordsAtPos(pos);
  const end = Math.min(scrollerOf(editor.view.dom)?.getBoundingClientRect().bottom ?? innerHeight, innerHeight);
  return end - bottom < MENU_HEIGHT && top - (bar?.getBoundingClientRect().bottom ?? 0) > end - bottom;
}

/** The least room between a popover and the edge of the page. */
const EDGE = 8;

/**
 * What goes on a popover: it opens at `anchor`, but moves over so that all of it is on the page, however wide it
 * turns out. When it closes, a copy of it fades out. Not one that came by typing, which happens all day.
 */
export function usePopover<T extends HTMLElement>(anchor: Anchor, { above = false, typed = false } = {}): { ref: RefObject<T | null>; style: CSSProperties } {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const [element, page] = [ref.current!, ref.current!.offsetParent];
    element.style.left = `${Math.max(EDGE, Math.min(anchor.x, (page?.clientWidth ?? Infinity) - element.offsetWidth - EDGE))}px`;
  });
  useLayoutEffect(() => {
    const element = ref.current!;
    return () => {
      // On a long page every element added or removed makes bb restyle the whole page.
      if (typed || element.parentElement?.querySelector(".bbmd-long")) return;
      leaveCopy(element, (still) => [{ opacity: 1 }, still ? { opacity: 0 } : { opacity: 0, scale: 0.97 }], 100);
    };
  }, [typed]);
  return { ref, style: { position: "absolute", top: anchor.y, zIndex: 30, transform: above ? "translateY(-100%)" : undefined, transformOrigin: above ? "0 0" : undefined } };
}

/** The picture of a block, else its letters. */
export const Tile = ({ id, glyph = "" }: { id: string; glyph?: string }) => (
  <span aria-hidden className={`bbmd-tile ${/\p{Emoji_Presentation}|\uFE0F/u.test(glyph) && !(id in ICONS) ? "bbmd-emoji" : ""}`}>
    {id in ICONS ? <Icon name={id as IconName} /> : glyph}
  </span>
);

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
  const { ref: list, style } = usePopover<HTMLDivElement>(props.anchor, props);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${props.index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [props.index]);
  const glider = useRef<HTMLSpanElement>(null);
  const shown = useRef(props.items.length + (props.query ?? ""));
  useLayoutEffect(() => {
    const row = list.current!.querySelector<HTMLElement>(`[data-index="${props.index}"]`);
    const { style: at } = glider.current!;
    // Nothing moves while the user types, or when it opens.
    const now = props.items.length + (props.query ?? "");
    if (now !== shown.current || !at.height) {
      at.transition = "none";
      requestAnimationFrame(() => (at.transition = ""));
    }
    shown.current = now;
    at.opacity = row ? "1" : "0";
    if (row) [at.translate, at.height] = [`0 ${row.offsetTop}px`, `${row.offsetHeight}px`];
  });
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
        className={`bbmd-menu-item ${item.group === "Callouts" ? `bbmd-${item.id}` : ""} ${item.id === "delete" ? "bbmd-danger" : ""}`}
        onMouseMove={() => props.onHover(index)} // not when it opens under a mouse at rest
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => props.onChoose(item)}
      >
        <Tile id={item.id} glyph={item.glyph} />
        {item.label}
        {item.hint ? <small>{item.hint}</small> : null}
      </button>,
    );
  });
  return (
    <div ref={list} className={`bbmd-menu ${props.typed ? "bbmd-typed" : ""}`} role="listbox" aria-label={props.label} style={style}>
      <span ref={glider} aria-hidden className="bbmd-glider" />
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
  const place = usePopover<HTMLFormElement>(props.anchor);
  useEffect(() => input.current?.focus(), []);
  return (
    <form
      ref={place.ref}
      className="bbmd-menu flex flex-wrap items-center gap-2"
      style={{ ...place.style, width: 360 }}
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
        className="bbmd-field min-w-0 flex-1"
        aria-invalid={error !== null}
      />
      <button type="submit" className="bbmd-tool bbmd-main">
        Apply
      </button>
      {props.onRemove ? (
        <button type="button" className="bbmd-tool bbmd-danger" onClick={props.onRemove}>
          Remove
        </button>
      ) : null}
      {error ? (
        <div role="alert" className="basis-full px-1 text-xs text-destructive">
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
  const place = usePopover<HTMLDivElement>(props.anchor);
  return (
    <div ref={place.ref} className="bbmd-menu bbmd-pill" style={place.style} onMouseDown={(event) => event.preventDefault()}>
      <button type="button" title={props.href} aria-label={`Open ${props.href}`} className="bbmd-tool min-w-0" onClick={props.onOpen}>
        <Icon name={/^[a-z][\w+.-]*:/i.test(props.href) ? "web" : props.href.startsWith("#") ? "signs" : "file"} />
        <span className="max-w-[260px] truncate">{props.href}</span>
        <Icon name="open" className="bbmd-go" />
      </button>
      <span aria-hidden className="bbmd-divider" />
      <button type="button" className="bbmd-tool" onClick={props.onEdit}>
        <Icon name="edit" />Edit
      </button>
      <button type="button" className="bbmd-tool bbmd-danger" onClick={props.onRemove}>
        <Icon name="close" />Remove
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
  // Again once the page is laid out: the bar above the text may be higher then.
  useLayoutEffect(() => setAnchor(props.measure() ?? props.anchor), [props.anchor]);
  const place = usePopover<HTMLDivElement>(anchor, { above: !props.below });
  const button = (icon: IconName, title: string, active: boolean, run: () => void) => (
    <button type="button" title={title} aria-label={title} aria-pressed={active} className="bbmd-tool bbmd-square" onClick={run}>
      <Icon name={icon} />
    </button>
  );
  const chain = () => editor.chain().focus();
  return (
    <div ref={place.ref} className="bbmd-menu bbmd-pill" style={place.style} onMouseDown={(event) => event.preventDefault()}>
      {props.format ? (
        <>
          {button("bold", "Bold (⌘B)", editor.isActive("bold"), () => chain().toggleBold().run())}
          {button("italic", "Italic (⌘I)", editor.isActive("italic"), () => chain().toggleItalic().run())}
          {button("strike", "Strikethrough (⌘⇧X)", editor.isActive("strike"), () => chain().toggleStrike().run())}
          {button("inline-code", "Inline code (⌘E)", editor.isActive("code"), () => chain().toggleCode().run())}
          {button("link", "Link (⌘K)", editor.isActive("link"), props.onLink)}
          {button("highlight", "Highlight (⌘⇧H)", editor.isActive("mark"), () => chain().toggleMark("mark").run())}
        </>
      ) : null}
      {props.format && (onChat || onNote) ? <span aria-hidden className="bbmd-divider" /> : null}
      {onChat ? (
        <>
          <button type="button" title="Put this in the chat box, with its lines" className="bbmd-tool" onClick={() => void onChat(false).then(setQuoted)}>
            <Icon key={String(quoted)} name={quoted ? "tick" : "chat"} className={quoted ? "bbmd-popped" : ""} />
            <span aria-live="polite">{quoted ? "Added to chat" : "Quote in chat"}</span>
          </button>
          <button type="button" title="Put this in the chat box and type a question" className="bbmd-tool" onClick={() => void onChat(true)}>
            <Icon name="ask" />Ask agent
          </button>
        </>
      ) : null}
      {onNote ? (
        <button type="button" title="Leave a note here, and send all your notes at once later" className="bbmd-tool" onClick={onNote}>
          <Icon name="note" />Add note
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
  const place = usePopover<HTMLFormElement>(props.anchor);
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
      ref={place.ref}
      aria-label="New note"
      className="bbmd-menu"
      style={{ ...place.style, width: 320 }}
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
        className="bbmd-field block w-full resize-y font-sans"
      />
      {error ? <p role="alert" className="px-1 pt-1 text-xs text-destructive">{error}</p> : null}
      <div className="flex justify-end gap-1 pt-1.5">
        <button type="button" className="bbmd-tool" onClick={props.onClose}>
          Cancel
        </button>
        <button type="submit" title="Add note (⌘Enter)" disabled={busy || !note.trim()} className="bbmd-tool bbmd-main">
          Add note
        </button>
      </div>
    </form>
  );
}

/** What a block was in the last commit, with the way back to it. */
export function CommittedBox(props: { anchor: Anchor; patch: string | null; back: string; onBack(): void; onClose(): void }) {
  const place = usePopover<HTMLDivElement>(props.anchor);
  return (
    <div ref={place.ref} role="dialog" aria-label="Since the last commit" className="bbmd-menu" style={{ ...place.style, width: "calc(100% - 16px)" }} onKeyDown={(event) => event.key === "Escape" && props.onClose()}>
      <div className="max-h-[40vh] overflow-auto">{props.patch ? <Diff patch={props.patch} path="block.md" /> : <p className="px-2 text-xs text-muted-foreground">Only its place changed.</p>}</div>
      <div className="flex justify-end gap-1 pt-1.5">
        <button type="button" autoFocus className="bbmd-tool" onClick={props.onClose}>
          Close
        </button>
        <button type="button" className="bbmd-tool bbmd-main" onClick={props.onBack}>
          <Icon name="undo" />{props.back}
        </button>
      </div>
    </div>
  );
}
