# Markdown

Opens `.md`, `.markdown`, `.mdx` and `.mdc` files as a page you write on, with no syntax to type. What an agent changes in it is in [Working with agents](agents.md), and how it is saved in [Saving and history](saving.md).

![A Markdown file open as a formatted page](../screenshots/1-overview.png)

**On this page:** [Write](#write) · [Tables](#tables) · [Code, diagrams and formulas](#code-diagrams-and-formulas) · [Checklists and status](#checklists-and-status) · [Links and footnotes](#links-and-footnotes) · [Properties and MDX](#properties-and-mdx) · [Find your way](#find-your-way) · [See what changed](#see-what-changed) · [Export](#export) · [What it can't edit visually](#what-it-cant-edit-visually)

## Write

### Add a block

**Type `/`** on an empty line, or click **`+`** beside a block, or **+ Insert** in the
toolbar to add any block:

- text and headings 1–6
- quotes and dividers
- bulleted, numbered and check lists
- tables and code blocks
- eight Mermaid diagram starters (flowchart, sequence, class, state, ER, Gantt, pie, mind map)
- five GitHub callouts (Note, Tip, Important, Warning, Caution)
- images
- seventeen document templates: README, meeting notes, ADR, PRD, RFC, changelog, bug report, runbook,
  PR description, postmortem, weekly status, and for agents `AGENTS.md`, a skill, a Cursor rule and a spec
  in three files (requirements, design, tasks). The skill and the Cursor rule have fields that only work at the
  top of a file, so they are offered for an empty file only. Fill the fields in under **Source**

The menu also finds a block when you mistype it (`/tbl` or `/tabel` for a table), and shows the five you used
last first. If it took a word that you wanted to keep, ⌘Z brings the word back.

![The menu of blocks that opens when you type a slash](../screenshots/2-slash-menu.png)

![The templates on an empty page](../screenshots/5-templates.png)

### Images

**Paste or drop an image:** a screenshot, or image files. Markwright saves it in an `assets` folder next to the
document and shows it there. A pasted screenshot is named by its time, such as `image-2026-12-28-154501.png`.
A file with the same name is never replaced: the new one gets `-2`. PNG, JPEG, GIF, WebP, AVIF and SVG, up to
20 MB each. ⌘Z takes the image out of the text, but its file stays in the folder.

### Emoji

**Type `:`** after a space to add an emoji: `:ta` finds 🎉, and so does `:party`. Pick one with the arrows and
Enter, or type a whole name or word, such as `:rocket:`. The names are GitHub's, and some usual words work, too. The file gets the emoji itself. To
keep a name as text, press ⌘Z right after it changed. Names that are in a file already stay as they are.

### Format text

Use the toolbar, or the bubble that appears over a selection. In a narrow panel, the toolbar keeps what is
used less under **⋯** (**More tools**).

- ⌘B bold, ⌘I italic, ⌘⇧X strikethrough, ⌘E inline code, ⌘⇧H highlight
- ⌘K link, ⌘\\ clear formatting, ⌘⌥1–6 headings
- The toolbar also has keyboard keys, such as <kbd>Ctrl</kbd>, and small raised or lowered text: 10<sup>2</sup>,
  H<sub>2</sub>O. They are saved as `<kbd>`, `<sup>` and `<sub>`, which GitHub shows
- Type `==text==` to highlight it. It is saved so, as Obsidian does it, or as `<mark>` for a part of a word. GitHub
  shows the `==` signs. Code such as `a==b && c==d` stays as it is
- ⌘F find, ⌘⌥F replace (Ctrl+F and Ctrl+H on Windows and Linux)
- Markdown shortcuts (`# `, `- `, `[ ] `, `> `, ```` ``` ````) still work

### Move, copy or change a block

Point at it and use the handle with six dots beside it. Drag it to move the
block; a blue line shows where it goes, and Esc stops. Click it to duplicate or delete the block, or to
turn it into text, a heading, a quote, a list or a code block. In a list it takes one item, with all
that is inside it. A block goes above or below another one: not into a quote, a table or an item,
though an item can go into the list inside another item. The menu offers only what loses nothing, so
tables, diagrams and callouts can only be duplicated or deleted. Turning one item into another kind
of list turns the whole list.

- ⌥↑ and ⌥↓ move the block or item the cursor is in, one step at a time. At the end of its list an item
  goes on to the next place, and into the next list if that is of the same kind
- ⌘D duplicates it, and the cursor goes to the copy (Alt+↑, Alt+↓ and Ctrl+D on Windows and Linux)
- One block at a time: with text selected in more than one, these keys do nothing

### Paste

What comes from a web page or Google Docs turns into clean Markdown. Headings, lists, checkboxes,
links, tables and code with its language stay; colors, fonts and tracking of links through Google go.

- Cells from a spreadsheet become a table, and the first row is its header. With the cursor in a table
  they go over its cells. Merged cells are split, because Markdown has none
- A web address pasted over selected text links that text
- ⇧⌘V pastes only the text
- Pictures inside what you paste are kept only when they have an address on the web. Lists from Word come
  in as lines of text

## Tables

Tab moves to the next cell; Tab in the last cell adds a row. A
bar at the bottom of the page adds or removes rows and columns, aligns a column (press again to undo that) and sorts the rows by
the column with the caret: numbers by size, empty cells last, and the header stays. Selected cells are
copied as cells, so they paste into Excel, Google Sheets or Numbers. A new alignment changes only the
line below the header in the file.

## Code, diagrams and formulas

- **Code blocks:** point at one to choose its language or copy it. When it has no language and Markwright
  recognizes one, a button such as `python?` sets it; until you press it, only the colors on screen use it. In a
  `diff` block, added lines are green and removed ones red. A block of more than 30 lines shows the first
  20, with **Show all** below, and opens by itself when the cursor goes in or Find finds something there.
- **Large diagrams:** point at one and press the button with two arrows to see it full screen. Pinch or ⌘-scroll to zoom, drag to move.
- **Mermaid:** diagrams render in place through bb's own renderer. **Edit diagram**
  shows the source, and the diagram updates as you type.
- **Formulas:** `$x_1$` in a line and `$$` blocks are drawn as math, by bb's own renderer. Click one to change it.
  Prices, such as $5 and $10, stay text.
- A **folder tree** written as text (`├──` and `└──` lines in a code block without a language) is drawn as
  one: joined lines, icons, bold folders. You edit its text as before, and the file keeps it as it is. Diagrams
  and trees of decisions, which have the same lines, stay plain code, and so does a tree with a line that is
  no file or folder.
- **HTML** such as `<p align="center">`, `<table>`, `<picture>` or a linked `<img>` on a line of its own is shown as it looks. It is in
  a sealed frame: no scripts, no links, and nothing from the internet, only images of the project. **Show code** shows its source.

## Checklists and status

- A heading with a checklist below it shows **how much is done**: a bar and "7 of 12 done". It counts every
  box up to the next heading of its level or a higher one, so the title counts the whole plan. When an
  agent ticks a box, its line lights up for 2 seconds, in a card in the chat too. Numbered items (`1. [ ]`) aren't
  checkboxes here, so they don't count.
- **Status words** show as colored labels: DONE, PASS, PASSED and ✅ in green, FAIL, FAILED, BLOCKED and ❌
  in red, TODO in amber, WIP and IN PROGRESS in blue. Only in capitals, and not in code. The text in the
  file stays as it is.
- **Checklists:** tick the last open box of a list for a little confetti. Turn it off with **Celebrate finished
  checklists** in Markwright's settings in bb. With the system's "Reduce motion" on, nothing moves.

## Links and footnotes

- **Links:** ⌘-click opens a link. Relative `.md` links open in this editor, and
  `#heading` links scroll to the heading. The names of headings are GitHub's: `#my_setup`, and `#setup-1` for
  the second "Setup".
- **Link suggestions:** ⌘K, or typing `[words](`, asks for the address and suggests the headings of this document
  and the files of the project. Type `guide.md#` for the headings of that file. ↑ and ↓ pick one, Enter takes it,
  and Tab fills it in so you can go on typing. After `[words](`, `)` ends the link, as in Markdown.
- **Broken links:** a wavy line under a link means that its file, or the heading in it, isn't there. Web
  addresses aren't checked, nor links that leave the project, and of a very long list only the first 100.
- **Reference links:** `[text][docs]` looks like the link it is. Click it to change its text, or where all links with
  that name go; ⌘-click opens it.
- **Footnotes:** `[^1]` is a small number with its note on hover. Click the number, or the note at the end, to change the
  note. **/footnote** adds one.
- **Link to a heading:** press the handle beside it and choose **Copy link to heading**. The name is the one GitHub uses.

## Properties and MDX

### Properties

The fields at the top of a file (front matter) are a form: text, dates, checkboxes and lists. A change
rewrites only the lines of that field, so your comments, order and quotes stay. **As text** shows the source, for
what a form can't show. ⌘Z in a field takes back only what you typed there.

### MDX

`.mdx` files open, too, and `.md` files with MDX code in them. Components show as what they are: a `<Note>`
as a callout around its text, steps with their numbers, cards with their title and settings. Delete one tag of a pair
and the other one goes, too. The code in the file stays as it is, and none of it ever runs.
Click a component to change its settings. `/` puts one in: those that the file imports, and the usual ones of
Docusaurus, Mintlify, Starlight, Nextra or Fumadocs, with the import they need. In a Docusaurus project, `.md` files are
MDX, too. A `{` or `<` that you type is written so that it stays text. Before each save, MDX's own
reader looks at the file: when the site could build it before and can't with your change, Markwright says why and
waits for you.

## Find your way

### Find and replace

⌘F while you are in the document, or **Find** in the toolbar. Enter goes to the next
match, ⇧Enter to the one before. **Aa** minds upper and lower case, and the two beside it find whole words and patterns. The arrow before the field opens the replace field.
Replaced words stay bold or linked, and one ⌘Z takes **Replace all** back. Raw HTML, reference
links and other parts kept as written are found, too, but only **Source** can change them. The
address behind `[text](address)` is not searched. A bare address such as `https://a.dev` is, and
the link follows it.
Outside the document and in chat cards, ⌘F opens bb's own find.

### Views and tools

- **Outline:** its button in the toolbar shows the headings beside the text, with the one you are at. Click one to go there. Drag one, or press
  ⌥↑ or ⌥↓ on it, to move its whole section.
- **Fold a section:** point at a heading and press the arrow at its right end. Only the view changes, and a section opens again
  when something in it is found or changed.
- **Focus mode:** its button in the toolbar fades everything except the block you are writing in: a paragraph, one
  item of a list with all that is inside it, or a whole table or quote. It is on until you press it
  again, also for the files you open later. Nothing fades while the cursor is elsewhere, such as in the
  chat box or in Find, while text in more than one block is selected, or while you go through the
  changes of an agent with the arrows.
- **Markdown signs on your line:** **#** in the toolbar shows the Markdown of the line you are in, such as
  `## Some **bold** text`, while everything else looks finished. They are the signs the file gets. You can't
  type in them or delete them: use the toolbar, the shortcuts or **Source** for that. A backslash before a
  sign and the `|` of a table aren't shown. It is on until you press **#** again, also for the files you
  open later
- **Source view:** the file as it is, with colours and line numbers, and with **Side by side** how it looks. It opens files
  of any size, and has its own **Find and replace**, tools for lines (sort, move, duplicate) and **Go to a line**. The **Rich | Source**
  switch in the header opens it.
- **Find a tool:** ⌘/ or the wrench in the header. Type what you want to do, such as "table" or "heading 2", and
  press Enter. It shows the shortcut of each tool, too, and works in the editors for other files as well.
- **Word count:** the toolbar shows how many words the document has and how long it takes to read, at 200
  words a minute. Select text to see the same for that part. Code counts; diagrams, HTML tags, the
  addresses of links and front matter don't.
- **bb's command menu:** ⇧⌘P has the commands of the document you were in last: switch to the source (⌥⌘U), show the
  outline (⌥⌘O), insert a table (⌥⌘T), a checklist or a code block, find, and save. bb's settings change the shortcuts.

## See what changed

- **Since the last commit:** in a Git project, a line at the right edge marks each block that is new or changed since the
  last commit, and a short red one where something was deleted. Point at the block and press the ± beside it to see what was there, and to
  put it back. The ± in the toolbar turns the marks off.
- **What just changed glows** for a moment: blocks an agent wrote, a restored draft or version, a new block or
  table row, and the place ⌘Z goes to when it was off the screen.
- **Earlier versions**, and who changed what, are in [Saving and history](saving.md) and [Working with agents](agents.md#who-changed-what).

## Export

Copy what is selected, or everything, as rich text for an email or a document in the cloud, save the document
as one HTML file or for Word, or print it, where you can also save a PDF. The images of the project come along. Diagrams
and formulas come as their source.

## What it can't edit visually

Some Markdown has no visual form here, or would change if the editor wrote it back.
Those pieces are saved byte-for-byte, and you can edit everything
around them. Except for blocks of HTML, they are shown as source. To change one, switch to **Source**:

- raw HTML (`<p align>`, `<img width>`, comments), and capitalised tags such as `<Note>`. Of `<kbd>`, `<sup>`,
  `<sub>` and `<mark>` only what can't be shown exactly, such as two keys side by side
- in MDX, tags on lines of their own, `import` and `export` lines and `{code}`
- any other block that doesn't read back the same after the editor writes it

A few files still open read-only, in bb's normal preview with a one-line reason and an
**Edit source** button:

- files over 4 MB. There, choose a heading, and only that section opens for editing. The rest of the file is written back
  as it was
- the rare file whose blocks the editor can't match to their source

How often that happens, in 226 READMEs, changelogs and contributing guides from popular
GitHub projects:

| | Files |
| --- | --- |
| Open for editing | 226 of 226 |
| Unedited files saved back exactly | 226 of 226 |

And in 192 `.mdx` files from 16 documentation projects, such as Next.js, Docusaurus and Astro: all open, and all are
saved back exactly.
