import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";
import { glowAdded } from "./glow";
import { isFocusMode, toggleFocusMode } from "./focus-mode";
import { Icon, type IconName } from "./icons";
import { hasLineSigns, toggleLineSigns } from "./line-signs";
import { alignColumns, columnAlign, sortRows } from "./table-tools";
import { Tips, wordsAndKeys } from "./Tips";
import { wordCount } from "./words";

const BLOCK_TYPES = [
  { value: "paragraph", label: "Text" },
  { value: "h1", label: "Heading 1" },
  { value: "h2", label: "Heading 2" },
  { value: "h3", label: "Heading 3" },
  { value: "h4", label: "Heading 4" },
  { value: "h5", label: "Heading 5" },
  { value: "h6", label: "Heading 6" },
  { value: "codeBlock", label: "Code block" },
] as const;

function currentBlock(editor: Editor): string {
  for (let level = 1; level <= 6; level += 1) if (editor.isActive("heading", { level })) return `h${level}`;
  if (editor.isActive("codeBlock")) return "codeBlock";
  return "paragraph";
}

function setBlock(editor: Editor, value: string) {
  const chain = editor.chain().focus();
  if (value === "paragraph") chain.setParagraph().run();
  else if (value === "codeBlock") chain.setCodeBlock().run();
  else chain.setHeading({ level: Number(value.slice(1)) as 1 | 2 | 3 | 4 | 5 | 6 }).run();
}

function Tool(props: { icon: IconName; title: string; /** Null: it isn't on or off. */ active?: boolean | null; run(): void; disabled?: boolean; danger?: boolean; /** Its name in the More menu. In the bar only its picture shows. */ label?: string }) {
  const { title, label } = props;
  const keys = wordsAndKeys(title)[1];
  return (
    <button
      type="button"
      data-tip={title}
      aria-label={title}
      aria-pressed={props.active ?? undefined}
      disabled={props.disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={props.run}
      className={`bbmd-tool bbmd-square ${props.danger ? "bbmd-danger" : ""}`}
    >
      <Icon name={props.icon} />
      {label ? <span className="bbmd-more-word">{label}</span> : null}
      {label && keys ? <small className="bbmd-more-word">{keys}</small> : null}
    </button>
  );
}

const divider = <span aria-hidden className="bbmd-divider" />;

export function Toolbar(props: { editor: Editor; onLink(): void; onInsert(anchor: HTMLElement): void; onImage(anchor: HTMLElement): void; /** Its menu is open. */ inserting: boolean; onFind(): void; outline: boolean; onOutline(): void; /** Null: nothing to compare with. */ git: boolean | null; onGit(): void }) {
  const { editor } = props;
  const bar = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const insert = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      block: currentBlock(e),
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      strike: e.isActive("strike"),
      code: e.isActive("code"),
      link: e.isActive("link"),
      mark: e.isActive("mark"),
      kbd: e.isActive("kbd"),
      sup: e.isActive("sup"),
      sub: e.isActive("sub"),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      task: e.isActive("taskList"),
      quote: e.isActive("blockquote"),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
      words: wordCount(e.state),
      focusMode: isFocusMode(e.state),
      lineSigns: hasLineSigns(e.state),
    }),
  });

  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => void (!more.current?.contains(event.target as Node) && !(event.target as Element).closest?.("[data-open]") && setOpen(false));
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      if (bar.current?.contains(document.activeElement)) more.current?.focus();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);

  const chain = () => editor.chain().focus();

  return (
    <div ref={bar} className="bbmd-bar relative border-b border-border">
      <Tips bar={bar} dom={editor.view.dom} />
      <div role="toolbar" aria-label="Formatting" className="bbmd-tools">
        <select aria-label="Block type" data-tip="Block type" value={state.block} onChange={(event) => setBlock(editor, event.target.value)} className="bbmd-picker bbmd-block-type">
          {BLOCK_TYPES.map((type) => (
            <option key={type.value} value={type.value}>
              {type.label}
            </option>
          ))}
        </select>
        {divider}
        <Tool icon="bold" title="Bold (⌘B)" active={state.bold} run={() => chain().toggleBold().run()} />
        <Tool icon="italic" title="Italic (⌘I)" active={state.italic} run={() => chain().toggleItalic().run()} />
        <Tool icon="inline-code" title="Inline code (⌘E)" active={state.code} run={() => chain().toggleCode().run()} />
        <Tool icon="link" title="Link (⌘K)" active={state.link} run={props.onLink} />
        {divider}
        <Tool icon="bullet" title="Bulleted list" active={state.bullet} run={() => chain().toggleBulletList().run()} />
        <Tool icon="numbered" title="Numbered list" active={state.ordered} run={() => chain().toggleOrderedList().run()} />
        <Tool icon="checklist" title="Checklist" active={state.task} run={() => chain().toggleTaskList().run()} />
        {divider}
        <button
          ref={insert}
          type="button"
          data-tip="Insert a block, diagram, callout or template"
          aria-expanded={props.inserting}
          aria-label="Insert"
          aria-haspopup="listbox"
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => props.onInsert(event.currentTarget)}
          className="bbmd-tool bbmd-insert"
        >
          <Icon name="plus" className="bbmd-plus" />
          <span className="bbmd-wide">Insert</span>
        </button>
        <button
          ref={more}
          type="button"
          data-tip="More tools"
          aria-label="More tools"
          aria-expanded={open}
          data-on={state.strike || state.mark || state.quote || state.kbd || state.sup || state.sub || state.lineSigns || state.focusMode || undefined}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setOpen(!open)}
          className="bbmd-tool bbmd-square bbmd-more-button"
        >
          <Icon name="more" />
        </button>
        {/* One set of buttons: in the bar where it is wide enough, else what "More" opens. */}
        <span className="bbmd-more" data-open={open || undefined} onClick={() => setOpen(false)}>
          <span aria-hidden className="bbmd-divider bbmd-wide" />
          <Tool icon="strike" title="Strikethrough (⌘⇧X)" label="Strikethrough" active={state.strike} run={() => chain().toggleStrike().run()} />
          <Tool icon="highlight" title="Highlight (⌘⇧H)" label="Highlight" active={state.mark} run={() => chain().toggleMark("mark").run()} />
          <Tool icon="quote" title="Quote" label="Quote" active={state.quote} run={() => chain().toggleBlockquote().run()} />
          <Tool icon="key" title="Keyboard key" label="Keyboard key" active={state.kbd} run={() => chain().toggleMark("kbd").run()} />
          <Tool icon="sup" title="Raised text" label="Raised text" active={state.sup} run={() => chain().unsetMark("sub").toggleMark("sup").run()} />
          <Tool icon="sub" title="Lowered text" label="Lowered text" active={state.sub} run={() => chain().unsetMark("sup").toggleMark("sub").run()} />
          {divider}
          <Tool icon="table" title="Insert table" label="Table" run={() => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()} />
          <Tool icon="image" title="Insert image" label="Image" run={() => props.onImage(insert.current!)} />
          {divider}
          <Tool icon="signs" title="Show Markdown signs on the line you are in" label="Markdown signs" active={state.lineSigns} run={() => toggleLineSigns(editor)} />
          <Tool icon="focus" title="Focus mode: fade all but the block you are in" label="Focus mode" active={state.focusMode} run={() => toggleFocusMode(editor)} />
          {props.git === null ? null : <Tool icon="changes" title="Mark what changed since the last commit" label="Changes since commit" active={props.git} run={props.onGit} />}
          {/* A width of its own: selecting some text must not move the buttons. */}
          <span className="bbmd-words" title="Words, and the time to read them at 200 a minute. Diagrams, HTML tags and the properties at the top don't count.">
            {state.words}
          </span>
        </span>
        <span className="bbmd-tools-end">
          <Tool icon="outline" title="Outline: the headings of this file" active={props.outline} run={props.onOutline} />
          <Tool icon="search" title="Find and replace (⌘F)" run={props.onFind} />
          <Tool icon="undo" title="Undo (⌘Z)" run={() => chain().undo().run()} disabled={!state.canUndo} />
          <Tool icon="redo" title="Redo (⌘⇧Z)" run={() => chain().redo().run()} disabled={!state.canRedo} />
        </span>
      </div>
    </div>
  );
}

/** What can be done with the table the caret is in. At the bottom, so the page doesn't move when it comes. */
export function TableTools({ editor }: { editor: Editor }) {
  const bar = useRef<HTMLDivElement>(null);
  const state = useEditorState({ editor, selector: ({ editor: e }) => ({ table: e.isActive("table"), align: columnAlign(e.state) }) });
  const chain = () => editor.chain().focus();
  const sort = (back: boolean) => chain().command(({ tr, state: now }) => (sortRows(tr, now, back), true)).run();
  return (
    // Hidden, not removed: on a long page, every element added or removed makes bb restyle the whole page.
    <div ref={bar} role="toolbar" aria-label="Table" className="bbmd-dock" hidden={!state.table}>
      <Tips bar={bar} dom={editor.view.dom} up />
      <Tool icon="row-above" title="Insert row above" run={() => glowAdded(editor, () => chain().addRowBefore().run())} />
      <Tool icon="row-below" title="Insert row below" run={() => glowAdded(editor, () => chain().addRowAfter().run())} />
      <Tool icon="column-left" title="Insert column left" run={() => chain().addColumnBefore().run()} />
      <Tool icon="column-right" title="Insert column right" run={() => chain().addColumnAfter().run()} />
      {divider}
      {(["left", "center", "right"] as const).map((align) => (
        <Tool key={align} icon={align} title={`Align column ${align}`} active={state.align === align} run={() => chain().command(({ tr, state: now }) => (alignColumns(tr, now, state.align === align ? null : align), true)).run()} />
      ))}
      {divider}
      <Tool icon="sort-down" title="Sort by this column, A to Z" run={() => sort(false)} />
      <Tool icon="sort-up" title="Sort by this column, Z to A" run={() => sort(true)} />
      {divider}
      <Tool icon="delete-row" title="Delete row" danger run={() => chain().deleteRow().run()} />
      <Tool icon="delete-column" title="Delete column" danger run={() => chain().deleteColumn().run()} />
      <Tool icon="delete" title="Delete table" danger run={() => chain().deleteTable().run()} />
    </div>
  );
}
