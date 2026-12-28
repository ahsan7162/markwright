import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";
import { useRef, type ReactNode } from "react";
import { glowAdded } from "./glow";
import { isFocusMode, toggleFocusMode } from "./focus-mode";
import { hasLineSigns, toggleLineSigns } from "./line-signs";
import { alignColumns, columnAlign, sortRows, type Align } from "./table-tools";
import { Tips } from "./Tips";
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

const ALIGN: Record<Align, string> = { left: "Left", center: "Center", right: "Right" };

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

export function Toolbar(props: { editor: Editor; onLink(): void; onInsert(anchor: HTMLElement): void; onImage(anchor: HTMLElement): void; /** Its menu is open. */ inserting: boolean; onFind(): void; outline: boolean; onOutline(): void; /** Null: nothing to compare with. */ git: boolean | null; onGit(): void }) {
  const { editor } = props;
  const bar = useRef<HTMLDivElement>(null);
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
      table: e.isActive("table"),
      align: columnAlign(e.state),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
      words: wordCount(e.state),
      focusMode: isFocusMode(e.state),
      lineSigns: hasLineSigns(e.state),
    }),
  });

  const button = (label: ReactNode, title: string, active: boolean | null, run: () => void, className = "", disabled = false) => (
    <button
      type="button"
      data-tip={title}
      aria-label={title}
      aria-pressed={active ?? undefined}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={run}
      className={`h-7 min-w-7 rounded px-1.5 text-sm text-muted-foreground hover:bg-state-hover hover:text-foreground disabled:opacity-40 aria-pressed:bg-state-active aria-pressed:text-foreground ${className}`}
    >
      {label}
    </button>
  );
  const divider = <span aria-hidden className="mx-1 h-4 w-px bg-border" />;
  const chain = () => editor.chain().focus();

  return (
    <div ref={bar} className="relative border-b border-border">
      <Tips bar={bar} dom={editor.view.dom} />
      <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-0.5 px-3 py-1.5">
        <select
          aria-label="Block type"
          value={state.block}
          onChange={(event) => setBlock(editor, event.target.value)}
          className="h-7 rounded border border-border bg-transparent px-1.5 text-sm"
        >
          {BLOCK_TYPES.map((type) => (
            <option key={type.value} value={type.value}>
              {type.label}
            </option>
          ))}
        </select>
        {divider}
        {button("B", "Bold (⌘B)", state.bold, () => chain().toggleBold().run(), "font-bold")}
        {button("I", "Italic (⌘I)", state.italic, () => chain().toggleItalic().run(), "italic")}
        {button("S", "Strikethrough (⌘⇧X)", state.strike, () => chain().toggleStrike().run(), "line-through")}
        {button("<>", "Inline code (⌘E)", state.code, () => chain().toggleCode().run(), "font-mono text-xs")}
        {button(<Icon name="Link" aria-hidden className="bbmd-icon" />, "Link (⌘K)", state.link, props.onLink)}
        {button("H", "Highlight (⌘⇧H)", state.mark, () => chain().toggleMark("mark").run(), "bbmd-highlight-button")}
        {button(<kbd className="bbmd-key">K</kbd>, "Keyboard key", state.kbd, () => chain().toggleMark("kbd").run())}
        {button("x²", "Raised text", state.sup, () => chain().unsetMark("sub").toggleMark("sup").run())}
        {button("x₂", "Lowered text", state.sub, () => chain().unsetMark("sup").toggleMark("sub").run())}
        {divider}
        {button("•", "Bulleted list", state.bullet, () => chain().toggleBulletList().run())}
        {button("1.", "Numbered list", state.ordered, () => chain().toggleOrderedList().run())}
        {button("☑", "Checklist", state.task, () => chain().toggleTaskList().run())}
        {button("❝", "Quote", state.quote, () => chain().toggleBlockquote().run())}
        {divider}
        {button(<><Icon name="GridView" aria-hidden className="bbmd-icon" /> Table</>, "Insert table", null, () => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run())}
        <button
          type="button"
          data-tip="Insert image"
          aria-label="Insert image"
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => props.onImage(event.currentTarget)}
          className="h-7 rounded px-1.5 text-sm text-muted-foreground hover:bg-state-hover hover:text-foreground"
        >
          ▣ Image
        </button>
        <button
          type="button"
          data-tip="Insert a block, diagram, callout or template"
          aria-expanded={props.inserting}
          aria-label="Insert"
          aria-haspopup="listbox"
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => props.onInsert(event.currentTarget)}
          className="h-7 rounded px-2 text-sm text-muted-foreground hover:bg-state-hover hover:text-foreground"
        >
          <Icon name="Plus" aria-hidden className="bbmd-icon bbmd-plus" /> Insert
        </button>
        <span className="flex min-w-0 flex-auto items-center justify-end gap-0.5">
          {/* A width of its own, not `basis-40`: the row around it would go by the text, and selecting some would move the buttons to another row. */}
          <span
            title="Words, and the time to read them at 200 a minute. Diagrams, HTML tags and the properties at the top don't count."
            className="w-40 min-w-0 grow truncate px-1.5 text-right text-xs text-muted-foreground"
          >
            {state.words}
          </span>
          {props.git === null ? null : button("±", "Mark what changed since the last commit", props.git, props.onGit)}
          {button("☰", "Outline: the headings of this file", props.outline, props.onOutline)}
          {button("#", "Show Markdown signs on the line you are in", state.lineSigns, () => toggleLineSigns(editor), "font-mono")}
          {button("◎", "Focus mode: fade all but the block you are in", state.focusMode, () => toggleFocusMode(editor))}
          {button(<><Icon name="Search" aria-hidden className="bbmd-icon" /> Find</>, "Find and replace (⌘F)", null, props.onFind)}
          {button(<Icon name="ArrowTurnBackward" aria-hidden className="bbmd-icon" />, "Undo (⌘Z)", null, () => chain().undo().run(), "", !state.canUndo)}
          {button(<Icon name="ArrowTurnForward" aria-hidden className="bbmd-icon" />, "Redo (⌘⇧Z)", null, () => chain().redo().run(), "", !state.canRedo)}
        </span>
      </div>
      {state.table ? (
        <div role="toolbar" aria-label="Table" className="flex flex-wrap items-center gap-0.5 border-t border-border px-3 py-1 text-xs">
          <span className="mr-1 text-muted-foreground">Table</span>
          {button("Row ↑", "Insert row above", null, () => glowAdded(editor, () => chain().addRowBefore().run()), "text-xs")}
          {button("Row ↓", "Insert row below", null, () => glowAdded(editor, () => chain().addRowAfter().run()), "text-xs")}
          {button("Col ←", "Insert column left", null, () => chain().addColumnBefore().run(), "text-xs")}
          {button("Col →", "Insert column right", null, () => chain().addColumnAfter().run(), "text-xs")}
          {divider}
          {(["left", "center", "right"] as const).map((align) => (
            <span key={align}>{button(ALIGN[align], `Align column ${align}`, state.align === align, () => chain().command(({ tr, state: now }) => (alignColumns(tr, now, state.align === align ? null : align), true)).run(), "text-xs")}</span>
          ))}
          {button("Sort ↓", "Sort by this column, A to Z", null, () => chain().command(({ tr, state: now }) => (sortRows(tr, now, false), true)).run(), "text-xs")}
          {button("Sort ↑", "Sort by this column, Z to A", null, () => chain().command(({ tr, state: now }) => (sortRows(tr, now, true), true)).run(), "text-xs")}
          {divider}
          {button("Delete row", "Delete row", null, () => chain().deleteRow().run(), "text-xs")}
          {button("Delete column", "Delete column", null, () => chain().deleteColumn().run(), "text-xs")}
          {button("Delete table", "Delete table", null, () => chain().deleteTable().run(), "text-xs text-destructive")}
        </div>
      ) : null}
    </div>
  );
}
