## What you get

- **A rich editor for every Markdown file.** `.md`, `.markdown`, `.mdx` and `.mdc` files open in the side panel as a formatted document, with a toolbar and a bubble over any selection for bold, italic, strikethrough, code, links and highlights. The toolbar also has keyboard keys and small raised or lowered text.
- **A `/` menu and a `+` button for every block.** Insert headings, quotes, dividers, bulleted, numbered and check lists, tables, code blocks, images, five GitHub callouts (Note, Tip, Important, Warning, Caution) and eight Mermaid diagram starters. Type to filter: `/todo`, `/diagram`, `/warn`. It understands typos (`/tbl`) and shows what you used last first.
- **A handle beside every block.** Drag it to move a block or one item of a list. Click it to duplicate or delete the block, or to turn it into text, a heading, a quote, a list or a code block. With the keyboard, ⌥↑ and ⌥↓ move it and ⌘D copies it.
- **Paste that cleans up.** Web pages and Google Docs come in as clean Markdown, spreadsheet cells as a table, and a web address pasted over selected text links it.
- **Word count and reading time.** In the toolbar, for the whole document or for the text you select.
- **Emoji.** Type `:` and a word, such as `:party`, to pick one. The file gets the real character.
- **Link suggestions.** Files and headings as you type a link, and a wavy line under links that lead nowhere.
- **Paste or drop images.** They are saved in `assets/` next to the document, and never over another file.
- **Markdown signs on your line.** An option shows the Markdown of the line you are in, and leaves the rest finished.
- **Focus mode.** One button fades everything except the block you are writing in.
- **Seventeen document templates.** An empty file offers README, meeting notes, ADR, PRD, RFC, changelog entry, bug report, runbook, PR description, incident postmortem and weekly status, and for agents `AGENTS.md`, a skill, a Cursor rule and a spec in three files (requirements, design, tasks). All but the skill and the Cursor rule can also be inserted at the cursor.
- **Formulas and footnotes.** `$x_1$` and `$$` math show as formulas, `[^1]` as a small number, and reference-style links as links. Click one to change it in a small form.
- **MDX.** Components show as what they are, with their properties in a form, and the `/` menu offers those your docs tool has. `import`, `export` and `{code}` stay exactly as written.
- **Front matter as a form.** The fields at the top of a file are text boxes, dates, checkboxes and lists. A change rewrites only the lines of that field.
- **Outline and folding.** See the headings beside the text, drag one to move its whole section, and fold what you don't need.
- **A better source view.** Colours, line numbers, and side by side with how it looks. It opens files of any size.
- **Export.** Copy as rich text, save as one HTML file or for Word, or print. The project's images come along; diagrams and formulas come as their source.
- **bb's command menu.** Switch view, show the outline, insert a table, find and save from ⇧⌘P.
- **Live Mermaid diagrams.** A `mermaid` block renders as a diagram through bb's own renderer. **Edit diagram** shows the source, the diagram follows as you type, and one button shows it full screen with zoom.
- **Code blocks that help.** Copy, a guess at the language, green and red lines in diffs, and long blocks folded.
- **Tables you can type into.** Tab moves between cells, Tab in the last cell adds a row, and a bar for tables adds, removes, aligns and sorts. Copied cells paste into a spreadsheet.

## How saving works

- A save rewrites only the blocks you changed. Untouched blocks keep their exact bytes, including list markers, table padding, front matter, raw HTML and line endings, so git diffs stay small. What you edit or add follows the file's own style, such as `*` bullets or `_italic_`. Opening a file never writes to it.
- Autosave runs 800 ms after you stop typing, and ⌘S saves at once. The header then says what changed ("Saved: 1 line changed"); click it to see the change, or all changes since you opened the file.
- Prefer to save by hand? Turn **Save automatically** off in the plugin's settings. A file then changes only when you press **Save** or ⌘S, and **Discard** throws unsaved changes away.
- **History** (the clock in the header) lists earlier versions of the file, yours and those agents wrote while it was open. Compare one with the file as it is now, and go back to it. Versions stay on the machine that runs bb, for up to 30 days.
- Headings show how much of their checklist is done ("7 of 12 done"), and a box lights up for a moment when an agent ticks it.
- Find and replace (⌘F) with a match count, match case and **Replace all**, which one ⌘Z takes back.
- Status words such as DONE, TODO, PASS and FAIL, and ✅ ❌, show as colored labels. The file's text stays the same.
- Folder trees written as text (`├──` lines) are drawn with joined lines and icons. You can still edit them as text.
- **Agent file** checks `CLAUDE.md`, `AGENTS.md`, `SKILL.md` and Cursor rules: missing fields, a `CLAUDE.md` over 200 lines, and `@imports` that lead nowhere. It only warns and never changes the file. ⌘-click an `@import` to open it.
- **Who changed what** shows a line beside each block or list item: blue where you changed it last, green where something outside Markwright did. Point at it to see when.
- In a Git project, a thin line marks what changed since the last commit. Press **±** beside a block to see what was there, and to put it back.
- Every save is read back first. A change Markdown can't hold exactly isn't written until you choose: **Undo**, **Edit source** or **Save anyway**.
- Every write checks the file's hash first. If an agent changed the file while you had unsaved edits, both are kept. Only where you both changed the same block are you asked, with **Keep mine** and **Use theirs** on each. If you have no unsaved edits, the agent's change appears in place without moving your cursor.
- An agent's change shows in the open document as soon as it is written. What it changed is marked block by block, new text in green and removed text in red, with **Keep** and **Undo** on each. An undone block gets its exact old source back. ⌘Z takes back an agent's change, a merge or **Use theirs**, too.
- Select text and press **Quote in chat** or **Ask agent**: its exact Markdown goes into the chat box with the file and line numbers.
- Point at an open task in a checklist and press the paper plane (**Send to agent**): the agent in the thread is told to do that one task and tick its box. If you have already begun a message, the task is added to it instead of being sent.
- Review a document with notes: select text, press **Add note**, and put all notes in the chat box as one message. The agent marks each one done, and you see it in the list. Notes are never written to the file.
- Type `@` in the chat box to attach a Markdown document. The agent gets its text as saved when you send the message.
- A plan an agent wrote can show in its reply as a small card. Tick its checkboxes and edit it right in the chat, or open it in a tab.
- An agent can check that a document it wrote opens for visual editing, and learns why not (`bb markwright check`).
- An agent can suggest changes instead of making them. They show on the document, each with **Accept** and **Reject**, and the file changes only when you accept.
- If the file is moved or deleted while it is open, saving stops and a banner offers **Save a copy** or **Put it back here**.

## What it can't edit visually

Raw HTML, and code in MDX, show as source inside the document and are saved exactly as they are. So does any other block the editor would change by writing it back. You can edit everything around them, and change them in the **Source** view. Raw HTML never runs: **Preview** shows it in a sealed frame, with no scripts and nothing from the internet.

In a file over 4 MB you choose one section, and only that opens for editing. A file the editor can't save back exactly opens in bb's normal preview, with the reason and an **Edit source** button.

We tried it on 226 READMEs, changelogs and guides from popular GitHub projects, and on 192 `.mdx` files from 16 documentation projects. All of them open for editing, and all are saved back exactly when nothing is changed.

## Requirements

bb 0.49 or later. The editor reads and writes files on the machine they belong to through bb's own file API. It needs no account, API key or external service. The only copies it makes are your unsaved drafts, the earlier versions under **History** and suggestions that wait for you. They are kept on your own machines: for a file on another machine, versions and suggestions are on the one that runs bb.

The bundled agent skill tells agents which Markdown stays editable, such as callouts, `mermaid` fences and pipe tables, and which turns rich editing off.

To make it the default for Markdown, choose **Markwright** for `md` under Settings → File openers.
