# Markwright

A bb plugin that opens `.md` files as a document you edit like a Word or Notion page,
with no Markdown syntax to type. The file on disk stays plain Markdown, and **a save
rewrites only the blocks you changed**, so git diffs stay small.

It also opens [text, JSON, sheets, Word documents, presentations and SQLite databases](#other-files), each in an
editor of its own.

![A Markdown file open as a formatted page](screenshots/1-overview.png)

## Install

```sh
bb plugin install https://github.com/ahsan7162/markwright.git
```

Requires bb 0.49 or later. Then open any `.md`, `.markdown`, `.mdx` or `.mdc` file in a thread's side panel. To make
Markwright the default for Markdown, see [Choosing the default opener](#choosing-the-default-opener).

## What you can do

- **Type `/`** on an empty line, or click **`+`** beside a block, or **+ Insert** in the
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
  last first. If it took a word that you wanted to keep, ⌘Z brings the word back
- **Paste or drop an image:** a screenshot, or image files. Markwright saves it in an `assets` folder next to the
  document and shows it there. A pasted screenshot is named by its time, such as `image-2026-12-28-154501.png`.
  A file with the same name is never replaced: the new one gets `-2`. PNG, JPEG, GIF, WebP, AVIF and SVG, up to
  20 MB each. ⌘Z takes the image out of the text, but its file stays in the folder
- **Type `:`** after a space to add an emoji: `:ta` finds 🎉, and so does `:party`. Pick one with the arrows and
  Enter, or type a whole name or word, such as `:rocket:`. The names are GitHub's, and some usual words work, too. The file gets the emoji itself. To
  keep a name as text, press ⌘Z right after it changed. Names that are in a file already stay as they are
- **Format** with the toolbar or the bubble that appears over a selection. In a narrow panel, the toolbar keeps what is
  used less under **⋯** (**More tools**):
  - ⌘B bold, ⌘I italic, ⌘⇧X strikethrough, ⌘E inline code, ⌘⇧H highlight
  - ⌘K link, ⌘\\ clear formatting, ⌘⌥1–6 headings
  - The toolbar also has keyboard keys, such as <kbd>Ctrl</kbd>, and small raised or lowered text: 10<sup>2</sup>,
    H<sub>2</sub>O. They are saved as `<kbd>`, `<sup>` and `<sub>`, which GitHub shows
  - Type `==text==` to highlight it. It is saved so, as Obsidian does it, or as `<mark>` for a part of a word. GitHub
    shows the `==` signs. Code such as `a==b && c==d` stays as it is
  - ⌘F find, ⌘⌥F replace (Ctrl+F and Ctrl+H on Windows and Linux)
  - Markdown shortcuts (`# `, `- `, `[ ] `, `> `, ```` ``` ````) still work
- **Move, copy or change a block:** point at it and use the handle with six dots beside it. Drag it to move the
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
- **Paste:** what comes from a web page or Google Docs turns into clean Markdown. Headings, lists, checkboxes,
  links, tables and code with its language stay; colors, fonts and tracking of links through Google go.
  - Cells from a spreadsheet become a table, and the first row is its header. With the cursor in a table
    they go over its cells. Merged cells are split, because Markdown has none
  - A web address pasted over selected text links that text
  - ⇧⌘V pastes only the text
  - Pictures inside what you paste are kept only when they have an address on the web. Lists from Word come
    in as lines of text
- **Find and replace:** ⌘F while you are in the document, or **Find** in the toolbar. Enter goes to the next
  match, ⇧Enter to the one before. **Aa** minds upper and lower case, and the two beside it find whole words and patterns. The arrow before the field opens the replace field.
  Replaced words stay bold or linked, and one ⌘Z takes **Replace all** back. Raw HTML, reference
  links and other parts kept as written are found, too, but only **Source** can change them. The
  address behind `[text](address)` is not searched. A bare address such as `https://a.dev` is, and
  the link follows it.
  Outside the document and in chat cards, ⌘F opens bb's own find.
- **Find a tool:** ⌘/ or the wrench in the header. Type what you want to do, such as "table" or "heading 2", and
  press Enter. It shows the shortcut of each tool, too, and works in the editors for other files as well.
- **Word count:** the toolbar (under **⋯** in a narrow panel) shows how many words the document has and how long it takes to read, at 200
  words a minute. Select text to see the same for that part. Code counts; diagrams, HTML tags, the
  addresses of links and front matter don't.
- **Markdown signs on your line:** **#** in the toolbar (under **⋯** in a narrow panel) shows the Markdown of the line you are in, such as
  `## Some **bold** text`, while everything else looks finished. They are the signs the file gets. You can't
  type in them or delete them: use the toolbar, the shortcuts or **Source** for that. A backslash before a
  sign and the `|` of a table aren't shown. It is on until you press **#** again, also for the files you
  open later
- **Focus mode:** its button in the toolbar (under **⋯** in a narrow panel) fades everything except the block you are writing in: a paragraph, one
  item of a list with all that is inside it, or a whole table or quote. It is on until you press it
  again, also for the files you open later. Nothing fades while the cursor is elsewhere, such as in the
  chat box or in Find, while text in more than one block is selected, or while you go through the
  changes of an agent with the arrows.
- **Tables:** Tab moves to the next cell; Tab in the last cell adds a row. A
  bar at the bottom of the page adds or removes rows and columns, aligns a column (press again to undo that) and sorts the rows by
  the column with the caret: numbers by size, empty cells last, and the header stays. Selected cells are
  copied as cells, so they paste into Excel, Google Sheets or Numbers. A new alignment changes only the
  line below the header in the file.
- **What just changed glows** for a moment: blocks an agent wrote, a restored draft or version, a new block or
  table row, and the place ⌘Z goes to when it was off the screen.
- **The save mark** before the status says how your file is: a dot while something isn't saved, a dot that
  breathes while saving, a tick that draws itself once it is. With *Reduce motion* on in your system settings,
  nothing in Markwright moves; things only fade.
- **Code blocks:** point at one to choose its language or copy it. When it has no language and Markwright
  recognizes one, a button such as `python?` sets it; until you press it, only the colors on screen use it. In a
  `diff` block, added lines are green and removed ones red. A block of more than 30 lines shows the first
  20, with **Show all** below, and opens by itself when the cursor goes in or Find finds something there.
- **Large diagrams:** point at one and press the button with two arrows to see it full screen. Pinch or ⌘-scroll to zoom, drag to move.
- **Mermaid:** diagrams render in place through bb's own renderer. **Edit diagram**
  shows the source, and the diagram updates as you type.
- **Properties:** the fields at the top of a file (front matter) are a form: text, dates, checkboxes and lists. A change
  rewrites only the lines of that field, so your comments, order and quotes stay. **As text** shows the source, for
  what a form can't show. ⌘Z in a field takes back only what you typed there.
- **Source view:** the file as it is, with colours and line numbers, and with **Side by side** how it looks. It opens files
  of any size, and has its own **Find and replace**, tools for lines (sort, move, duplicate) and **Go to a line**.
- **Since the last commit:** in a Git project, a line at the right edge marks each block that is new or changed since the
  last commit, and a short red one where something was deleted. Point at the block and press the ± beside it to see what was there, and to
  put it back. The ± in the toolbar (under **⋯** in a narrow panel) turns the marks off.
- **bb's command menu:** ⇧⌘P has the commands of the document you were in last: switch to the source (⌥⌘U), show the
  outline (⌥⌘O), insert a table (⌥⌘T), a checklist or a code block, find, and save. bb's settings change the shortcuts.
- **Link to a heading:** press the handle beside it and choose **Copy link to heading**. The name is the one GitHub uses.
- **Checklists:** tick the last open box of a list for a little confetti. Turn it off with **Celebrate finished
  checklists** in Markwright's settings in bb. With the system's "Reduce motion" on, nothing moves.
- **Export:** copy what is selected, or everything, as rich text for an email or a document in the cloud, save the document
  as one HTML file or for Word, or print it, where you can also save a PDF. The images of the project come along. Diagrams
  and formulas come as their source.
- **HTML preview:** a block of raw HTML has a **Preview** button. It shows the HTML in a sealed frame: no scripts, no links,
  and nothing from the internet, only images of the project.
- **Outline:** its button in the toolbar shows the headings beside the text, with the one you are at. Click one to go there. Drag one, or press
  ⌥↑ or ⌥↓ on it, to move its whole section.
- **Fold a section:** point at a heading and press the arrow at its right end. Only the view changes, and a section opens again
  when something in it is found or changed.
- **MDX:** `.mdx` files open, too, and `.md` files with MDX code in them. Components show as what they are: a `<Note>`
  as a callout around its text, steps with their numbers, cards with their title and settings. Delete one tag of a pair
  and the other one goes, too. The code in the file stays as it is, and none of it ever runs.
  Click a component to change its settings. `/` puts one in: those that the file imports, and the usual ones of
  Docusaurus, Mintlify, Starlight, Nextra or Fumadocs, with the import they need. In a Docusaurus project, `.md` files are
  MDX, too. A `{` or `<` that you type is written so that it stays text. Before each save, MDX's own
  reader looks at the file: when the site could build it before and can't with your change, Markwright says why and
  waits for you.
- **Formulas:** `$x_1$` in a line and `$$` blocks are drawn as math, by bb's own renderer. Click one to change it.
  Prices, such as $5 and $10, stay text.
- **Footnotes:** `[^1]` is a small number with its note on hover. Click the number, or the note at the end, to change the
  note. **/footnote** adds one.
- **Reference links:** `[text][docs]` looks like the link it is. Click it to change its text, or where all links with
  that name go; ⌘-click opens it.
- **Links:** ⌘-click opens a link. Relative `.md` links open in this editor, and
  `#heading` links scroll to the heading. The names of headings are GitHub's: `#my_setup`, and `#setup-1` for
  the second "Setup".
- **Link suggestions:** ⌘K, or typing `[words](`, asks for the address and suggests the headings of this document
  and the files of the project. Type `guide.md#` for the headings of that file. ↑ and ↓ pick one, Enter takes it,
  and Tab fills it in so you can go on typing. After `[words](`, `)` ends the link, as in Markdown.
- **Broken links:** a wavy line under a link means that its file, or the heading in it, isn't there. Web
  addresses aren't checked, nor links that leave the project, and of a very long list only the first 100.
- **Attach a document to a message:** type `@` in the chat box and pick one under **Attach a
  document's text**. The agent gets its text as saved when you send, so it needn't look the
  file up. Edits you haven't saved yet aren't in it. Of a very long document the agent gets
  the first 100,000 characters, and is told to read the rest from the file. In a very large
  project the first search can take too long and show nothing: type one more letter.
- **Edit a plan in the chat:** a plan an agent wrote can show in its reply as a small card.
  Tick its checkboxes, edit its text, or press **Open in tab** for the full editor. It is the
  file itself, saved the same way, and it always shows the file as it is now. The agent does
  this by writing `::markwright{path="docs/plan.md"}` on a line of its own.
- **Ask an agent about a part:** select text, then **Quote in chat** in the bubble. Its exact
  Markdown goes into the thread's chat box with the file and lines, such as
  `docs/plan.md:12-14`. Quote as many parts as you like, then type your message.
  **Ask agent** does the same and puts the cursor in the chat box. Nothing is sent until you
  send it.
- **Start a task from a plan:** point at an open checkbox and press the paper plane at its right. This one
  **is sent at once**: the agent in the thread gets the task with everything under it, does only
  that, and ticks its box. If it is busy, the task waits for its turn. If you have already begun
  a message, the task is only added to it. It isn't sent either when the file has unsaved edits
  or the thread is new. Then **you** send it. Plans shown in the chat don't have this button.
- **Review a document with notes:** select text, press **Add note** in the bubble and say what
  should change. Do that on as many parts as you like. **Notes** in the header lists them:
  **Put notes in chat** writes one message with every new note, its text and its lines, and you
  send it. Each note shows whether it is new, in the chat or done. The agent marks a note done
  when it has dealt with it, and so can you. Notes are never written to the file.
- **Rich | Source** toggle in the header switches to the raw text.

![The menu of blocks that opens when you type a slash](screenshots/2-slash-menu.png)

![The templates on an empty page](screenshots/5-templates.png)

## Other files

Each kind has its own editor in the same window, with the same saving, **History**, conflict handling and
**Quote in chat** as Markdown. In all of them:

- **You come back to where you were:** the same sheet, slide, view, zoom and scroll position
- **Ask the agent** about what is selected: type your question, and it goes to the chat box with the exact place, such as
  `Sheet1!B2:C9` or `slide 3, shape "Title 1"`. Or keep it as a note, and send all notes as one message
- **A bar says when an agent or another program changed the open file.** See what changed, or undo all of it
- **Find** (⌘F) takes what is selected, and finds whole words and patterns. ⌘G goes to the next match
- **Find a tool** (⌘/) by its name

![A question about three cells of a sheet, on its way to the chat](screenshots/12-ask-agent.png)

| Kind | Files | |
| --- | --- | --- |
| Text | `.txt` `.text` `.log` | edit |
| JSON | `.json` `.jsonc` `.geojson` | edit as a tree, a table or text |
| JSON on each line | `.jsonl` `.ndjson` | look through as a table or a tree, edit as text |
| Sheets | `.xlsx` `.xlsm` `.csv` `.tsv` | edit |
| Word documents | `.docx` `.docm` | edit |
| Presentations | `.pptx` `.pptm` | edit and present |
| SQLite databases | `.sqlite` `.sqlite3` `.db` `.db3` | look and query, never change |

**Turn a kind off** in the plugin's settings and bb shows those files itself, to read only. To edit them in another
editor, such as bb's own for code, choose it under **Settings → File openers**. An editor's code is only loaded when you
open a file of its kind.

**A save changes only what you edited here, too.** In an Excel, Word or PowerPoint file, the parts that nobody touched
are copied over as they are, so what Markwright doesn't show, such as macros or pivot tables, is still in the file.

### Sheets

![A sheet with a chart, colours that follow rules, and totals of the selected cells](screenshots/6-sheets.png)

- **Formulas:** type `=` and Markwright offers functions, says what each part is for, and puts a cell's name in when you
  click it. Results change as you type
- **Looks:** number formats, fonts, colours, borders, merged cells, alignment, and colours that follow rules
- **Fill, copy and paste** as in Excel: drag the corner of a cell to go on with a series such as `Jan`, `Feb`. Paste only
  the values, the formulas or the looks. Cells copy to and from Excel and Google Sheets as text and values
- **Rows and columns:** add, delete, move, hide, resize, freeze, sort and filter. Rows a filter hides are left alone by every edit
- **What is in a column:** right-click its letter for the sum, average, median and spread, or the most common values. Press
  a value or a bar to filter by it
- **Charts:** add columns, bars, lines, areas, pies, rings and points. They follow their cells
- **Also:** comments, links, lists of allowed values, find and replace, and sheet tabs to add, rename, colour, copy and move
- **CSV files** keep their separator, quotes and line ends, and have a **Source** view

A sheet with 100,000 rows scrolls and takes edits without a wait.

Markwright doesn't edit pivot tables or macros, and can't insert pictures. They stay in the file as they are. A
protected sheet opens to look at only.

### Word documents

![A Word document with a comment and tracked changes beside it](screenshots/7-word.png)

- **On its page:** the real page size and margins, headers and footers, breaks, zoom, and a white page in dark mode if you like
- **Styles** such as Title and Heading 1, fonts, sizes, colours, highlights, spacing and alignment, and a brush that copies looks (⌘⌥C and ⌘⌥V)
- **Lists** with levels, numbered lists that start again, and checklists. `- `, `1. ` or `[] ` begins one
- **As you type:** `# ` begins a heading, and a web address becomes a link. ⌃⇧↑ and ⌃⇧↓ move a paragraph or a table, and
  ⇧F3 changes the case
- **Tables:** add, delete, merge and split cells, colours, lines and column widths
- **Insert** pictures, links, footnotes, comments, page breaks, dates and special characters
- **Comments and tracked changes** in a list at the side: accept or reject them one by one, or all
- **Also:** an outline, find and replace, word count, clean paste from Word, Google Docs and the web, and print or PDF

Contents lists, equations, shapes, text boxes, charts and fields are shown and kept, but can't be edited. New edits
aren't tracked. The document is one long page, so where pages end isn't shown.

### Presentations

![A slide with a shape selected, and the speaker notes](screenshots/8-slides.png)

- **Slides:** add one from a layout, duplicate, hide, delete, and drag to reorder
- **Shapes, text boxes, lines, pictures and tables:** add, move, resize, turn, group, align, make the same size and stack them. They snap to
  each other, and connectors follow their shapes. The brush gives the look of one to another
- **Text** is edited on the slide: fonts, sizes, colours, bullets, levels and links, also to another slide
- **Present** full screen, with speaker notes below the slide while you edit
- **Also:** backgrounds, layouts, alt text, and find and replace, in the notes too

Common charts are drawn, but their numbers can't be edited here. SmartArt, video and animations are kept in the file;
animations don't play.

### JSON

![A JSON file as a tree](screenshots/9-json.png)

- **Tree:** change keys, values and types, add, duplicate, delete, sort and drag. Find by words or by a path
- **Table:** a list of objects as rows and columns, to edit, sort and filter
- **Source:** the text in colours, with **Format**, **Minify** and what is wrong in it
- **A file with JSON on each line** shows its lines as rows, each with its number. A line that is cut off is named and left out
- An edit in any view changes only its own place in the text. Comments, spacing and long numbers stay as they are

### Text and logs

![A log with marks for its errors and warnings](screenshots/11-logs.png)

- **Tools for lines:** sort, move, duplicate, remove repeated or empty ones, and go to a line
- **Logs:** errors and warnings are counted and coloured, F8 goes to the next one, and **Follow** stays at the end as the log grows.
  Marks at the right edge show where they are in the whole log: press one to go there
- **Only these** in Find shows just the lines that match

### SQLite databases

![A query and its result](screenshots/10-databases.png)

- **Data:** sort, filter, find in any column, follow a link to another table, and see a long value, picture or JSON in full.
  Choose cells to see their sum and average, and press a number to copy it. The picture before a column's name says what it holds
- **Structure:** columns, indexes, links between tables, triggers, and a diagram. Point at a table there to see only what it is linked to
- **SQL:** a few queries for your own tables to begin with, colours, names completed as you type, the query plan, and a **Stop** button. ⌘Enter runs the statement you are in,
  ⌘⇧Enter all. Sort and filter the result, and export it to CSV or JSON

A database is only ever read: a query can't change it or reach another file. A table with millions of rows opens at once.
Markwright can read databases on the machine that runs bb only.

### Limits for all of these

- Files up to 25 MB, as in bb. Databases can be any size
- The older `.doc`, `.xls` and `.ppt` aren't opened, and neither is a file with a password
- Text has to be UTF-8. Code files stay with bb's own editor
- In a JSON or text file of several MB, typing in the source is slower. The tree isn't

## Saving and agents

- Autosaves 800 ms after you stop typing; ⌘S saves at once. A pending save is flushed
  when the tab loses focus or closes.
- To save only by hand, turn **Save automatically** off in Markwright's settings in bb, or run
  `bb plugin config markwright set autosave false`. A file then changes only when you press
  **Save** or ⌘S, so an agent watching it never sees half-typed text. **Discard** throws your
  unsaved changes away. Until you save, they are kept in a local draft: close the tab, and
  they are there, still unsaved, when you open the file again.
- Every write is compare-and-swap on the file's SHA-256, so nothing is overwritten silently.
  If an agent changed the file while you had unsaved edits, Markwright keeps both and goes on.
- Where you both changed the same paragraph, list item or table, it asks: your version is blue,
  theirs is green below it, each with **Keep mine** and **Use theirs**. Nothing is saved until
  you have chosen for all of them.
- When it can't merge, a banner offers **Compare**, **Use theirs** or **Keep mine** for the
  whole file: in **Source**, where you both changed the same lines or lines next to each other, when you changed the front matter, and for a draft you restore
  after the file has changed.
- If the editor is clean, an agent's change appears in place as soon as it is written,
  without moving your cursor. (On a machine other than the one that runs bb, it can take up to
  10 seconds.) What changed is marked, block by block (in a list, item by
  item): new text in green, and what it replaced above it in red. **Keep** or **Undo** each
  one there, or go through them with the arrows in the bar at the bottom, which also has
  **Keep all** and **Undo all**.
- **⌘Z** takes back an agent's change like one of your own, and saves that; **⇧⌘Z** brings it
  back. Each change is one step, and so is what an agent writes bit by bit. A merge and
  **Use theirs** can be undone the same way. The last few versions come back to the letter;
  further back, Markwright may write a changed block in its own style. ⌘Z doesn't bring back
  front matter, or a change only in how the Markdown is written. It doesn't reach over a
  switch to **Source**, and in **Source** it doesn't take back an agent's change.
- An undo gives a block its old source back exactly, and is saved like any edit: ⌘Z takes it
  back. If an agent writes again before you decide, **Undo** still goes back to before its
  first change. If you typed in a changed block yourself, that goes, too.
- The marks are only on screen, never in the file. They go when you close the file or switch
  to **Source**, and changes made while the file was closed aren't marked: **Who changed what** shows those.
  **History** has the versions that were seen. Changed front matter shows, but isn't marked.
- An agent can **check** that a document it wrote opens for visual editing
  (`bb markwright check`). It learns why not, and which lines show only as source.
- An agent can also **suggest** changes and leave the file alone (`bb markwright propose`).
  Tell it to suggest rather than edit. Each suggestion shows below the text it is for, with
  **Accept** and **Reject**. Only what you accept goes into the document, and it is saved like
  any edit. What you wrote since the agent started stays, with one exception: if you edited
  the very text a suggestion is for, **Accept** replaces your version, the one struck out.
  Suggestions wait until you decide, for up to 30 days, in the plugin's own database.
- Every save is read back before it is written. If Markdown would read your change
  differently from what you see, Markwright doesn't write it: a banner offers
  **Show me**, **Undo**, **Edit source** or **Save anyway**. It saves by itself once a
  later edit makes it fine. (Closing the tab keeps your change as a local draft. If
  there is no room for one, the change is written after all rather than lost.)
- Only what you edit changes in the file. In a list or table, that is the item or row:
  the others keep their bullets, indents, numbers and column padding exactly. (Numbers
  below an item you add or remove do move on.)
- What you edit or add follows the file's own style: `*` or `-` bullets, how far lists are
  indented, `_italic_` or `*italic*`, `__bold__`, underlined headings and `~~~` code blocks.
  Where Markdown can't read that style, such as `_` inside a word, it uses the usual one.
- Bare links (`https://…`, `<https://…>`) stay bare, and in a file that mixes Windows and
  Unix line endings each line keeps its own.
- A heading with a checklist below it shows **how much is done**: a bar and "7 of 12 done". It counts every
  box up to the next heading of its level or a higher one, so the title counts the whole plan. When an
  agent ticks a box, its line lights up for 2 seconds, in a card in the chat too. Numbered items (`1. [ ]`) aren't
  checkboxes here, so they don't count.
- **Status words** show as colored labels: DONE, PASS, PASSED and ✅ in green, FAIL, FAILED, BLOCKED and ❌
  in red, TODO in amber, WIP and IN PROGRESS in blue. Only in capitals, and not in code. The text in the
  file stays as it is.
- A **folder tree** written as text (`├──` and `└──` lines in a code block without a language) is drawn as
  one: joined lines, icons, bold folders. You edit its text as before, and the file keeps it as it is. Diagrams
  and trees of decisions, which have the same lines, stay plain code, and so does a tree with a line that is
  no file or folder.
- **Agent file** (a button in the header) shows what to know about a file that steers agents. It only
  warns, and never changes the file:
  - `CLAUDE.md` and `CLAUDE.local.md`: a warning over 200 lines, as Anthropic advises to stay below that.
  - `SKILL.md`: its `name` and `description`, and what is wrong with them by the
    [Agent Skills standard](https://agentskills.io/specification). Claude Code itself is less strict.
  - Cursor rules (`.mdc`): `description`, `globs` and `alwaysApply`, and when Cursor applies the rule.
  - `@docs/guide.md` in `CLAUDE.md` or `AGENTS.md` is a link: ⌘-click opens the file. One that leads
    nowhere gets a wavy line and counts as a warning. A name without an ending such as `.md` stays
    plain text, because `@name` is mostly a person, a team or a package.
- **Who changed what** (a button under **History**) shows a line beside each block, or item of a list:
  one blue line where you changed it last, two green ones where something outside Markwright did, also
  while the file was closed, if **History** had a version of it by then. Point at a block to see when. It comes from the versions in **History**, so
  without a line, a block is as it was in the oldest one. A suggestion you accept counts as yours, and
  the lines are never in the file.
- **History** (the clock in the header) lists earlier versions of the file. Pick one to see what changed
  since, and **Go back to this version** to bring it back; the text you had stays in the
  list. Versions are kept from the first change Markwright saves, or sees an agent make while
  the file is open. Your saves within 5 minutes count as one version.
- Those versions are full copies of the text, in Markwright's own database in bb's data
  folder, on the machine that runs bb. Text you delete from a file stays there until its
  version goes: after 30 days (the next time any version is kept, listed or used for **Who changed what**), or once the file has 100 newer ones or 20 MB of them. A file
  you rename or move starts a new history. Files over 4 MB have none.
- If the file is moved or deleted while it is open, saving stops and a banner offers
  **Save a copy** (to a new file, never over an existing one) or **Put it back here**. If
  the file comes back, Markwright goes on by itself.
- After a save, the header says what it changed, such as "Saved: 1 line changed". Point at
  it for a short before and after, or click it to see the whole change, or everything that
  changed since you opened the file.
- If a save fails or is held back, or a conflict is open, your text is also kept in a local draft and
  offered back the next time you open the file.

![An agent's changes in the open document, with Keep and Undo on each](screenshots/3-agent-changes.png)

![Earlier versions of a file by day, and one compared with the file now](screenshots/4-history.png)

## What it can't edit visually

Some Markdown has no visual form here, or would change if the editor wrote it back.
Those pieces are shown as source and saved byte-for-byte, and you can edit everything
around them. To change one, switch to **Source**:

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

## Choosing the default opener

bb picks the first matching opener in plugin-id order unless you choose one. To make
this editor the default for Markdown, go to **Settings → File openers** and pick
**Markwright** for `md`, for `mdx` if you write documentation sites, and for `mdc` if you use Cursor rules. For a single file, right-click its link and choose
**Open with → Markwright**.

The [other files](#other-files) work the same way: pick **Markwright** for `xlsx`, `docx` and so on.

## Development

```sh
npm install
npm test          # fidelity corpus, catalog, session and opener tests
npm run typecheck
npm run build     # the safety test, then bb plugin build
bb plugin install .
bb plugin dev     # rebuild and reload on save
```

How it works, with file references:

- `fidelity/document.ts`: open and save. The gate, block reuse, escape cleanup and
  the re-parse proof.
- `editor/`: the Tiptap 3 extension list, the block catalog, the menus and toolbar,
  and the code/Mermaid node view.
- `opener/`: source resolution, plus the document session (autosave, compare-and-swap,
  polling, conflicts, drafts) and the card in the chat (`PlanCard.tsx`).
- `files/`: the editors for other files, one folder each, loaded when first needed. `files/kinds.ts` lists the kinds,
  `files/office/package.ts` reads and writes Office files, and `files/kit/` is what the editors share.
- `watch/`: the server part that tells open editors when their file changes.
- `agents/`: the `check` command, and what the commands for agents share.
- `mentions/provider.ts`: documents attached with `@` in the chat.
- `templates/documents.ts`: the document templates.
- `test/corpus/`: the golden files. Every eligible file must save byte-for-byte when
  unedited, and a one-block edit must change only that block.
- `test/safety.test.ts`: the safety test. It makes about 7,500 edits to the READMEs and
  changelogs in `node_modules` and reads every save back. `npm run build` stops if a save
  that reads differently from the editor was not held for the user.

The save approach (write the original bytes when nothing changed, keep untouched
blocks' source, prove the result re-parses to the same document) follows
[Orca](https://github.com/stablyai/orca)'s rich-markdown editor (MIT). The code here is
our own.

## License

MIT. See [LICENSE](LICENSE).
