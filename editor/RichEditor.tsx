import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import type { EditorProps } from "@tiptap/pm/view";
import { adoptBaseline, createCodec, earlierThan, openDocument, readAgain, saveWithProof, saveWithRemoteProof, type Baseline, type Editable, type MarkdownCodec, type Saved } from "../fidelity/document";
import { createProver, type Prover } from "../fidelity/proof-client";
import { DOCUMENT_TEMPLATES, fillTemplate } from "../templates/documents";
import type { Writer } from "../opener/document-session";
import { filterCatalog, markdownNodes, type CatalogItem } from "./catalog";
import { codeBlockView } from "./CodeBlockView";
import { createExtensions, isAllowedUri } from "./extensions";
import { GutterTracker, type GutterSpot } from "./gutter";
import { hideEditable } from "./hide-editable";
import { CaretHold } from "./hold-caret";
import { anchorAt, CatalogMenu, detectSlash, LinkBubble, SelectionBar, UrlPrompt, type Anchor } from "./menus";
import { currentChange, goToChange, keepChanges, markChanges, OutsideChanges, outsideChanges, replaceDifference, undoChanges, withoutChanges } from "./outside-changes";
import { Toolbar } from "./Toolbar";

const EXTERNAL = "bbmdExternal";
/**
 * From this many blocks, the browser lays out only the ones near the screen (see editor.css).
 * Styles from bb and its plugins can make it restyle every block when anything is added to the page, a chat
 * message too: about 80 ms per 1,000 blocks when they are all laid out.
 */
const LONG_BLOCKS = 500;
const URL_HELP = "Use an http(s) or mailto link, a #heading anchor, or a relative path.";

type Menu =
  | { kind: "slash"; from: number; to: number; query: string; anchor: Anchor }
  | { kind: "insert"; at: number | null; anchor: Anchor };
type Prompt = { kind: "link" | "image"; anchor: Anchor; initial: string };

export interface RichEditorProps {
  /** Full file text at mount; a new text remounts the editor (parent keys it). */
  text: string;
  /** `text`, already opened by the session: the editor never parses it again on mount. */
  opened: Editable;
  resolveImageSrc(src: string): string;
  writer: MutableRefObject<Writer | null>;
  onDirty(): void;
  onOpenLink(href: string): void;
}

const slug = (text: string) =>
  text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-");

export function RichEditor(props: RichEditorProps) {
  const container = useRef<HTMLDivElement>(null);
  const live = useRef(props);
  live.current = props;
  const { opened } = props;
  const [frontMatter, setFrontMatter] = useState(opened.frontMatter);
  const fidelity = useRef<{ codec: MarkdownCodec; baseline: Baseline } | null>(null);
  // The last text a save produced, with the parse its proof made, and what it was made from.
  const lastSave = useRef<(Saved & { doc: PMNode; baseline: Baseline }) | null>(null);
  // Proves saves in a Web Worker; without one, saves prove here.
  const prover = useRef<Prover | null>(null);

  const [menu, setMenuState] = useState<Menu | null>(null);
  const menuRef = useRef<Menu | null>(null);
  const setMenu = (next: Menu | null) => {
    menuRef.current = next;
    setMenuState(next);
  };
  const [menuIndex, setMenuIndexState] = useState(0);
  const indexRef = useRef(0);
  const setMenuIndex = (next: number) => {
    indexRef.current = next;
    setMenuIndexState(next);
  };
  const dismissedAt = useRef<number | null>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const pendingImage = useRef<CatalogItem | null>(null);
  const [gutter, setGutter] = useState<GutterSpot | null>(null);
  const gutterTracker = useRef<GutterTracker | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const gutterButton = useRef<HTMLButtonElement>(null);
  const [unsafe, setUnsafe] = useState(false);

  const reread = useRef((doc: PMNode): PMNode | null => {
    const own = fidelity.current;
    const again = own && readAgain(doc, own.baseline, own.codec);
    if (!again) return null;
    // Its blocks have a source already, so they are saved as that.
    own.baseline = { ...own.baseline, earlier: [...(own.baseline.earlier ?? []), again.baseline] };
    return again.doc;
  });

  // Built once per mount: the node view and image resolver never change the schema.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const extensions = useMemo(() => [...createExtensions({ codeBlockView, resolveImageSrc: props.resolveImageSrc }), OutsideChanges.configure({ readAgain: (doc) => reread.current(doc) })], []);

  const itemsFor = (current: Menu) => filterCatalog(current.kind === "slash" ? current.query : "");

  // The same two objects on every render. When either changes, Tiptap gives the editor its
  // options again, which goes over the whole document. The handlers reach the latest render
  // through `latest`.
  // Load the exact document the fidelity layer parsed, not a second parse by Tiptap.
  const content = useMemo(() => opened.doc.toJSON(), [opened]);
  const latest = useRef({ handleKeys, openHref, setMenu });
  latest.current = { handleKeys, openHref, setMenu };
  const long = opened.doc.childCount >= LONG_BLOCKS;
  const caretHold = useRef<CaretHold | null>(null);
  const editorProps = useMemo<EditorProps>(
    () => ({
      attributes: { class: long ? "bbmd-prose bbmd-long" : "bbmd-prose", spellcheck: "true", "aria-label": "Document", role: "textbox", "aria-multiline": "true" },
      handleKeyDown: (_view, event) => latest.current.handleKeys(event),
      handleScrollToSelection: (view) => {
        if (long) (caretHold.current ??= new CaretHold()).start(view);
        return false; // ProseMirror still does the scrolling
      },
      handleDOMEvents: {
        mousedown: () => {
          if (menuRef.current?.kind === "insert") latest.current.setMenu(null);
          return false;
        },
      },
      handleClick: (view, pos, event) => {
        if (!(event.metaKey || event.ctrlKey)) return false;
        const link = view.state.doc.resolve(pos).marks().find((mark) => mark.type.name === "link");
        if (!link) return false;
        latest.current.openHref(String(link.attrs.href ?? ""));
        return true;
      },
    }),
    [long],
  );

  const editor = useEditor({
    extensions,
    content,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    editorProps,
    onCreate: ({ editor: created }) => {
      const codec = createCodec(created);
      // Safety net: never save from an editor whose document differs from what was parsed,
      // or the first autosave could rewrite (or empty) the file.
      const baseline = adoptBaseline(live.current.opened, created.state.doc);
      if (baseline) fidelity.current = { codec, baseline };
      else {
        created.setEditable(false);
        setUnsafe(true);
      }
    },
    onUpdate: ({ editor: updated, transaction }) => {
      if (!transaction.getMeta(EXTERNAL)) live.current.onDirty();
      // The first edit starts copying the document to the proof worker, in idle time.
      if (fidelity.current) prover.current?.warm(updated.state.doc);
      updateSlash(updated);
    },
    onSelectionUpdate: ({ editor: updated }) => updateSlash(updated),
    onBlur: () => {
      if (menuRef.current) setMenu(null);
    },
  });

  function updateSlash(current: Editor) {
    // An Insert menu (toolbar or +) belongs to the moment it opened; any edit or caret move closes it.
    if (menuRef.current?.kind === "insert") setMenu(null);
    const found = detectSlash(current);
    const open = menuRef.current;
    if (!found) {
      if (open?.kind === "slash") setMenu(null);
      dismissedAt.current = null;
      return;
    }
    if (dismissedAt.current === found.from) return;
    const anchor = anchorAt(current, found.from, container.current);
    if (!anchor) return;
    if (open?.kind !== "slash" || open.query !== found.query) setMenuIndex(0);
    setMenu({ kind: "slash", ...found, anchor });
  }

  function choose(item: CatalogItem) {
    const open = menuRef.current;
    if (!editor || !open) return;
    setMenu(null);
    if (open.kind === "slash") editor.chain().focus().deleteRange({ from: open.from, to: open.to }).run();
    if (open.kind === "insert" && open.at !== null) {
      editor.chain().focus().insertContentAt(open.at, { type: "paragraph" }).setTextSelection(open.at + 1).run();
    }
    if (item.needs === "url") {
      pendingImage.current = item;
      openPrompt("image", "");
      return;
    }
    item.run(editor);
  }

  function handleKeys(event: KeyboardEvent): boolean {
    const mod = event.metaKey || event.ctrlKey;
    const open = menuRef.current;
    if (open) {
      const items = itemsFor(open);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (items.length) setMenuIndex((indexRef.current + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        const item = items[indexRef.current];
        if (!item) return false;
        choose(item);
        return true;
      }
      if (event.key === "Escape") {
        if (open.kind === "slash") dismissedAt.current = open.from;
        setMenu(null);
        return true;
      }
    }
    if (!editor || !mod) return false;
    const key = event.key.toLowerCase();
    if (key === "k") {
      openPrompt("link", String(editor.getAttributes("link").href ?? ""));
      return true;
    }
    if (key === "x" && event.shiftKey) {
      editor.chain().focus().toggleStrike().run();
      return true;
    }
    if (key === "\\") {
      editor.chain().focus().unsetAllMarks().clearNodes().run();
      return true;
    }
    return false;
  }

  function openPrompt(kind: Prompt["kind"], initial: string, element?: HTMLElement) {
    if (!editor) return;
    const box = container.current?.getBoundingClientRect();
    const rect = element?.getBoundingClientRect();
    const anchor =
      rect && box ? { x: rect.left - box.left, y: rect.bottom - box.top + 4 } : anchorAt(editor, editor.state.selection.from, container.current);
    if (anchor) setPrompt({ kind, anchor, initial });
  }

  function submitPrompt(url: string) {
    if (!editor || !prompt) return;
    setPrompt(null);
    if (prompt.kind === "image") {
      const item = pendingImage.current;
      pendingImage.current = null;
      if (url) (item ? item.run(editor, url) : editor.chain().focus().setImage({ src: url, alt: "" }).run());
      return;
    }
    const chain = editor.chain().focus();
    if (!url) chain.extendMarkRange("link").unsetLink().run();
    else if (editor.state.selection.empty && !editor.isActive("link")) chain.insertContent({ type: "text", text: url, marks: [{ type: "link", attrs: { href: url } }] }).run();
    else chain.extendMarkRange("link").setLink({ href: url }).run();
  }

  function openHref(href: string) {
    if (!editor || !href) return;
    if (href.startsWith("#")) {
      const target = decodeURIComponent(href.slice(1));
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name !== "heading" || slug(node.textContent) !== target) return true;
        editor.chain().focus().setTextSelection(pos + 1).scrollIntoView().run();
        return false;
      });
      return;
    }
    live.current.onOpenLink(href);
  }

  useEffect(() => {
    const own = createProver();
    prover.current = own;
    return () => {
      own.close();
      if (prover.current === own) prover.current = null;
    };
  }, []);

  // The session reads and updates the document only through this writer.
  useEffect(() => {
    if (!editor) return;
    /** The last save, when it was made from this same document and baseline. */
    const reuse = (doc: PMNode, baseline: Baseline) => {
      const last = lastSave.current;
      return last && last.doc === doc && last.baseline === baseline ? last : null;
    };
    props.writer.current = {
      getText: () => {
        const own = fidelity.current;
        if (!own) return live.current.text;
        const { doc } = editor.state;
        const { baseline } = own;
        const last = reuse(doc, baseline) ?? { ...saveWithProof(doc, baseline, own.codec), doc, baseline };
        lastSave.current = last;
        return last.text;
      },
      // The same text, with the final proof made by the worker when there is one.
      textForSave: async () => {
        const own = fidelity.current;
        if (!own) return { text: live.current.text, proven: true };
        const { doc } = editor.state;
        const { baseline, codec } = own;
        const remote = prover.current;
        let last = reuse(doc, baseline);
        if (!last) {
          const saved = remote ? await saveWithRemoteProof(doc, baseline, codec, (d, body) => remote.prove(d, body)) : saveWithProof(doc, baseline, codec);
          last = { ...saved, doc, baseline };
        }
        lastSave.current = last;
        return { text: last.text, proven: last.proven };
      },
      undo: () => void editor.chain().focus().undo().run(),
      applyExternal: (text, mark = false) => {
        const own = fidelity.current;
        if (!own) return false;
        const reopened = openDocument(text, own.codec, { previous: own.baseline });
        if (!reopened.ok) return false;
        const next = reopened.doc; // already parsed with this editor's codec
        const { doc } = editor.state;
        const before = mark ? withoutChanges(editor.state) : null;
        own.baseline = { ...reopened.baseline, earlier: earlierThan(own.baseline, outsideChanges(editor.state).length > 0) };
        setFrontMatter(reopened.frontMatter);
        const tr = editor.state.tr.setMeta("addToHistory", false).setMeta(EXTERNAL, true);
        if (!replaceDifference(tr, 0, doc, next)) return true;
        if (before) markChanges(tr, before);
        editor.view.dispatch(tr);
        return true;
      },
      saved: (text) => {
        const own = fidelity.current;
        const last = lastSave.current;
        lastSave.current = null;
        if (!own || text === own.baseline.original) return; // unchanged bytes: same baseline
        // Re-baseline on the written text. Only new or edited blocks are parsed and
        // checked again; the whole-body parse is the one the save's proof just made.
        const reopened = openDocument(text, own.codec, { previous: own.baseline, parsed: last?.text === text ? last.proof : null, doc: last?.doc });
        if (reopened.ok) own.baseline = { ...reopened.baseline, earlier: own.baseline.earlier };
      },
    };
    // The writer stays registered after unmount so a closing tab can still flush its text.
  }, [editor, props.writer]);

  // With the caret in the document, React would walk all of it before every update on the page.
  useEffect(() => (editor ? hideEditable(editor.view.dom) : undefined), [editor]);

  useEffect(() => () => caretHold.current?.stop(), []);

  // Links open with ⌘/Ctrl-click; show the pointer only while the key is down.
  useEffect(() => {
    if (!editor) return;
    const toggle = (event: KeyboardEvent) => editor.view.dom.classList.toggle("bbmd-mod", event.metaKey || event.ctrlKey);
    window.addEventListener("keydown", toggle);
    window.addEventListener("keyup", toggle);
    return () => {
      window.removeEventListener("keydown", toggle);
      window.removeEventListener("keyup", toggle);
    };
  }, [editor]);

  // The "+" gutter: one lookup per frame at most, none while the pointer stays in the same block.
  useEffect(() => {
    if (!editor) return;
    const tracker = new GutterTracker(editor, () => container.current, (next) =>
      setGutter((current) => (current && current.top === next.top && current.after === next.after && current.left === next.left ? current : next)),
    );
    gutterTracker.current = tracker;
    return () => {
      tracker.dispose();
      if (gutterTracker.current === tracker) gutterTracker.current = null;
    };
  }, [editor]);

  const selection = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e) return null;
      const s = e.state.selection;
      const href = e.isActive("link") ? String(e.getAttributes("link").href ?? "") : null;
      return {
        empty: s.empty,
        // Only the selection bar and the link bubble sit at it; plain typing must not re-render for it.
        from: s.empty && href === null ? null : s.from,
        node: s instanceof NodeSelection,
        inCode: e.isActive("codeBlock"),
        href,
        focused: e.isFocused,
        isEmpty: e.isEmpty,
        changes: outsideChanges(e.state).length,
        change: currentChange(e.state),
      };
    },
  });

  if (!editor) return null;

  // The "+" sits beside the text but outside the editor surface, so moving onto it
  // leaves the surface. Hide it only when the pointer goes somewhere else.
  const leaveGutter = (to: EventTarget | null) => {
    if (to instanceof Node && (surface.current?.contains(to) || gutterButton.current?.contains(to))) return;
    gutterTracker.current?.leave();
    setGutter(null);
  };

  const changes = selection?.changes ?? 0;
  const change = selection?.change ?? -1;
  const step = (by: number) => goToChange(editor.view, change < 0 ? (by > 0 ? 0 : changes - 1) : (change + by + changes) % changes);
  /** Keep or undo the one the arrows went to, and go on to the next. */
  const settle = (run: typeof keepChanges) => {
    run(editor.view, [outsideChanges(editor.state)[change]!.id]);
    goToChange(editor.view, Math.min(change, outsideChanges(editor.state).length - 1));
  };

  const showSelectionBar = selection && !selection.empty && !selection.node && !selection.inCode && selection.focused && !menu && !prompt;
  const showLinkBubble = selection && selection.empty && selection.href && selection.focused && !menu && !prompt;

  return (
    <div ref={container} className="relative min-h-full">
      <div className="sticky top-0 z-20 bg-background" hidden={unsafe}>
        <Toolbar
          editor={editor}
          onLink={() => openPrompt("link", String(editor.getAttributes("link").href ?? ""))}
          onImage={(element) => {
            pendingImage.current = null;
            openPrompt("image", "", element);
          }}
          onInsert={(element) => {
            const box = container.current?.getBoundingClientRect();
            const rect = element.getBoundingClientRect();
            if (!box) return;
            setMenuIndex(0);
            setMenu({ kind: "insert", at: null, anchor: { x: rect.left - box.left, y: rect.bottom - box.top + 4 } });
          }}
        />
      </div>

      {unsafe ? (
        <div role="alert" className="mx-auto mt-4 max-w-3xl rounded-md border border-destructive/40 px-12 py-2 text-sm">
          The editor couldn't load this file exactly, so editing is off to protect it. Use Source to edit it.
        </div>
      ) : null}

      {frontMatter ? (
        <details className="mx-auto mt-4 max-w-3xl px-12 text-sm">
          <summary className="cursor-pointer select-none text-muted-foreground">Properties (front matter, read-only)</summary>
          <pre className="mt-2 overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs">{frontMatter.trimEnd()}</pre>
        </details>
      ) : null}

      {selection?.isEmpty && !unsafe ? (
        <div className="mx-auto mt-6 max-w-3xl px-12">
          <p className="text-sm text-muted-foreground">Start typing, press / for blocks, or begin from a template:</p>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {DOCUMENT_TEMPLATES.map((template) => (
              <button
                key={template.id}
                type="button"
                onClick={() => {
                  editor.commands.setContent({ type: "doc", content: markdownNodes(editor, fillTemplate(template.markdown)) });
                  live.current.onDirty();
                  editor.commands.focus("start");
                }}
                className="rounded-md border border-border px-3 py-2 text-left hover:bg-state-hover"
              >
                <div className="text-sm font-medium">{template.label}</div>
                <div className="text-xs text-muted-foreground">{template.description}</div>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div
        ref={surface}
        className="relative mx-auto max-w-3xl px-12 pt-6"
        onMouseLeave={(event) => leaveGutter(event.relatedTarget)}
        onMouseMove={(event) => gutterTracker.current?.move(event.clientY)}
      >
        <EditorContent editor={editor} />
      </div>

      {/* Hidden, not removed, when the pointer leaves: on a long page, every element added or removed makes bb restyle the whole page. */}
      <button
        ref={gutterButton}
        type="button"
        className="bbmd-gutter"
        hidden={!gutter || !!menu || unsafe}
        onMouseLeave={(event) => leaveGutter(event.relatedTarget)}
        style={gutter ? { top: gutter.top, left: gutter.left } : undefined}
        title="Insert a block below"
        aria-label="Insert a block below"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (!gutter) return;
          setMenuIndex(0);
          setMenu({ kind: "insert", at: gutter.after, anchor: { x: gutter.left + 28, y: gutter.top + 28 } });
        }}
      >
        +
      </button>

      {/* Below the text, so the page doesn't move when it comes. Hidden, not removed, for the same reason as "+". */}
      <div role="region" aria-label="Changes from outside" className="bbmd-changes-bar" hidden={changes === 0} onMouseDown={(event) => event.preventDefault()}>
        <span aria-live="polite">{change < 0 ? `${changes} ${changes === 1 ? "block" : "blocks"} changed outside Markwright` : `Change ${change + 1} of ${changes}`}</span>
        <span className="bbmd-changes-group">
          <button type="button" aria-label="Previous change" title="Previous change" onClick={() => step(-1)}>
            ↑
          </button>
          <button type="button" aria-label="Next change" title="Next change" onClick={() => step(1)}>
            ↓
          </button>
        </span>
        <span className="bbmd-changes-group" hidden={change < 0}>
          <button type="button" onClick={() => settle(keepChanges)}>
            Keep
          </button>
          <button type="button" onClick={() => settle(undoChanges)}>
            Undo
          </button>
        </span>
        <span className="bbmd-changes-group">
          <button type="button" onClick={() => keepChanges(editor.view)}>
            Keep all
          </button>
          <button type="button" onClick={() => undoChanges(editor.view)}>
            Undo all
          </button>
        </span>
      </div>

      {menu ? <CatalogMenu anchor={menu.anchor} items={itemsFor(menu)} index={menuIndex} query={menu.kind === "slash" ? menu.query : ""} onHover={setMenuIndex} onChoose={choose} /> : null}

      {showSelectionBar ? (() => {
        const anchor = anchorAt(editor, selection.from!, container.current, false);
        return anchor ? <SelectionBar anchor={anchor} editor={editor} onLink={() => openPrompt("link", String(editor.getAttributes("link").href ?? ""))} /> : null;
      })() : null}

      {showLinkBubble ? (() => {
        const anchor = anchorAt(editor, selection.from!, container.current);
        return anchor ? (
          <LinkBubble
            anchor={anchor}
            href={selection.href!}
            onOpen={() => openHref(selection.href!)}
            onEdit={() => openPrompt("link", selection.href!)}
            onRemove={() => editor.chain().focus().extendMarkRange("link").unsetLink().run()}
          />
        ) : null;
      })() : null}

      {prompt ? (
        <UrlPrompt
          anchor={prompt.anchor}
          label={prompt.kind === "link" ? "Link address" : "Image address"}
          placeholder={prompt.kind === "link" ? "https://… or ./other.md or #heading" : "https://… or ./images/picture.png"}
          initial={prompt.initial}
          validate={(url) => (!url || isAllowedUri(url) ? null : URL_HELP)}
          onSubmit={submitPrompt}
          onRemove={prompt.kind === "link" && prompt.initial ? () => submitPrompt("") : undefined}
          onClose={() => {
            setPrompt(null);
            editor.commands.focus();
          }}
        />
      ) : null}
    </div>
  );
}
