import { useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type MutableRefObject, type PointerEvent as ReactPointerEvent } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { isMacOS, type Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { closeHistory, isHistoryTransaction, undoDepth } from "@tiptap/pm/history";
import { NodeSelection, SelectionRange, TextSelection, type EditorState, type Selection, type Transaction } from "@tiptap/pm/state";
import type { EditorProps } from "@tiptap/pm/view";
import { adoptBaseline, contentNodes, createCodec, earlierThan, openDocument, readAgain, saveWithProof, saveWithRemoteProof, unprovenText, type Baseline, type Editable, type MarkdownCodec, type Saved } from "../fidelity/document";
import { quoteOf, type Quote } from "../fidelity/quote";
import { createProver, type Prover } from "../fidelity/proof-client";
import { fillTemplate, type DocumentTemplate } from "../templates/documents";
import { patchOf } from "../opener/changes";
import type { Writer } from "../opener/document-session";
import type { NewNote, Note } from "../notes/store";
import type { Suggestion } from "../suggestions/store";
import { AuthorLines, clearAuthors, placeAuthors, readAuthors, type FileAuthors, type Known } from "./authors";
import { blockMenu } from "./block-menu";
import { commitChangeAt, CommitMarks, markCommitted, putBack, type CommitChange } from "./committed";
import { blockOf, blockStep, duplicateBlock, isBlockStep, moveBlock, stepFrom } from "./blocks";
import { CATALOG, filterCatalog, isGuess, markdownNodes, type CatalogItem } from "./catalog";
import { BrokenLinks, type LinkIdea, type Links } from "./broken-links";
import { codeBlockView } from "./CodeBlockView";
import { dragBlock, type DropLine } from "./drag-block";
import { emojiItems, findEmoji } from "./emoji";
import { createExtensions, isAllowedUri } from "./extensions";
import { Find, find } from "./find";
import { FindBar, type Finding } from "./FindBar";
import { FocusMode, isKept, keep as keepOption } from "./focus-mode";
import { addImages, filesIn, SavingImages, type SaveImages } from "./images";
import { LineSigns, signedLine } from "./line-signs";
import { Glow, glowAdded, glowChanged } from "./glow";
import { GutterTracker, type GutterSpot } from "./gutter";
import { headingsOf, nameIn } from "./headings";
import { hideEditable } from "./hide-editable";
import { ImportLinks, showImports, type Imports } from "./imports";
import { CaretHold } from "./hold-caret";
import { anchorAt, CatalogMenu, CommittedBox, detectTyped, LinkBubble, NoteForm, opensUp, SelectionBar, UrlPrompt, type Anchor } from "./menus";
import { EXTERNAL, findSpot, isBroad, NotePlaces, placeNotes, placesOf, setPlaces, spotOf, WRITING } from "./notes";
import { bringIn, CHOICES, clearAll, clearChanges, crossing, currentChange, dropSettled, goToChange, keepChanges, kindOf, markChanges, markClashes, markSuggestions, OutsideChanges, outsideChanges, readBlocksAgain, replaceDifference, stepGoingOn, waiting, withoutChanges, type Kind } from "./outside-changes";
import { componentItems, type DocsTool } from "./component-catalog";
import { Components } from "./components";
import { Outline } from "./Outline";
import { Folding, isFolded, toggleFold } from "./sections";
import { MathDrawings } from "./math";
import { PieceForm } from "./PieceForm";
import { pieceForm, type PieceForm as PieceFields } from "./raw-pieces";
import { Properties } from "./Properties";
import { References } from "./references";
import { StatusLabels } from "./status";
import { applySteps, threeWay } from "./three-way";
import { SmartPaste } from "./paste";
import { markTicked, Progress } from "./progress";
import { keepRecent, recentBlocks } from "./recent";
import { celebrate, sweep } from "./ticked";
import { Icon } from "./icons";
import { useMoreTools } from "../files/kit/finder";
import type { Entry } from "../files/kit/popup";
import { TableTools, Toolbar } from "./Toolbar";
import { Templates, Welcome } from "./Welcome";

/**
 * From this many blocks, the browser lays out only the ones near the screen (see editor.css).
 * Styles from bb and its plugins can make it restyle every block when anything is added to the page, a chat
 * message too: about 80 ms per 1,000 blocks when they are all laid out.
 */
const LONG_BLOCKS = 500;
/** Blocks that the search for a tool finds in the toolbar already. */
const TOOLBAR_HAS = new Set(["text", "quote", "table", "image"]);
const URL_HELP = "Use an http(s) or mailto link, a #heading anchor, or a relative path.";

type Menu =
  | { kind: "slash" | "emoji"; from: number; to: number; query: string; anchor: Anchor; above: boolean }
  | { kind: "insert"; at: number | null; anchor: Anchor }
  | { kind: "block"; items: CatalogItem[]; anchor: Anchor };
/** `typed`: where the `[words](` is that opened it. */
type Prompt = { kind: "link" | "image"; anchor: Anchor; initial: string; typed?: { from: number; text: string } };
/** The open task under the pointer, where its button goes, and what came of pressing it. */
type Task = { item: HTMLElement; top: number; left: number; state?: "sending" | "sent" | "added" };
const TASK_TEXT = { sending: "Sending…", sent: "Sent", added: "In the chat box" };

/** What bb's command menu can ask of the editor. The blocks are named as in the catalog. */
export type EditorCommand = "find" | "outline" | "table" | "checklist" | "code";

export interface RichEditorProps {
  /** Full file text at mount; a new text remounts the editor (parent keys it). */
  text: string;
  /** `text`, already opened by the session: the editor never parses it again on mount. */
  opened: Editable;
  resolveImageSrc(src: string): string;
  /** The files around this one, for links to them. */
  links?: Links;
  /** What makes a site of this file. */
  tool?: DocsTool;
  /** A burst when a checklist is finished. */
  confetti?: boolean;
  /** The file in the last commit. Null: there is none. */
  committed?: string | null;
  /** Save pasted and dropped images. Without it they are left out. */
  onImages?: SaveImages;
  writer: MutableRefObject<Writer | null>;
  onDirty(): void;
  onOpenLink(href: string): void;
  /** The other files it takes in with `@path`, when it is one for agents. */
  imports?: Imports;
  onOpenImport?(path: string): void;
  /** What an agent suggests for this file. */
  suggestion?: Suggestion | null;
  /** `text` is not in the file yet. */
  unsaved?: boolean;
  /** The text that was here before this one took its place. Read once. */
  before?: MutableRefObject<string | null>;
  onSuggestion?(event: SuggestionEvent): void;
  /** Who changed what last, to show beside the text. Undefined: not known yet, so what is shown stays. */
  authors?: FileAuthors | null;
  /** ⌘Z took back what another program wrote. False: it is there again, or the user went on. */
  onOutsideUndone?(undone: boolean): void;
  /** If a merge waits, try it again: the editor is ready, or the user has settled what both changed. */
  onMerge?(): void;
  /**
   * The user wants this in the chat. `text`: the whole file as it is here, null when it can't be saved
   * exactly. False: it couldn't be put there.
   */
  onChat?(quote: Quote, text: string | null, ask: boolean): boolean;
  /** An agent is to do this task. "added": it is in the chat box, for the user to send. Null: it couldn't be put there. */
  onTask?(task: Quote, text: string | null): Promise<"sent" | "added" | null>;
  /** A small editor in the chat: no toolbar, "+" or menu of blocks, and what others change isn't marked. */
  compact?: boolean;
  /** The user's notes on this file. */
  notes?: readonly Note[];
  /** Keep a new one. Fails when that isn't possible. */
  onNote?(note: NewNote): Promise<void>;
}

export type SuggestionEvent =
  /** The user rejected these, or accepted them and the file has them now. */
  | { kind: "settled"; settled: number[] }
  /** None is left. `lost`: this many had no place in the document any more. */
  | { kind: "done"; lost: number }
  /** They can't be shown. */
  | { kind: "unreadable" };

/** The files to remember when another program's replaces this one. `unsaved`: the user may have edits that no file has, and ⌘Z leads back to them. */
function filesBefore(state: EditorState, { baseline, codec }: { baseline: Baseline; codec: MarkdownCodec }, unsaved: boolean): Baseline[] | undefined {
  if (stepGoingOn(state)) return baseline.earlier; // no step leads to what was written halfway
  const files = earlierThan(baseline, waiting(state).length > 0);
  const mine = unsaved ? openDocument(unprovenText(state.doc, baseline, codec), codec, { previous: baseline }) : null;
  return mine?.ok ? earlierThan({ ...mine.baseline, earlier: files }, true) : files;
}

/** Not "delete": nothing here uses the event it sends, and it compares all steps of an edit with each other. */
const CORE = { delete: false } as const;
/** What would keep a site from building this MDX, when nothing did before. */
async function newProblem(before: string, now: string): Promise<string | null> {
  const { mdxProblem } = await import("../fidelity/mdx-check").catch(() => ({ mdxProblem: () => null }));
  const problem = mdxProblem(now);
  return problem && mdxProblem(before) === null ? problem : null;
}

/** Typing rests this long before the lines beside the text are placed again. */
const AUTHORS_MS = 300;

const newReview = () => ({ id: -1, settled: new Set<number>(), unsaved: new Set<number>() });

const NO_GIT_KEY = "markwright:no-git-marks";
const OUTLINE_KEY = "markwright:outline";
/** So wide, the outline is beside the text and not over it. */
const OUTLINE_BESIDE = 900;

export function RichEditor(props: RichEditorProps) {
  const container = useRef<HTMLDivElement>(null);
  const live = useRef(props);
  live.current = props;
  const { opened } = props;
  const [frontMatter, setFrontMatter] = useState(opened.frontMatter);
  const fidelity = useRef<{ codec: MarkdownCodec; baseline: Baseline } | null>(null);
  const [fieldsOpen, setFieldsOpen] = useState(!props.compact);
  /** The fields a template put at the top, and how many steps ⌘Z had once it was in. */
  const filled = useRef<{ fields: string; depth: number } | null>(null);
  // The last text a save produced, with the parse its proof made, and what it was made from.
  const lastSave = useRef<(Saved & { doc: PMNode; baseline: Baseline }) | null>(null);
  // Proves saves in a Web Worker; without one, saves prove here.
  const prover = useRef<Prover | null>(null);

  const [menu, setMenuState] = useState<Menu | null>(null);
  const menuRef = useRef<Menu | null>(null);
  const setMenu = (next: Menu | null) => {
    menuRef.current = next;
    setMenuState(next);
    if (next?.kind !== "block") setHeld(null);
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
  const [piece, setPiece] = useState<{ form: PieceFields; doc: PMNode; anchor: Anchor } | null>(null);
  /** Where the form for a new note is. */
  const [noting, setNoting] = useState<Anchor | null>(null);
  const [gutter, setGutter] = useState<GutterSpot | null>(null);
  const committedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const commit = useRef<{ text: string; baseline: Baseline; nodes: PMNode[] } | null>(null);
  const gitMarks = useRef(!isKept(NO_GIT_KEY));
  const gitButton = useRef<HTMLButtonElement>(null);
  /** The change since the last commit whose old text is shown. */
  const [committed, setCommitted] = useState<{ change: CommitChange; doc: PMNode; patch: string | null; anchor: Anchor } | null>(null);
  const [outline, setOutline] = useState(() => isKept(OUTLINE_KEY));
  const asked = useRef(false);
  /** How wide this is, and how high what covers its top. */
  const [room, setRoom] = useState({ width: 0, bar: 0 });
  const gutterTracker = useRef<GutterTracker | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const gutterButton = useRef<HTMLButtonElement>(null);
  const handle = useRef<HTMLButtonElement>(null);
  const foldButton = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  /** Around the block that is dragged, or whose menu is open. */
  const [held, setHeld] = useState<(DropLine & { height: number }) | null>(null);
  const [drop, setDrop] = useState<DropLine | null>(null);
  /** `cancel`: while the handle is pressed. `moved`: it was a drag, so the click that follows is none. */
  const drag = useRef<{ cancel: (() => void) | null; moved: boolean }>({ cancel: null, moved: false });
  const [task, setTask] = useState<Task | null>(null);
  const taskButton = useRef<HTMLButtonElement>(null);
  const sending = useRef(false);
  const taskShown = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [unsafe, setUnsafe] = useState(false);
  const [finding, setFinding] = useState<Finding | null>(null);

  /** The merge that waits for the user: the two files, what tells its clashes apart, and those settled. */
  const merging = useRef<{ base: string; theirs: string; keys: string[]; decided: Set<string> } | null>(null);

  const reread = useRef((doc: PMNode): PMNode | null => {
    if (merging.current) return null; // the rest of the other version isn't in yet: read then
    const own = fidelity.current;
    const again = own && readAgain(doc, own.baseline, own.codec);
    if (!again) return null;
    // Its blocks have a source already, so they are saved as that.
    own.baseline = { ...own.baseline, earlier: [...(own.baseline.earlier ?? []), again.baseline] };
    return again.doc;
  });

  /** The suggestion on show, the numbers settled here, and those accepted but not saved yet. */
  const review = useRef(newReview());
  const knownAuthors = useRef<{ of: FileAuthors; known: Known } | null>(null);
  const authorsTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** The text it was opened with isn't in the file yet. */
  const unsavedText = useRef(props.unsaved);
  const onSettled = useRef((numbers: number[], accepted: boolean, kind: Kind = "suggested") => {
    if (kind === "clash") {
      for (const number of numbers) merging.current?.decided.add(merging.current.keys[number]!);
      return;
    }
    for (const number of numbers) {
      review.current.settled.add(number);
      if (accepted) review.current.unsaved.add(number);
    }
    if (!accepted) live.current.onSuggestion?.({ kind: "settled", settled: numbers });
  });

  // Built once per mount: the node view and image resolver never change the schema.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const extensions = useMemo(() => [...createExtensions({ mdx: opened.mdx, codeBlockView, resolveImageSrc: props.resolveImageSrc, placeholder: props.compact ? "Empty document" : undefined }), OutsideChanges.configure({ readAgain: (doc) => reread.current(doc), onSettled: (...args) => onSettled.current(...args) }), NotePlaces, CommitMarks, ...(props.compact ? [] : [Folding]), AuthorLines, Glow, References, ...(opened.mdx ? [Components] : []), MathDrawings.configure({ onEdit: (at) => latest.current.openPiece(at) }), Progress, StatusLabels, Find, SavingImages, SmartPaste.configure({ onFiles: (files) => latest.current.takeFiles(files) }), FocusMode.configure({ compact: props.compact }), LineSigns.configure({ compact: props.compact }), ...(props.compact ? [] : [BrokenLinks.configure({ missing: async (hrefs) => (await live.current.links?.missing(hrefs)) ?? new Set() })]), ImportLinks.configure({ onOpen: (path) => live.current.onOpenImport?.(path) })], []);

  const itemsFor = (current: Menu) => (current.kind === "block" ? current.items : current.kind === "emoji" ? emojiItems(current) : filterCatalog(current.kind === "slash" ? current.query : "", recentBlocks(), opened.mdx && editor ? componentItems(editor.state.doc, props.tool) : []));

  // The same two objects on every render. When either changes, Tiptap gives the editor its
  // options again, which goes over the whole document. The handlers reach the latest render
  // through `latest`.
  // Load the exact document the fidelity layer parsed, not a second parse by Tiptap.
  const content = useMemo(() => opened.doc.toJSON(), [opened]);
  const latest = useRef({ openPiece, handleKeys, startLink, endName, openHref, setMenu, suggest, showAuthors, showCommitted, takeFiles, openFind, showOutline });
  latest.current = { openPiece, handleKeys, startLink, endName, openHref, setMenu, suggest, showAuthors, showCommitted, takeFiles, openFind, showOutline };
  const long = opened.doc.childCount >= LONG_BLOCKS;
  const caretHold = useRef<CaretHold | null>(null);
  const editorProps = useMemo<EditorProps>(
    () => ({
      attributes: { class: long ? "bbmd-prose bbmd-long" : "bbmd-prose", spellcheck: "true", "aria-label": "Document", role: "textbox", "aria-multiline": "true" },
      handleKeyDown: (_view, event) => latest.current.handleKeys(event),
      handleTextInput: (_view, _from, _to, text) => latest.current.endName(text) || latest.current.startLink(text),
      handleScrollToSelection: (view) => {
        if (long) (caretHold.current ??= new CaretHold()).start(view);
        return false; // ProseMirror still does the scrolling
      },
      handleDOMEvents: {
        mousedown: () => {
          if (menuRef.current && !("query" in menuRef.current)) latest.current.setMenu(null);
          return false;
        },
        // dropFiles below takes these. An image that is moved within the text can come with a file, too.
        drop: (view, event) => !view.dragging && filesIn(event.dataTransfer).length > 0,
      },
      handleClickOn: (_view, _pos, node, at, event, direct) => direct && event.button === 0 && (typeof node.attrs.kind === "string" || (opened.mdx && node.type.name === "rawHtmlInline")) && latest.current.openPiece(at, event.metaKey || event.ctrlKey),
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
    enableCoreExtensions: CORE,
    editorProps,
    onCreate: ({ editor: created }) => {
      const codec = createCodec(created);
      // Safety net: never save from an editor whose document differs from what was parsed,
      // or the first autosave could rewrite (or empty) the file.
      const baseline = adoptBaseline(live.current.opened, created.state.doc);
      if (baseline) {
        fidelity.current = { codec, baseline };
        const before = live.current.before?.current;
        if (before != null) {
          live.current.before!.current = null;
          const old = openDocument(before, codec, { previous: baseline });
          const { tr } = created.state;
          if (old.ok) glowChanged(tr, old.doc);
          created.view.dispatch(tr);
        }
        latest.current.suggest(created);
        live.current.onMerge?.();
      } else {
        created.setEditable(false);
        setUnsafe(true);
      }
    },
    onUpdate: ({ editor: updated, transaction }) => {
      if (!transaction.getMeta(EXTERNAL)) live.current.onDirty();
      if (!isHistoryTransaction(transaction)) live.current.onOutsideUndone?.(false);
      followTemplate(updated, transaction);
      setTask(null); // it may be somewhere else now
      setGutter(null);
      gutterTracker.current?.leave();
      // The first edit starts copying the document to the proof worker, in idle time.
      if (fidelity.current) prover.current?.warm(updated.state.doc);
      updateTyped(updated, transaction);
      latest.current.showAuthors(updated, AUTHORS_MS);
      latest.current.showCommitted(updated, AUTHORS_MS);
      setCommitted(null);
    },
    // Each was settled, or edited away. Later, because the choice is noted after this.
    onTransaction: ({ editor: updated, transaction }) => {
      const crossed = crossing(transaction, updated.state);
      const own = fidelity.current;
      // So that the way back has the exact sources, too, once this is saved.
      if ((crossed || isBlockStep(transaction)) && own) own.baseline = { ...own.baseline, earlier: earlierThan(own.baseline, waiting(updated.state).length > 0) };
      // What is typed right after it is a step of its own, too.
      if (isBlockStep(transaction)) updated.view.dispatch(closeHistory(updated.state.tr));
      if (crossed && own) {
        // ⇧⌘Z can also lead back, when it does "Undo all" again.
        live.current.onOutsideUndone?.(crossed.undone && !transaction.getMeta("history$").redo);
      }
      // Text that came anew may have the words of a note that lost its place.
      if (isBroad(transaction) && live.current.notes?.length) queueMicrotask(() => !updated.isDestroyed && placeNotes(updated.view, live.current.notes!));
      if (merging.current && !outsideChanges(updated.state).length) queueMicrotask(() => live.current.onMerge?.());
    },
    onSelectionUpdate: ({ editor: updated, transaction }) => updateTyped(updated, transaction),
    onBlur: () => {
      if (menuRef.current) setMenu(null);
    },
  });

  function putFields(fields: string) {
    const own = fidelity.current!;
    const { lead, parts } = own.baseline;
    // An empty line below fields that weren't there before.
    own.baseline = { ...own.baseline, lead: fields && parts.frontMatter ? lead : fields ? "\n" : "", parts: { ...parts, frontMatter: fields } };
    setFrontMatter(fields);
  }

  function startFrom({ frontMatter: fields = "", markdown }: DocumentTemplate) {
    const own = fidelity.current;
    if (!editor || !own) return;
    const now = own.baseline.parts.frontMatter;
    editor.commands.setContent({ type: "doc", content: markdownNodes(editor, fillTemplate(markdown)) });
    // Never over the user's own fields.
    if (!now || now === filled.current?.fields) {
      filled.current = fields ? { fields, depth: undoDepth(editor.state) } : null;
      if (fields !== now) putFields(fields);
    }
    live.current.onDirty();
    editor.commands.focus("start");
  }

  /** Fields aren't in the document, so ⌘Z and ⇧⌘Z don't reach those of a template. */
  function followTemplate({ state, isEmpty }: Editor, transaction: Transaction) {
    if (!filled.current) return;
    const { fields, depth } = filled.current;
    const now = fidelity.current!.baseline.parts.frontMatter;
    const [there, isIn] = [now === fields, undoDepth(state) >= depth];
    if (isHistoryTransaction(transaction) && (there || !now)) {
      if (there && !isIn && isEmpty) putFields("");
      else if (!there && isIn) putFields(fields);
    } else if (!there) filled.current = null; // changed outside, or the user went on without it
  }

  /** Show what is suggested, once no change from outside waits. Safe to call at any time. */
  function suggest(current: Editor) {
    const suggestion = live.current.suggestion;
    const file = fidelity.current;
    if (!file || current.isDestroyed) return;
    const { view } = current;
    if (kindOf(view.state) === "suggested" && suggestion?.id !== review.current.id) view.dispatch(clearChanges(view.state.tr, view.state));
    if (!suggestion) return;
    if (suggestion.id !== review.current.id) review.current = { id: suggestion.id, settled: new Set(), unsaved: new Set() };
    for (const number of suggestion.settled) review.current.settled.add(number);
    dropSettled(view, review.current.settled);
    if (merging.current || outsideChanges(view.state).length) return;

    const [text, base] = [suggestion.text, suggestion.base].map((version) => openDocument(version, file.codec, { previous: file.baseline }));
    if (!text!.ok || !base!.ok) return live.current.onSuggestion?.({ kind: "unreadable" });
    file.baseline = { ...file.baseline, suggested: text!.baseline };
    const tr = view.state.tr;
    const { there, lost } = markSuggestions(tr, text!.doc, base!.doc, review.current.settled);
    view.dispatch(tr);
    // Accepted before the user looked at the source, say: the file doesn't have them yet.
    if (unsavedText.current) onSettled.current(there, true);
    // Until the file has what was accepted, a crash or Discard must not lose it.
    if (!outsideChanges(view.state).length && !review.current.unsaved.size) live.current.onSuggestion?.({ kind: "done", lost });
  }

  /** Beside each block, whether it is as in the last commit. */
  function showCommitted(current: Editor, wait: number) {
    clearTimeout(committedTimer.current);
    const text = live.current.compact || !gitMarks.current ? null : (live.current.committed ?? null);
    if (text === null) {
      commit.current = null;
      return markCommitted(current.view, null);
    }
    committedTimer.current = setTimeout(() => {
      const own = fidelity.current;
      if (!own || current.isDestroyed) return;
      if (current.view.composing) return showCommitted(current, AUTHORS_MS);
      if (commit.current?.text !== text) {
        // Mostly the file is as it was committed, and is not read a second time.
        const opened = text === own.baseline.original ? { ok: true as const, baseline: own.baseline } : openDocument(text, own.codec, { previous: own.baseline });
        commit.current = opened.ok ? { text, baseline: opened.baseline, nodes: opened.baseline.segments.flatMap(({ nodes }) => nodes) } : null;
      }
      markCommitted(current.view, commit.current?.nodes ?? null);
    }, wait);
  }

  /** What was there in the last commit, and what is there now. */
  function openCommitted(change: CommitChange) {
    const own = fidelity.current;
    const was = commit.current;
    if (!editor || !gutter || !own || !was) return;
    const source = (nodes: readonly PMNode[]) => (nodes.length ? `${own.codec.serialize([...nodes])}\n` : "");
    const now: PMNode[] = [];
    editor.state.doc.nodesBetween(change.from, change.to, (node, at) => (at >= change.from && at < change.to && now.push(node), false));
    const [old, written] = [source(was.nodes.slice(...change.old)), source(now)];
    setMenu(null);
    setCommitted({ change, doc: editor.state.doc, patch: old === written ? null : patchOf(old, written, "block.md"), anchor: { x: gutter.left + 46, y: gutter.top + 28 } });
  }

  function putCommittedBack() {
    const [own, was, open] = [fidelity.current, commit.current, committed];
    setCommitted(null);
    if (!editor || !own || !was || !open || editor.state.doc !== open.doc) return;
    // So that it is written as it was in the commit.
    own.baseline = { ...own.baseline, earlier: [...(own.baseline.earlier ?? []), was.baseline] };
    editor.view.dispatch(putBack(blockStep(editor.state.tr), open.change, was.nodes));
    editor.commands.focus(null, { scrollIntoView: false });
  }

  /** Beside each block, who changed it last. */
  function showAuthors(current: Editor, wait: number) {
    clearTimeout(authorsTimer.current);
    if (!live.current.authors) return;
    authorsTimer.current = setTimeout(() => {
      const [own, { authors }] = [fidelity.current, live.current];
      if (!authors || !own || current.isDestroyed) return;
      if (current.view.composing) return showAuthors(current, AUTHORS_MS);
      if (knownAuthors.current?.of !== authors) knownAuthors.current = { of: authors, known: readAuthors(authors, own.baseline, own.codec) };
      placeAuthors(current.view, knownAuthors.current.known);
    }, wait);
  }

  /** Open, follow or close the menu of a typed `/` or `:`. */
  function updateTyped(current: Editor, transaction: Transaction) {
    // An Insert menu (toolbar or +) and a block's own belong to the moment they opened; any edit or caret move closes them.
    if (menuRef.current && !("query" in menuRef.current)) setMenu(null);
    const open = menuRef.current as Extract<Menu, { query: string }> | null;
    const found = live.current.compact ? null : detectTyped(current);
    if (!found || (found.kind === "emoji" && (current.isActive("code") || !findEmoji(found.query).length))) {
      if (open) setMenu(null);
      dismissedAt.current = null;
      return;
    }
    if (dismissedAt.current === found.from) return;
    // A file can have `/paths` and `:names:` of its own, so only typing opens it. And ⌘Z after a choice is to keep what was typed.
    const typed = transaction.docChanged && !isHistoryTransaction(transaction) && !transaction.getMeta(EXTERNAL) && !transaction.getMeta("paste");
    if (!typed && open?.kind !== found.kind) return setMenu(null);
    let anchor = anchorAt(current, found.from, container.current);
    if (!anchor) return;
    // It stays on its side while the user types.
    const above = open ? open.above : opensUp(current, found.from, bar.current);
    if (above) anchor = anchorAt(current, found.from, container.current, false) ?? anchor;
    const next: Menu = { ...found, anchor, above };
    if (open?.kind !== found.kind || open.query !== found.query) {
      // None is chosen yet when it may be just text, so Enter is a new line: a ":D", or a "GET /cart", which is nearly a chart.
      const [best] = itemsFor(next);
      const unsure = found.kind === "emoji" ? found.query.length < 2 : best && isGuess(best, found.query) && found.from > current.state.selection.$from.start();
      setMenuIndex(unsure ? -1 : 0);
    }
    setMenu(next);
  }

  function choose(item: CatalogItem) {
    const open = menuRef.current;
    if (!editor || !open) return;
    setMenu(null);
    if (open.kind === "slash" || open.kind === "insert") keepRecent(item.id);
    let target = editor;
    if (open.kind === "slash") {
      // What was typed goes in one step with what comes in for it, so ⌘Z gives it back.
      const { from, to } = open;
      const chain = () => editor.chain().command(({ tr }) => !!closeHistory(tr)).deleteRange({ from, to });
      target = Object.create(editor, { chain: { value: chain } }) as Editor;
    }
    if (open.kind === "insert" && open.at !== null) {
      editor.chain().focus().insertContentAt(open.at, { type: "paragraph" }).setTextSelection(open.at + 1).run();
    }
    put(item, target);
  }

  function put(item: CatalogItem, target: Editor) {
    if (!editor) return;
    if (item.needs === "url") {
      pendingImage.current = item;
      if (target !== editor) target.chain().focus().run();
      openPrompt("image", "");
      return;
    }
    glowAdded(editor, () => item.run(target));
    if (!item.edits) return;
    const { doc, selection } = editor.state;
    let at = -1;
    doc.nodesBetween(0, selection.to, (node, pos) => void (pos < selection.to && (node.attrs.kind === "math" || node.attrs.kind === "reference") && (at = pos)));
    if (at >= 0) openPiece(at);
  }

  /** Open the form for a footnote, a formula or a reference, or where it leads. */
  function openPiece(at: number, follow = false): boolean {
    const box = container.current?.getBoundingClientRect();
    const form = editor?.isEditable ? pieceForm(editor.state, at) : null;
    if (!editor || !form || !box) return false;
    if (follow && form.href) {
      openHref(form.href);
      return true;
    }
    const element = editor.view.nodeDOM(at) as HTMLElement | null;
    // A formula is drawn right before its hidden source.
    const shown = element?.classList.contains("bbmd-math-source") ? element.previousElementSibling : element;
    const { left = box.left, bottom = box.top } = shown?.getBoundingClientRect() ?? {};
    setMenu(null);
    setPrompt(null);
    setPiece({ form, doc: editor.state.doc, anchor: { x: left - box.left, y: bottom - box.top + 6 } });
    return true;
  }

  function applyPiece(values: string[]): string | null {
    const { state, view } = editor!;
    if (state.doc !== piece!.doc) return "The document has changed meanwhile. Copy your text, then open this again.";
    const tr = blockStep(state.tr);
    const problem = piece!.form.apply(tr, values);
    if (problem) return problem;
    if (tr.docChanged) view.dispatch(tr);
    closePiece();
    return null;
  }

  function closePiece() {
    setPiece(null);
    editor!.commands.focus(null, { scrollIntoView: false });
  }

  /** The second ":" of ":tada:" chooses, too. */
  function endName(text: string): boolean {
    const open = menuRef.current;
    if (text !== ":" || open?.kind !== "emoji") return false;
    const [item] = itemsFor(open);
    if (!item?.aliases.includes(open.query.toLowerCase())) return false;
    choose(item);
    return true;
  }

  /** Show which block the handle has. */
  function hold(block: number): boolean {
    const [element, box] = [editor!.view.nodeDOM(block), container.current?.getBoundingClientRect()];
    if (!(element instanceof HTMLElement) || !box) return false;
    const { top, left, width, height } = element.getBoundingClientRect();
    setHeld({ top: top - box.top, left: left - box.left, width, height });
    return true;
  }

  function pressHandle(event: ReactPointerEvent) {
    drag.current.moved = false;
    if (!editor || !gutter || event.button !== 0) return;
    const { view } = editor;
    const { block } = gutter;
    drag.current.cancel = dragBlock(view, block, { container: container.current!, bar: bar.current!, press: event.nativeEvent }, {
      start: () => {
        drag.current.moved = true;
        setMenu(null);
        hold(block);
      },
      line: (next) => setDrop((now) => (now && next && now.top === next.top && now.left === next.left && now.width === next.width ? now : next)),
      end: (to) => {
        drag.current.cancel = null;
        if (!drag.current.moved) return;
        setHeld(null);
        setDrop(null);
        setGutter(null);
        gutterTracker.current?.leave();
        if (to === null) return;
        view.dispatch(moveBlock(blockStep(view.state.tr), block, to));
        view.focus();
      },
    });
  }

  function openBlockMenu() {
    const dragged = drag.current.moved;
    drag.current.moved = false;
    if (dragged || !editor || !gutter || !hold(gutter.block)) return;
    editor.view.focus(); // the arrow keys and Enter work from there
    setMenuIndex(0);
    setMenu({ kind: "block", items: blockMenu(editor.state.doc, gutter.block), anchor: { x: gutter.left + 22, y: gutter.top + 28 } });
  }

  // What the search for a tool finds besides the toolbar.
  useMoreTools((): Entry[] => {
    if (!editor?.isEditable) return [];
    const block = blockOf(editor.state.selection);
    const own = block === null ? [] : blockMenu(editor.state.doc, block);
    const entries = (items: CatalogItem[]) => items.map((item): Entry => ({ label: item.label, keys: item.id === "duplicate" ? "⌘D" : undefined, run: () => put(item, editor) }));
    return [
      { label: "This block", items: entries(own.filter(({ group }) => group === "Block")) },
      { label: "Turn this block into", items: entries([...own.filter(({ group }) => group !== "Block"), ...(own.some(({ id }) => /^h\d$/.test(id)) ? CATALOG.filter(({ id }) => /^h[4-6]$/.test(id)) : [])]) },
      { label: "Insert", items: entries(CATALOG.filter(({ id, group }) => group !== "Lists" && !TOOLBAR_HAS.has(id) && !/^h\d$/.test(id))) },
    ];
  });

  function handleKeys(event: KeyboardEvent): boolean {
    const mod = event.metaKey || event.ctrlKey;
    const open = menuRef.current;
    if (open) {
      const items = itemsFor(open);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (items.length) setMenuIndex((event.key === "ArrowDown" ? indexRef.current + 1 : Math.max(indexRef.current, 0) + items.length - 1) % items.length);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        const item = items[indexRef.current];
        if (!item) return false;
        choose(item);
        return true;
      }
      if (event.key === "Escape") {
        if ("query" in open) dismissedAt.current = open.from;
        setMenu(null);
        return true;
      }
    }
    if (blockKeys(event)) return true;
    if (event.key === "Enter" && !mod && !event.shiftKey && editor?.state.selection instanceof NodeSelection && openPiece(editor.state.selection.from)) return true;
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

  /** ⌥↑ and ⌥↓ move the block the caret is in, ⌘D copies it. Nothing else happens where they can't. */
  function blockKeys({ key, altKey, ctrlKey, metaKey, shiftKey }: KeyboardEvent): boolean {
    const moves = altKey && !ctrlKey && !metaKey && (key === "ArrowUp" || key === "ArrowDown");
    // On a Mac, Ctrl+D deletes the next character.
    const copies = key.toLowerCase() === "d" && !altKey && (isMacOS() ? metaKey && !ctrlKey : ctrlKey && !metaKey);
    if (!editor || shiftKey || (!moves && !copies)) return false;
    const open = menuRef.current;
    if (copies && open?.kind === "block") {
      choose(open.items.find(({ id }) => id === "duplicate")!); // that of the menu, wherever the caret is
      return true;
    }
    const { view, state } = editor;
    const block = blockOf(state.selection);
    if (block === null) return true;
    const tr = blockStep(state.tr);
    if (copies) duplicateBlock(tr, block);
    else {
      const to = stepFrom(state.doc, block, key === "ArrowDown");
      if (to === null) return true;
      moveBlock(tr, block, to);
    }
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  function showOutline(on = !outline) {
    asked.current = true;
    setOutline(on);
    keepOption(OUTLINE_KEY, on);
  }

  function openFind(replace: boolean) {
    if (!editor) return;
    const { selection: selected, doc } = editor.state;
    // What is selected within one block is what to look for.
    const text = selected.$from.sameParent(selected.$to) && selected.$from.parent.isTextblock ? doc.textBetween(selected.from, selected.to).replace(/\s+/g, " ") : "";
    setMenu(null);
    if (text) find(editor.view, null); // start anew, from what is selected
    setFinding({ replace, text });
  }

  /** From anywhere in this panel. With the focus elsewhere, and in a card, bb's own find opens. */
  function findKeys(event: ReactKeyboardEvent) {
    if (!editor || props.compact || unsafe || event.shiftKey) return;
    if (event.key === "Escape" && finding && !event.defaultPrevented && editor.view.dom.contains(event.target as Node)) {
      event.preventDefault();
      setFinding(null);
      find(editor.view, null); // the caret stays where the user put it
      return;
    }
    const { metaKey, ctrlKey, altKey, code } = event;
    const key = event.key.toLowerCase();
    // On a Mac, ⌘H hides the app, and Ctrl+F and Ctrl+H move the caret and delete. ⌥F types "ƒ" there.
    const [finds, replaces] = isMacOS() ? [metaKey && !ctrlKey && !altKey && key === "f", metaKey && !ctrlKey && altKey && code === "KeyF"] : [ctrlKey && !metaKey && !altKey && key === "f", ctrlKey && !metaKey && !altKey && !event.shiftKey && key === "h"];
    if (!finds && !replaces) return;
    event.preventDefault();
    openFind(replaces);
  }

  function openPrompt(kind: Prompt["kind"], initial: string, element?: HTMLElement) {
    if (!editor) return;
    const box = container.current?.getBoundingClientRect();
    const rect = element?.getBoundingClientRect();
    const anchor =
      rect && box ? { x: rect.left - box.left, y: rect.bottom - box.top + 4 } : anchorAt(editor, editor.state.selection.from, container.current);
    if (anchor) setPrompt({ kind, anchor, initial });
  }

  /** This part as it is in the file, and the text of the whole file: null when that can't be saved exactly. */
  async function read(part: Pick<Selection, "ranges">): Promise<{ quote: Quote; text: string | null } | null> {
    const own = fidelity.current;
    if (!editor || !own) return null;
    const { doc } = editor.state;
    const { baseline, codec } = own; // those of this same document
    const saved = await props.writer.current!.textForSave!();
    const text = saved.proven ? saved.text : null;
    const quote = quoteOf(doc, part, text, baseline, codec);
    return quote && { quote, text };
  }

  async function toChat(ask: boolean): Promise<boolean> {
    const picked = editor && (await read(editor.state.selection));
    return !!picked && live.current.onChat!(picked.quote, picked.text, ask);
  }

  /** What is in the open task this element shows. Null for one that isn't in the document, such as a task that was removed. */
  function openTask(item: HTMLElement): SelectionRange | null {
    if (!editor || !editor.view.dom.contains(item)) return null;
    const { doc } = editor.state;
    const start = editor.view.posAtDOM(item, 0);
    const node = start > 0 ? doc.nodeAt(start - 1) : null;
    if (node?.type.name !== "taskItem" || node.attrs.checked || !node.textContent.trim() || editor.view.nodeDOM(start - 1) !== item) return null;
    return new SelectionRange(doc.resolve(start), doc.resolve(start + node.content.size));
  }

  function pointAtTask({ target, clientY }: { target: EventTarget; clientY: number }) {
    if (!props.onTask) return;
    const item = target instanceof Element ? target.closest<HTMLElement>("li[data-checked]") : null;
    if (item ? item === task?.item : !task) return;
    if (!item) {
      // On the way to the button, beside the text.
      const { top, bottom } = task!.item.getBoundingClientRect();
      if (clientY < top || clientY >= bottom) setTask(null);
      return;
    }
    const box = container.current?.getBoundingClientRect();
    if (item.dataset.checked !== "false" || !box || !openTask(item)) return setTask(null);
    const { top, right } = item.getBoundingClientRect();
    setTask({ item, top: top - box.top, left: right - box.left });
  }

  async function startTask() {
    const range = task && openTask(task.item);
    if (!range) return setTask(null);
    if (sending.current || task.state) return; // the second press of a double-click
    sending.current = true;
    const { item } = task;
    const show = (state?: Task["state"]) => setTask((shown) => (shown?.item === item ? { ...shown, state } : shown));
    show("sending");
    try {
      const picked = await read({ ranges: [range] });
      show((picked && (await live.current.onTask!(picked.quote, picked.text))) ?? undefined);
    } finally {
      sending.current = false;
    }
    taskShown.current = setTimeout(show, 2000);
  }

  function startNote() {
    if (!editor) return;
    // Cells of a table are a range each.
    const { ranges } = editor.state.selection;
    const [from, to] = [Math.min(...ranges.map(({ $from }) => $from.pos)), Math.max(...ranges.map(({ $to }) => $to.pos))];
    const anchor = anchorAt(editor, to, container.current);
    if (!anchor || !spotOf(editor.state.doc, from, to)) return;
    // The text stays marked, and is followed, while the user writes.
    setPlaces(editor.view, [...placesOf(editor.state).filter(({ id }) => id !== WRITING), { id: WRITING, from, to }]);
    setNoting(anchor);
  }

  function closeNote() {
    setNoting(null);
    if (!editor) return;
    setPlaces(editor.view, placesOf(editor.state).filter(({ id }) => id !== WRITING));
    editor.commands.focus();
  }

  async function addNote(note: string) {
    const place = placesOf(editor!.state).find(({ id }) => id === WRITING);
    const spot = place && spotOf(editor!.state.doc, place.from, place.to);
    if (!spot) throw new Error("the text it is on was removed. Copy it, and select another part.");
    await live.current.onNote!({ note, ...spot });
    closeNote();
  }

  /** `[words](` asks for the address, as in Markdown. */
  function startLink(text: string): boolean {
    if (text !== "(" || !editor || props.compact || !editor.state.selection.empty || editor.isActive("code") || editor.isActive("link")) return false;
    const { $from, from } = editor.state.selection;
    if ($from.parent.type.spec.code) return false;
    const typed = /(?<![\w\]!\\])\[[^[\]]*[^[\]\s][^[\]]*\]$/.exec($from.parent.textBetween(0, $from.parentOffset, undefined, "\uFFFC"))?.[0];
    const anchor = typed && anchorAt(editor, from, container.current);
    if (!anchor) return false;
    editor.view.dispatch(editor.state.tr.insertText("("));
    setPrompt({ kind: "link", anchor, initial: "", typed: { from: from - typed.length, text: `${typed}(` } });
    return true;
  }

  /** The words of a typed `[words](` become the link. As a step of its own, so ⌘Z gives back what was typed. */
  function linkTyped({ from, text }: NonNullable<Prompt["typed"]>, href: string) {
    const { state, view, schema } = editor!;
    const to = from + text.length;
    if (to > state.doc.content.size || state.doc.textBetween(from, to, "\n", "\uFFFC") !== text) return; // changed from outside
    const tr = blockStep(state.tr).delete(to - 2, to).delete(from, from + 1);
    const end = to - 3;
    view.dispatch(tr.addMark(from, end, schema.marks.link!.create({ href })).setSelection(TextSelection.create(tr.doc, end)).removeStoredMark(schema.marks.link!));
    view.focus(); // at once, for the key that comes next
  }

  /** Not now. What was typed stays in the text. */
  function closePrompt(value: string) {
    if (prompt?.typed && value) editor!.commands.insertContent({ type: "text", text: value });
    setPrompt(null);
    editor!.commands.focus();
  }

  /** The headings here, then what is in the project. */
  async function linkIdeas(typed: string): Promise<LinkIdea[]> {
    const part = typed.replace(/^#/, "").toLowerCase();
    const headings = /[/.]/.test(typed) || (typed.includes("#") && !typed.startsWith("#")) ? [] : headingsOf(editor!.state.doc).filter(({ id, text }) => text && (id.includes(part) || text.toLowerCase().includes(part)));
    const here = headings.map(({ id, text }) => ({ href: `#${id}`, label: text, hint: `#${id}` }));
    if (!typed || typed.startsWith("#")) return here.slice(0, 8);
    // Without the files, the headings are still of use.
    return [...here.slice(0, 4), ...((await props.links?.suggest(typed).catch(() => [])) ?? [])];
  }

  function submitPrompt(url: string, label = url) {
    if (!editor || !prompt) return;
    setPrompt(null);
    if (prompt.typed) return url ? linkTyped(prompt.typed, url) : editor.commands.focus();
    if (prompt.kind === "image") {
      const item = pendingImage.current;
      pendingImage.current = null;
      if (url) (item ? item.run(editor, url) : editor.chain().focus().setImage({ src: url, alt: "" }).run());
      return;
    }
    const chain = editor.chain().focus();
    if (!url) chain.extendMarkRange("link").unsetLink().run();
    else if (editor.state.selection.empty && !editor.isActive("link")) chain.insertContent({ type: "text", text: label, marks: [{ type: "link", attrs: { href: url } }] }).run();
    else chain.extendMarkRange("link").setLink({ href: url }).run();
  }

  function takeFiles(files: File[], pos?: number): boolean {
    if (!editor || !props.onImages) return false;
    void addImages(editor, files, props.onImages, pos);
    return true;
  }

  /** Files over the document, wherever in it. Without this, the browser opens a dropped one in place of bb. */
  function overFiles(event: ReactDragEvent) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
  }

  function dropFiles(event: ReactDragEvent) {
    if (event.isDefaultPrevented()) return; // the editor has taken it
    overFiles(event);
    const files = filesIn(event.dataTransfer);
    if (!files.length || !editor?.isEditable || editor.view.dragging) return;
    const at = editor.view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
    takeFiles(files, at ?? editor.state.doc.content.size);
  }

  function openHref(href: string) {
    if (!editor || !href) return;
    if (href.startsWith("#")) {
      const at = headingsOf(editor.state.doc).find(({ id }) => id.toLowerCase() === nameIn(href))?.at;
      if (at !== undefined) editor.chain().focus().setTextSelection(at + 1).scrollIntoView().run();
      return;
    }
    live.current.onOpenLink(href);
  }

  useEffect(() => {
    const own = createProver({ mdx: opened.mdx });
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
    const acceptedAreSaved = () => {
      const { unsaved } = review.current;
      if (!unsaved.size) return;
      live.current.onSuggestion?.({ kind: "settled", settled: [...unsaved] });
      unsaved.clear();
      latest.current.suggest(editor);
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
        const problem = codec.mdx && last.proven && last.text !== baseline.original ? await newProblem(baseline.original, last.text) : null;
        return problem ? { text: last.text, proven: false, problem } : { text: last.text, proven: last.proven };
      },
      undo: () => void editor.chain().focus().undo().run(),
      applyExternal: (text, how) => {
        const own = fidelity.current;
        if (!own) return false;
        const reopened = openDocument(text, own.codec, { previous: own.baseline });
        if (!reopened.ok) return false;
        const chosen = how === "chosen";
        // Front matter isn't in the document: ⌘Z would bring back only the rest.
        if (chosen && reopened.baseline.parts.frontMatter !== own.baseline.parts.frontMatter) return false;
        const next = reopened.doc; // already parsed with this editor's codec
        const { doc } = editor.state;
        const before = how === "outside" && !live.current.compact ? withoutChanges(editor.state) : null;
        merging.current = null;
        own.baseline = { ...reopened.baseline, earlier: filesBefore(editor.state, own, chosen), suggested: own.baseline.suggested };
        setFrontMatter(reopened.frontMatter);
        const tr = editor.state.tr.setMeta(EXTERNAL, true);
        const differs = replaceDifference(tr, 0, doc, next);
        if (chosen) {
          review.current = newReview(); // what was accepted here isn't in the file
          unsavedText.current = false;
          clearAll(tr);
        } else if (!differs) return true;
        else if (before) markChanges(tr, before);
        else if (kindOf(editor.state) !== "outside") clearChanges(tr, editor.state); // to be placed again
        if (how === "outside") markTicked(tr, doc);
        if (how) glowChanged(tr, doc);
        if (how && differs) bringIn(editor.view, tr);
        else editor.view.dispatch(tr.setMeta("addToHistory", false));
        if (chosen) latest.current.suggest(editor);
        return true;
      },
      merge: (base, theirs) => {
        const own = fidelity.current;
        if (!own || editor.isDestroyed) return "can't";
        const { state } = editor;
        const [from, to] = [base, theirs].map((text) => openDocument(text, own.codec, { previous: own.baseline }));
        // Front matter isn't in the document: only one of the two can have changed it.
        const front = own.baseline.parts.frontMatter;
        if (!from!.ok || !to!.ok || (front !== from!.frontMatter && front !== to!.frontMatter && from!.frontMatter !== to!.frontMatter)) {
          merging.current = null;
          if (kindOf(state) === "clash") editor.view.dispatch(clearChanges(state.tr, state));
          return "can't";
        }
        const same = merging.current?.base === base && merging.current.theirs === theirs;
        const decided = same ? merging.current!.decided : new Set<string>();
        const { steps, clashes, keys } = threeWay(from!.doc, state.doc, to!.doc, decided);
        if (clashes.length) {
          merging.current = { base, theirs, keys, decided };
          editor.view.dispatch(markClashes(state.tr, clashes));
          return "asks";
        }
        merging.current = null;
        const tr = state.tr.setMeta(EXTERNAL, true);
        applySteps(tr, steps);
        own.baseline = { ...to!.baseline, earlier: filesBefore(state, own, true), suggested: own.baseline.suggested };
        readBlocksAgain(tr, reread.current(tr.doc));
        if (front !== from!.frontMatter) putFields(front);
        else setFrontMatter(to!.frontMatter);
        if (!live.current.compact) markChanges(tr, withoutChanges(state));
        if (tr.docChanged) markTicked(tr, state.doc);
        if (tr.docChanged) glowChanged(tr, state.doc);
        if (tr.docChanged) bringIn(editor.view, tr);
        else editor.view.dispatch(tr);
        latest.current.suggest(editor);
        return "merged";
      },
      quoteNotes: async (ids) => {
        const own = fidelity.current;
        if (!own) return { text: null, quotes: ids.map((id) => ({ id, quote: null })) };
        placeNotes(editor.view, live.current.notes ?? []);
        const { doc } = editor.state;
        const { baseline, codec } = own; // those of this same document
        const places = placesOf(editor.state).filter(({ id }) => ids.includes(id)).sort((a, b) => a.from - b.from);
        const saved = await props.writer.current!.textForSave!();
        const text = saved.proven ? saved.text : null;
        const placed = places.map(({ id, from, to }) => ({ id, quote: quoteOf(doc, { ranges: [new SelectionRange(doc.resolve(from), doc.resolve(to))] }, text, baseline, codec) }));
        return { text, quotes: [...placed, ...ids.filter((id) => !places.some((place) => place.id === id)).map((id) => ({ id, quote: null }))] };
      },
      command: (command) => {
        if (command === "find") latest.current.openFind(false);
        else if (command === "outline") latest.current.showOutline();
        else glowAdded(editor, () => CATALOG.find(({ id }) => id === command)!.run(editor));
      },
      selected: () => {
        const { doc, selection: chosen } = editor.state;
        const own = fidelity.current;
        if (chosen.empty || !own) return null;
        // With the addresses that links in it use.
        const addresses = doc.children.filter(({ attrs }) => attrs.kind === "definition" || attrs.kind === "footnote").map(({ attrs }) => String(attrs.raw));
        // A few words of a heading or a list item are only words.
        const { $from, $to } = chosen;
        const words = $from.sameParent($to) && $from.parent.inlineContent && !$from.parent.type.spec.code && ($from.parentOffset > 0 || $to.parentOffset < $to.parent.content.size);
        const part = words ? [editor.schema.nodes.paragraph!.create(null, $from.parent.content.cut($from.parentOffset, $to.parentOffset))] : contentNodes(doc.cut(chosen.from, chosen.to));
        return [own.codec.serialize(part), ...addresses].join("\n\n");
      },
      goToNote: (id) => {
        const note = live.current.notes?.find((one) => one.id === id);
        const place = placesOf(editor.state).find((one) => one.id === id) ?? (note && findSpot(editor.state.doc, note));
        if (!place) return false;
        editor.commands.focus(null, { scrollIntoView: false });
        editor.chain().setTextSelection(place).scrollIntoView().run();
        return true;
      },
      saved: (text) => {
        // Written over the other version: there is nothing to merge any more.
        merging.current = null;
        if (kindOf(editor.state) === "clash") editor.view.dispatch(clearChanges(editor.state.tr, editor.state));
        const own = fidelity.current;
        const last = lastSave.current;
        lastSave.current = null;
        // Only if nothing was accepted since that text was made.
        if (last?.text === text && last.doc === editor.state.doc) acceptedAreSaved();
        if (!own || text === own.baseline.original) return; // unchanged bytes: same baseline
        // Re-baseline on the written text. Only new or edited blocks are parsed and
        // checked again; the whole-body parse is the one the save's proof just made.
        const reopened = openDocument(text, own.codec, { previous: own.baseline, parsed: last?.text === text ? last.proof : null, doc: last?.doc });
        if (!reopened.ok) return;
        const { frontMatter: fields } = own.baseline.parts;
        own.baseline = { ...reopened.baseline, earlier: own.baseline.earlier, suggested: own.baseline.suggested };
        if (fields !== reopened.frontMatter) putFields(fields); // a template came or went while it was being written
      },
    };
    // The writer stays registered after unmount so a closing tab can still flush its text.
  }, [editor, props.writer]);

  // With the caret in the document, React would walk all of it before every update on the page.
  useEffect(() => (editor ? hideEditable(editor.view.dom) : undefined), [editor]);

  useEffect(() => () => {
    caretHold.current?.stop();
    clearTimeout(taskShown.current);
  }, []);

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
      setGutter((current) => (current && current.top === next.top && current.after === next.after && current.left === next.left && current.block === next.block ? current : next)),
    );
    gutterTracker.current = tracker;
    const { current: held } = drag;
    return () => {
      held.cancel?.();
      tracker.dispose();
      if (gutterTracker.current === tracker) gutterTracker.current = null;
    };
  }, [editor]);

  // The checkboxes aren't React's, so it doesn't tell of them.
  useEffect(() => {
    const dom = editor?.view.dom;
    const ticked = ({ target }: Event) => {
      if (!(target instanceof HTMLInputElement) || !target.checked) return;
      sweep(target);
      if (live.current.confetti) setTimeout(() => celebrate(target)); // once the document has it
    };
    dom?.addEventListener("change", ticked);
    return () => dom?.removeEventListener("change", ticked);
  }, [editor]);

  // An image comes in softly, where it would appear at once.
  useEffect(() => {
    const dom = editor?.view.dom;
    const arrived = ({ target }: Event) => void (target instanceof HTMLImageElement && target.animate?.([{ opacity: 0 }, {}], { duration: 180 }));
    dom?.addEventListener("load", arrived, true);
    return () => dom?.removeEventListener("load", arrived, true);
  }, [editor]);

  // What a heading is scrolled to stays below the bar.
  useEffect(() => {
    const [page, top] = [container.current, bar.current];
    if (!page || !top || typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(() => page.style.setProperty("--bbmd-top", `${top.offsetHeight}px`));
    sizes.observe(top);
    return () => sizes.disconnect();
  }, [editor]);

  // The outline goes beside the text where there is room.
  useEffect(() => {
    if (!outline || !container.current || !bar.current || typeof ResizeObserver === "undefined") return;
    // Over the text only when asked for, not because it was open the last time.
    if (!asked.current && container.current.clientWidth < OUTLINE_BESIDE) return setOutline(false);
    const measure = () => setRoom({ width: container.current?.clientWidth ?? 0, bar: bar.current?.offsetHeight ?? 0 });
    const sizes = new ResizeObserver(measure);
    sizes.observe(container.current);
    sizes.observe(bar.current);
    return () => sizes.disconnect();
  }, [editor, outline]);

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
        line: signedLine(e.state), // its signs move the text, and the bar with it
        focused: e.isFocused,
        isEmpty: e.isEmpty,
        changes: outsideChanges(e.state).length,
        change: currentChange(e.state),
        kind: kindOf(e.state),
      };
    },
  });

  const changes = selection?.changes ?? 0;
  // When one comes, when it is settled in another panel, and when the marks before it are gone.
  useEffect(() => {
    if (editor) latest.current.suggest(editor);
  }, [editor, props.suggestion, changes === 0]);

  useEffect(() => {
    if (editor && props.notes) placeNotes(editor.view, props.notes);
  }, [editor, props.notes]);

  useEffect(() => {
    if (editor && props.imports) showImports(editor.view, props.imports);
  }, [editor, props.imports]);

  useEffect(() => {
    if (!editor) return;
    if (props.authors === null) clearAuthors(editor.view);
    else latest.current.showAuthors(editor, 0);
    return () => clearTimeout(authorsTimer.current);
  }, [editor, props.authors]);

  useEffect(() => {
    if (!editor) return;
    latest.current.showCommitted(editor, 0);
    return () => clearTimeout(committedTimer.current);
  }, [editor, props.committed]);

  if (!editor) return null;

  // The "+" sits beside the text but outside the editor surface, so moving onto it
  // leaves the surface. Hide it only when the pointer goes somewhere else.
  const leaveGutter = (to: EventTarget | null) => {
    if (drag.current.cancel) return;
    if (to instanceof Node && [surface, gutterButton, handle, foldButton, gitButton, taskButton].some(({ current }) => current?.contains(to))) return;
    gutterTracker.current?.leave();
    setGutter(null);
    setTask(null);
  };

  const kind = selection?.kind ?? "outside";
  const change = selection?.change ?? -1;
  const step = (by: number) => goToChange(editor.view, change < 0 ? (by > 0 ? 0 : changes - 1) : (change + by + changes) % changes);
  const [first, second] = CHOICES[kind];
  const [region, one, all] = {
    outside: ["Changes from outside", "Change", `${changes} ${changes === 1 ? "block" : "blocks"} changed outside Markwright${props.suggestion ? ". Suggestions come next." : ""}`],
    clash: ["Changed by both", "Choice", `${changes} ${changes === 1 ? "place" : "places"} changed by both`],
    suggested: ["Suggested changes", "Suggestion", `${changes} suggested ${changes === 1 ? "change" : "changes"}`],
  }[kind];
  /** Decide about the one the arrows went to, and go on to the next. */
  const settle = (run: typeof keepChanges) => {
    run(editor.view, [outsideChanges(editor.state)[change]!.id]);
    goToChange(editor.view, Math.min(change, outsideChanges(editor.state).length - 1));
  };

  const showSelectionBar = selection && !selection.empty && !selection.node && (!selection.inCode || props.onChat) && selection.focused && !menu && !prompt && !noting;
  const showLinkBubble = selection && selection.empty && selection.href && selection.focused && !menu && !prompt;

  const { compact = false } = props;
  const gitChange = gutter && !compact && editor.isEditable ? commitChangeAt(editor.state, gutter.block) : null;
  const fold = gutter && !compact ? isFolded(editor.state, gutter.block) : null;
  const blank = !!selection?.isEmpty && !unsafe && !compact;
  const outlineFloats = room.width < OUTLINE_BESIDE;
  return (
    <div ref={container} className="relative min-h-full" onKeyDown={findKeys} onDragEnter={overFiles} onDragOver={overFiles} onDrop={dropFiles}>
      <div ref={bar} className="sticky top-0 z-20 bg-background" hidden={unsafe || compact}>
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
            if (menu?.kind === "insert") return setMenu(null);
            editor.commands.focus(null, { scrollIntoView: false }); // its keys come through the text
            setMenuIndex(0);
            setMenu({ kind: "insert", at: null, anchor: { x: rect.left - box.left, y: rect.bottom - box.top + 4 } });
          }}
          onFind={() => openFind(false)}
          inserting={menu?.kind === "insert"}
          outline={outline}
          git={props.committed == null ? null : gitMarks.current}
          onGit={() => {
            gitMarks.current = !gitMarks.current;
            keepOption(NO_GIT_KEY, !gitMarks.current);
            setCommitted(null);
            showCommitted(editor, 0);
          }}
          onOutline={() => showOutline()}
        />
        <FindBar editor={editor} finding={finding} onFinding={setFinding} />
      </div>

      {outline && !unsafe && !compact ? (
        <div className="bbmd-outline-place" style={{ top: room.bar }}>
          <Outline editor={editor} floating={outlineFloats} top={room.bar} onClose={() => showOutline(false)} />
        </div>
      ) : null}

      {unsafe ? (
        <div role="alert" className="mx-auto mt-4 max-w-3xl rounded-md border border-destructive/40 px-12 py-2 text-sm">
          The editor couldn't load this file exactly, so editing is off to protect it. Use Source to edit it.
        </div>
      ) : null}

      {frontMatter ? (
        <Properties
          front={frontMatter}
          open={fieldsOpen}
          compact={compact}
          editable={!unsafe}
          onOpen={setFieldsOpen}
          onChange={(fields) => {
            putFields(fields);
            live.current.onDirty();
          }}
        />
      ) : null}

      {blank ? (
        <div className="mx-auto mt-6 max-w-3xl px-12">
          <Welcome />
        </div>
      ) : null}

      <div
        ref={surface}
        className={compact ? "relative px-4 pt-3" : `relative mx-auto max-w-3xl px-12 ${blank ? "bbmd-blank pt-3" : "pt-6"}`}
        style={outline && !outlineFloats && !compact ? { marginRight: `max(224px, calc((100% - 48rem) / 2))` } : undefined}
        onMouseLeave={(event) => leaveGutter(event.relatedTarget)}
        onMouseMove={(event) => {
          if (drag.current.cancel) return;
          gutterTracker.current?.move(event.clientY);
          pointAtTask(event);
        }}
      >
        <EditorContent editor={editor} />
      </div>

      {blank ? (
        <div className="mx-auto max-w-3xl px-12">
          <Templates onChoose={startFrom} />
        </div>
      ) : null}

      {/* Hidden, not removed, when the pointer leaves: on a long page, every element added or removed makes bb restyle the whole page. */}
      <button
        ref={gutterButton}
        type="button"
        className="bbmd-gutter bbmd-plus"
        aria-expanded={menu?.kind === "insert"}
        hidden={!gutter || (!!menu && !(menu.kind === "insert" && menu.at === gutter.after)) || !!held || unsafe || compact}
        onMouseLeave={(event) => leaveGutter(event.relatedTarget)}
        style={gutter ? { top: gutter.top, left: gutter.left } : undefined}
        title="Insert a block below"
        aria-label="Insert a block below"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (!gutter) return;
          if (menu) return setMenu(null);
          setMenuIndex(0);
          setMenu({ kind: "insert", at: gutter.after, anchor: { x: gutter.left + 22, y: gutter.top + 28 } });
        }}
      >
        <Icon name="plus" />
      </button>

      <button
        ref={handle}
        type="button"
        className="bbmd-gutter bbmd-handle"
        hidden={!gutter || !!menu || unsafe || compact}
        onMouseLeave={(event) => leaveGutter(event.relatedTarget)}
        style={gutter ? { top: gutter.top, left: gutter.left + 20 } : undefined}
        title={`Drag to move (${isMacOS() ? "⌥↑ ⌥↓" : "Alt+↑ Alt+↓"}), click for more`}
        aria-label="Move or change this block"
        aria-haspopup="listbox"
        onMouseDown={(event) => event.preventDefault()}
        onPointerDown={pressHandle}
        onClick={openBlockMenu}
      >
        <Icon name="grip" />
      </button>
      <button
        ref={foldButton}
        type="button"
        className="bbmd-gutter bbmd-fold bbmd-turns"
        hidden={fold === null || !!menu || !!held || unsafe}
        aria-expanded={fold === null ? undefined : !fold}
        onMouseLeave={(event) => leaveGutter(event.relatedTarget)}
        style={gutter ? { top: gutter.top, left: gutter.left + 46 + editor.view.dom.offsetWidth - 20 } : undefined}
        title={fold ? "Show this section" : "Fold this section"}
        aria-label={fold ? "Show this section" : "Fold this section"}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          toggleFold(editor.view, gutter!.block);
          setGutter({ ...gutter! });
        }}
      >
        <Icon name="chevron" />
      </button>
      <button
        ref={gitButton}
        type="button"
        className="bbmd-gutter bbmd-git-button"
        hidden={!gitChange || !!menu || !!held || unsafe}
        onMouseLeave={(event) => leaveGutter(event.relatedTarget)}
        style={gutter ? { top: gutter.top + (task ? 26 : 0), left: gutter.left + 46 + editor.view.dom.offsetWidth + 8 } : undefined}
        title={gitChange?.from === gitChange?.to ? "Something was here in the last commit. See it" : "Changed since the last commit. See what was here"}
        aria-label="See what was here in the last commit"
        aria-haspopup="dialog"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => gitChange && openCommitted(gitChange)}
      >
        <Icon name="changes" />
      </button>
      <div className="bbmd-held" hidden={!held} style={held ?? undefined} />
      <div className="bbmd-drop" hidden={!drop} style={drop ?? undefined} />

      <button
        ref={taskButton}
        type="button"
        className="bbmd-task"
        hidden={!task || !!menu || unsafe}
        data-state={task?.state}
        onMouseLeave={(event) => leaveGutter(event.relatedTarget)}
        style={task ? { top: task.top, left: task.left } : undefined}
        title="Tell the agent in this chat to do this task"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => void startTask()}
      >
        <span aria-live="polite">{task?.state ? TASK_TEXT[task.state] : "Send to agent"}</span>
        <Icon name="send" />
      </button>

      {/* Below the text, so the page doesn't move when one comes. */}
      <div className="bbmd-bottom">
        {compact || unsafe ? null : <TableTools editor={editor} />}
        <div role="region" aria-label={region} className="bbmd-dock" hidden={changes === 0} onMouseDown={(event) => event.preventDefault()}>
          <span aria-live="polite" className="bbmd-dock-text">
            {change >= 0 ? `${one} ${change + 1} of ${changes}` : all}
          </span>
          <button type="button" className="bbmd-tool bbmd-square" aria-label="Previous change" title="Previous change" onClick={() => step(-1)}>
            <Icon name="up" />
          </button>
          <button type="button" className="bbmd-tool bbmd-square" aria-label="Next change" title="Next change" onClick={() => step(1)}>
            <Icon name="down" />
          </button>
          <span className="bbmd-dock-group" hidden={change < 0}>
            <button type="button" className="bbmd-tool bbmd-yes" onClick={() => settle(first.run)}>
              <Icon name="tick" />{first.label}
            </button>
            <button type="button" className="bbmd-tool" onClick={() => settle(second.run)}>
              <Icon name="undo" />{second.label}
            </button>
          </span>
          <span aria-hidden className="bbmd-divider" />
          <button type="button" className="bbmd-tool bbmd-yes" onClick={() => first.run(editor.view)}>
            {first.all}
          </button>
          <button type="button" className="bbmd-tool" onClick={() => second.run(editor.view)}>
            {second.all}
          </button>
        </div>
      </div>

      {menu ? <CatalogMenu label={menu.kind === "block" ? "This block" : menu.kind === "emoji" ? "Emoji" : "Insert block"} anchor={menu.anchor} above={"query" in menu && menu.above} items={itemsFor(menu)} index={menuIndex} query={"query" in menu ? menu.query : ""} typed={"query" in menu} onHover={setMenuIndex} onChoose={choose} /> : null}

      {showSelectionBar ? (() => {
        const above = () => anchorAt(editor, selection.from!, container.current, false);
        // Without the toolbar there may be no room above the first line.
        const below = compact && (above()?.y ?? 0) < 36;
        const measure = below ? () => anchorAt(editor, selection.from!, container.current) : above;
        const anchor = measure();
        return anchor ? <SelectionBar anchor={anchor} measure={measure} below={below} editor={editor} format={!selection.inCode} onChat={props.onChat && toChat} onNote={props.onNote && startNote} onLink={() => openPrompt("link", String(editor.getAttributes("link").href ?? ""))} /> : null;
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

      {piece ? <PieceForm key={piece.form.title} anchor={piece.anchor} form={piece.form} onApply={applyPiece} onOpen={piece.form.href ? () => openHref(piece.form.href!) : undefined} onClose={closePiece} /> : null}

      {committed ? <CommittedBox anchor={committed.anchor} patch={committed.patch} back={committed.change.old[0] === committed.change.old[1] ? "Remove this" : "Put this back"} onBack={putCommittedBack} onClose={() => setCommitted(null)} /> : null}

      {noting ? <NoteForm anchor={noting} onSubmit={addNote} onClose={closeNote} /> : null}

      {prompt ? (
        <UrlPrompt
          anchor={prompt.anchor}
          label={prompt.kind === "link" ? "Link address" : "Image address"}
          placeholder={prompt.kind === "link" ? "https://… or ./other.md or #heading" : "https://… or ./images/picture.png"}
          initial={prompt.initial}
          validate={(url) => (!url || isAllowedUri(url) ? null : URL_HELP)}
          onSubmit={submitPrompt}
          onRemove={prompt.kind === "link" && prompt.initial ? () => submitPrompt("") : undefined}
          onClose={closePrompt}
          suggest={prompt.kind === "link" ? linkIdeas : undefined}
          typed={!!prompt.typed}
        />
      ) : null}
    </div>
  );
}
