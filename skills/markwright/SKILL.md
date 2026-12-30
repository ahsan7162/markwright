---
name: markwright
description: The user's Markdown files, and their sheets (.xlsx, .csv), Word documents (.docx), presentations (.pptx), JSON, SQLite and text files, may be open in the Markwright editor. Use when writing or editing .md files the user will read or edit in bb, so the file stays visually editable and your edits don't collide with theirs, and when a message points at a place in one of the other files or has notes on it. After you write a plan or another .md file for the user, put ::markwright{path="docs/plan.md"} on a line of its own in your reply, and they can read, tick and edit it right in the chat.
---

# Writing Markdown for the Markwright editor

Markwright opens `.md`, `.markdown`, `.mdx` and `.mdc` files in the side panel as a rich document
(the "Markwright" file opener). The user edits it like a Word or Notion page; the
file on disk stays plain Markdown, and a save rewrites only the blocks they changed.

## Syntax that renders well and stays editable

- Headings, paragraphs, **bold**, *italic*, ~~strike~~, `inline code`, links, images.
- Bulleted, numbered and task lists (`- [ ]` / `- [x]`).
- GitHub pipe tables.
- Fenced code blocks with a language (```` ```ts ````).
- Mermaid diagrams as ```` ```mermaid ```` fences; they render as diagrams.
- GitHub callouts:

  ```markdown
  > [!NOTE]
  > Text of the note.
  ```

  Types: `NOTE`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION`.
- YAML front matter at the top is shown as a form.
- Footnotes (`[^1]` and `[^1]: …`), reference-style links (`[text][ref]` and `[ref]: url`), and math as `$x_1$` or
  `$$ … $$`.
- Raw HTML is kept byte-for-byte. A block of it (`<p align>`, `<table>`, `<picture>`), and a line of only tags with an
  `<img>` in them, is shown as it looks, with images of the project only. The user edits it in the source.
- Tags inside a line of text are shown as source. In MDX, so are tags on lines of their own, `import` and `export` lines and `{code}`.

## Syntax that turns rich editing off for the whole file

The editor opens these files read-only in bb's normal preview (the user can still
edit the source):

- Files larger than 4 MB.

Prefer the editable forms when you create or restructure a document the user will edit.

## Checking a document

After you create or restructure a document the user will edit, check it:

```bash
bb markwright check docs/plan.md
```

It says whether the file opens for visual editing. If it doesn't (exit code 1), it says why and
how to fix that. If it does, it lists the parts that show only as source, with their lines: leave
those that belong there, and change the ones the user has to edit. There is no need to run it after
every small edit.

## When the user has the file open

- The editor shows a change to the file as soon as it is written. If the user has no unsaved edits, your
  change appears in place, marked block by block. They can undo any single block, or all with ⌘Z, so read
  the file again before you edit it again, and don't put back what they undid.
- If they do have unsaved edits, yours and theirs are merged. Where you both changed the same
  block, they choose, and nothing is saved until they do. So the file may soon differ from
  what you wrote: read it again before you edit it again.
- A message with `docs/plan.md:12-14` and quoted lines below it is a part they selected in the
  editor. It is about that part. "(not saved yet)" means the file on disk doesn't have their
  last edits, so find the place by the quote and not by the line numbers.
- A message with **Note 12**, **Note 13** and so on is the user's review of a document. Each note
  is about the text quoted with it. Deal with all of them, and mark each one done when it is, also
  when the answer is that nothing has to change: `bb markwright done 12 13`. The user sees that in
  the editor. Don't mark a note you didn't deal with; say why instead.
- With "Save automatically" off, the user's edits reach the file only when they press Save.
- Make small, targeted edits rather than rewriting the whole file, so untouched blocks
  (and the user's place in the document) stay put.

## Files that aren't Markdown

Sheets, Word documents, presentations, JSON, SQLite databases and text files open in Markwright, too.
What you write shows at once. The user sees one bar, "This file was changed outside Markwright", and can take
all of it back with Undo: if the file is as it was before, they did, so don't write it again without asking.

A message names the place in brackets, with what is there quoted below it:

| File | Place | How it is counted |
|---|---|---|
| Sheet | `Sheet1!B2:C9`, in a CSV file `B2:C9` | as in Excel; the first line of a CSV file is row 1 |
| Word | `paragraph 12, under “Costs”` | from 1, only paragraphs of the page itself: `doc.paragraphs[11]` in python-docx |
| Word table | `table 2, row 3, column 1` | from 1: `doc.tables[1].cell(2, 0)` |
| Slides | `slide 3, shape “Title 1” (id 2)` | slides from 1 with hidden ones; the id is `shape.shape_id` in python-pptx |
| JSON | `$.users[0].name`, rows of a table as `$.users[2:5]` | from 0; the last row is not in it |
| JSON on each line (`.jsonl`) | `line 4, $.name` | lines from 1, then as JSON in that line |
| SQLite | the table, and the rows | the user can't edit the database there |
| Text | `line 4`, `lines 4-9` | from 1 |

- Go by the quote when the place doesn't fit it: the file may have changed since.
- Notes (**Note 12**) work as for Markdown: `bb markwright done 12`. Their quotes are from when each was written.
- Change only the part they mean, with a library that keeps the rest of the file: python-docx, python-pptx, or
  openpyxl for Excel. Don't make the file anew.
- **openpyxl removes text boxes, shapes and sparklines** (small charts in a cell) when it saves, without an error.
  Look for them first: `unzip -p file.xlsx 'xl/drawings/*.xml' 'xl/worksheets/*.xml' | grep -cE '<xdr:(sp|cxnSp)[ >]|sparklineGroup'`.
  If there are any, tell the user what would be lost, and ask before you save.
- When the user asks for suggestions in a Word document, write tracked changes (`w:ins`, `w:del` with an author
  and a date). They accept or reject each one in Markwright. `bb markwright propose` is only for Markdown.

## Showing a document in your reply

After you wrote a plan, a checklist or another Markdown file the user should read, put this on a
line of its own in your reply:

```
::markwright{path="docs/plan.md"}
```

- The user sees the document as a small card, can tick its checkboxes and edit it, and can open it
  in a tab. So don't repeat its text in the reply.
- Write the file first. `path` is from the workspace's top folder, or a full path inside the
  workspace or the thread's storage. A file elsewhere shows only a button to open it.
- The card always shows the file as it is now. One card for a document is enough; don't add one
  after each small edit.
- What the user ticks or changes there is saved to the file, so read it again before you go on.

## Suggesting changes instead of making them

When the user asks for suggestions, or wants to approve changes before they happen, don't
edit the file. Make two copies, edit one, and propose it:

```bash
cp plan.md /tmp/plan.base.md
cp plan.md /tmp/plan.new.md
# edit /tmp/plan.new.md, then:
bb markwright propose plan.md --from /tmp/plan.new.md --base /tmp/plan.base.md
```

- Each changed block shows in the document with Accept and Reject. The file changes only
  when the user accepts, so read it again before you rely on it or edit it.
- The user sees nothing until the file is open in Markwright: open it for them with
  `bb thread open plan.md` if it may not be.
- `--base` is how Markwright tells your changes from what the user typed meanwhile.
- Leave the front matter as it is; a change there can't be suggested.
- A new proposal replaces the one that still waits for the same file.
- Otherwise, edit files directly as usual.

To show the user a file, open it in the thread's side panel with `bb thread open <path>`.
