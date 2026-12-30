## What you get

- **A rich editor for every Markdown file.** `.md`, `.markdown`, `.mdx` and `.mdc` files open as a formatted document, with a toolbar and a source view side by side.
- **A `/` menu and a `+` button for every block.** Headings, lists, tables, code, images, callouts, Mermaid diagrams, formulas and footnotes.
- **A handle beside every block** to move, duplicate, delete or change it.
- **Seventeen document templates**, from README, RFC and runbook to `AGENTS.md`, a skill and a Cursor rule.
- **Tables you can type into**, align and sort, and copy to and from a spreadsheet.
- **Live Mermaid diagrams**, and code blocks with colours and folding.
- **Front matter and MDX components as forms.** The code around them stays exactly as written.
- **An outline that moves sections**, focus mode, find and replace, and link suggestions.
- **Paste that cleans up**, images saved next to the document, and export as rich text, HTML, Word or PDF.

## More than Markdown

Each kind of file has its own editor. It loads only when you open such a file, and you can turn it off in the settings. Ask an agent about an exact cell, paragraph or shape, and press ⌘/ to find any tool by its name.

- **Sheets** (`.xlsx`, `.csv`): formulas, charts, filters, colour rules and what is in a column at a glance.
- **Word documents** (`.docx`): styles, lists, tables, pictures, footnotes, comments and tracked changes, on the page.
- **Presentations** (`.pptx`): slides, shapes, pictures, tables and speaker notes, and presenting full screen.
- **JSON:** as a tree, a table or text. An edit changes only its own place. Files with JSON on each line (`.jsonl`) open as a table.
- **SQLite databases:** browse rows and structure, and run queries. Read-only.
- **Text files and logs**, with tools for lines.

What an editor doesn't show, such as macros, stays in the file as it is.

## Your file stays yours

- A save rewrites only the blocks you changed. The rest keeps its exact bytes, so git diffs stay small. Opening a file never writes to it.
- Every save is read back first. A change Markdown can't hold exactly isn't written until you choose.
- It saves by itself, or only when you press **Save** if you turn that off. **History** lists earlier versions, to compare and go back to.
- In a Git project, a thin line marks what changed since the last commit.

## Made for working with agents

- An agent's change shows in the open document as soon as it is written, green and red, with **Keep** and **Undo** on each block.
- If you both change a file, both are kept. You are asked only where you changed the same block.
- An agent can suggest changes instead. The file changes only when you accept.
- Select text to quote it in the chat, or add notes and send them all as one message. The agent marks each one done.
- Point at an open task and press the paper plane: the agent does that task and ticks its box.
- Type `@` in the chat box to attach a document.
- **Agent file** checks `CLAUDE.md`, `AGENTS.md`, `SKILL.md` and Cursor rules for missing fields and imports that lead nowhere.

## What it can't edit visually

Blocks of raw HTML are shown as they look, without images from the internet. HTML inside a line, and code in MDX, show as source. All of it is saved exactly as it is. In a file over 4 MB you edit one section at a time. A file the editor can't save back exactly opens in bb's normal preview, with the reason.

In Office files, pivot tables, SmartArt, equations and the numbers of charts in slides are kept, but can't be edited. The older `.doc`, `.xls` and `.ppt` aren't opened.

We tried it on 226 documents from popular GitHub projects and 192 `.mdx` files from 16 documentation projects. All of them open, and all are saved back exactly when nothing is changed.

## Requirements

bb 0.49 or later. It needs no account, API key or external service. Drafts, earlier versions and suggestions stay on your own machines.

To make it the default, choose **Markwright** for `md` under Settings → File openers. Do the same for `xlsx`, `docx` and the others you want.
