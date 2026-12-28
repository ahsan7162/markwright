## What you get

- **A rich editor for every Markdown file.** `.md`, `.markdown`, `.mdx` and `.mdc` files open in the side panel as a formatted document, with a toolbar, a bubble over any selection, and a source view side by side.
- **A `/` menu and a `+` button for every block.** Headings, lists, tables, code, images, callouts, Mermaid diagrams, formulas and footnotes. It understands typos and shows what you used last first.
- **A handle beside every block.** Drag it to move a block, or click it to duplicate, delete or change it.
- **Seventeen document templates**, from README, RFC and runbook to `AGENTS.md`, a skill and a Cursor rule.
- **Tables you can type into**, with buttons to add, align and sort. Cells copy to and from a spreadsheet.
- **Live Mermaid diagrams**, full screen with zoom, and code blocks with colours, a copy button and folding.
- **Front matter and MDX components as forms.** The code around them stays exactly as written.
- **Less in the way.** An outline that moves sections, folding, focus mode, find and replace, word count, emoji and link suggestions.
- **Paste that cleans up**, images saved next to the document, and export as rich text, HTML, Word or PDF.

## More than Markdown

Each kind of file has its own editor in the same window. Turn off the ones you don't want in the settings. An editor is only loaded when you open a file of its kind.

All of them open where you left off, tell you when an agent changed the open file and take that back, and send a question to the chat with the exact cell, paragraph or shape. Press ⌘/ to find any tool by its name.

- **Sheets** (`.xlsx`, `.csv`): formulas, charts, filters, colour rules, frozen rows, comments, several sheets, and what is in a column at a glance.
- **Word documents** (`.docx`): styles, lists, tables, pictures, footnotes, comments and tracked changes, on the document's own page.
- **Presentations** (`.pptx`): slides, shapes, pictures, tables and speaker notes, and presenting full screen.
- **JSON:** as a tree, a table or text. An edit changes only its own place. Files with JSON on each line (`.jsonl`) open as a table.
- **SQLite databases:** look through rows and structure, run queries, and sort, filter and add up the results. Nothing in the database can be changed.
- **Text files and logs**, with find and replace and tools for lines.

What an editor doesn't show, such as macros, stays in the file as it is.

## Your file stays yours

- A save rewrites only the blocks you changed. The rest keeps its exact bytes, so git diffs stay small. Opening a file never writes to it.
- Every save is read back first. A change Markdown can't hold exactly isn't written until you choose.
- It saves by itself, or only when you press **Save** if you turn that off. **History** lists earlier versions, to compare and go back to.
- In a Git project, a thin line marks what changed since the last commit. Press **±** to see what was there, and to put it back.

## Made for working with agents

- An agent's change shows in the open document as soon as it is written, green and red, with **Keep** and **Undo** on each block.
- If you both change a file, both are kept. You are asked only where you changed the same block.
- An agent can suggest changes instead. The file changes only when you accept.
- Select text to quote it in the chat, or add notes and send them all as one message. The agent marks each one done.
- Point at an open task and press the paper plane: the agent does that task and ticks its box.
- A plan can show in the agent's reply as a small card, to tick and edit right there.
- Type `@` in the chat box to attach a document.
- **Agent file** checks `CLAUDE.md`, `AGENTS.md`, `SKILL.md` and Cursor rules for missing fields and imports that lead nowhere.

## What it can't edit visually

Raw HTML, and code in MDX, show as source and are saved exactly as they are. In a file over 4 MB you edit one section at a time. A file the editor can't save back exactly opens in bb's normal preview, with the reason.

In Office files, pivot tables, SmartArt, equations and the numbers of charts in slides are kept, but can't be edited. The older `.doc`, `.xls` and `.ppt` aren't opened.

We tried it on 226 documents from popular GitHub projects and 192 `.mdx` files from 16 documentation projects. All of them open, and all are saved back exactly when nothing is changed.

## Requirements

bb 0.49 or later. It needs no account, API key or external service. Drafts, earlier versions and suggestions stay on your own machines.

To make it the default, choose **Markwright** for `md` under Settings → File openers. Do the same for `xlsx`, `docx` and the others you want.
