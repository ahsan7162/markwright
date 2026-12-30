# Markwright guides

| Guide | Files |
| --- | --- |
| [Markdown](markdown.md) | `.md` `.markdown` `.mdx` `.mdc` |
| [Sheets](sheets.md) | `.xlsx` `.xlsm` `.csv` `.tsv` |
| [Word documents](word.md) | `.docx` `.docm` |
| [Presentations](presentations.md) | `.pptx` `.pptm` |
| [JSON](json.md) | `.json` `.jsonc` `.geojson` `.jsonl` `.ndjson` |
| [Text and logs](text-and-logs.md) | `.txt` `.text` `.log` |
| [SQLite databases](databases.md) | `.sqlite` `.sqlite3` `.db` `.db3`, read-only |

For all kinds: [Working with agents](agents.md) · [Saving and history](saving.md) · [Development](development.md)

## What the editors share

Each kind of file has its own editor in the same window. All of them have the same saving, **History**, conflict handling and **Quote in chat**, and one way to find a tool: press ⌘/ or the wrench in the header, type what you want to do, such as "table" or "heading 2", and press Enter. It shows the shortcut of each tool, too.

The editors for files other than Markdown also share these:

- **You come back to where you were:** the same sheet, slide, view, zoom and scroll position
- **Ask the agent** about what is selected: type your question, and it goes to the chat box with the exact place, such as
  `Sheet1!B2:C9` or `slide 3, shape "Title 1"`. Or keep it as a note, and send all notes as one message
- **A bar says when an agent or another program changed the open file.** See what changed, or undo all of it
- **Find** (⌘F) takes what is selected, and finds whole words and patterns. ⌘G goes to the next match

![A question about three cells of a sheet, on its way to the chat](../screenshots/12-ask-agent.png)

## Saving Office files

In an Excel, Word or PowerPoint file, the parts that nobody touched
are copied over as they are, so what Markwright doesn't show, such as macros or pivot tables, is still in the file.

## Choose the default opener

bb picks the first matching opener in plugin-id order unless you choose one. To make
this editor the default for Markdown, go to **Settings → File openers** and pick
**Markwright** for `md`, for `mdx` if you write documentation sites, and for `mdc` if you use Cursor rules. For a single file, right-click its link and choose
**Open with → Markwright**.

The other files work the same way: pick **Markwright** for `xlsx`, `docx` and so on.

## Turn a kind off

Turn a kind of file off in the plugin's settings and bb shows those files itself, to read only. To edit them in another
editor, such as bb's own for code, choose it under **Settings → File openers**. An editor's code is only loaded when you
open a file of its kind.

## Limits

For Markdown, see [What it can't edit visually](markdown.md#what-it-cant-edit-visually). For the other files:

- Files up to 25 MB, as in bb. Databases can be any size
- The older `.doc`, `.xls` and `.ppt` aren't opened, and neither is a file with a password
- Text has to be UTF-8. Code files stay with bb's own editor
- In a JSON or text file of several MB, typing in the source is slower. The tree isn't
