# Markwright

Edit Markdown, sheets, Word documents, slides and JSON next to your agent, and see or undo what it changed.
Markwright is a plugin for [bb](https://getbb.app) that opens each kind of file in an editor of its own.

![A Markdown file open as a formatted page](screenshots/1-overview.png)

## Get started

```sh
bb plugin install https://github.com/ahsan7162/markwright.git
```

1. You need bb 0.49 or later. No account or API key is needed.
2. Open a file in a thread's side panel.
3. If another editor opens it, choose **Markwright** for that ending under **Settings → File openers**.
   [More about that](docs/README.md#choose-the-default-opener).

It is also in the [bb marketplace](https://getbb.app/marketplace/markwright).

## Editors

| Editor | Files | What you can do |
| --- | --- | --- |
| [**Markdown**](docs/markdown.md) | `.md` `.markdown` `.mdx` `.mdc` | Write as on a Word or Notion page: `/` menu, tables, Mermaid diagrams, templates |
| [**Sheets**](docs/sheets.md) | `.xlsx` `.xlsm` `.csv` `.tsv` | Formulas, charts, filters and colours that follow rules |
| [**Word documents**](docs/word.md) | `.docx` `.docm` | Styles, lists, tables, comments and tracked changes, on the page |
| [**Presentations**](docs/presentations.md) | `.pptx` `.pptm` | Edit slides, shapes and speaker notes, and present full screen |
| [**JSON**](docs/json.md) | `.json` `.jsonc` `.geojson` `.jsonl` `.ndjson` | Edit as a tree, a table or text. `.jsonl` and `.ndjson` are edited as text |
| [**Text and logs**](docs/text-and-logs.md) | `.txt` `.text` `.log` | Tools for lines, and jumps to errors and warnings |
| [**SQLite databases**](docs/databases.md) | `.sqlite` `.sqlite3` `.db` `.db3` | Look at rows and structure, and run queries. Read-only |

| | |
| --- | --- |
| [![A sheet with a chart and colours that follow rules](screenshots/6-sheets.png)](docs/sheets.md) | [![A Word document with a comment and tracked changes](screenshots/7-word.png)](docs/word.md) |
| [![A slide with a shape selected, and the speaker notes](screenshots/8-slides.png)](docs/presentations.md) | [![A JSON file as a tree](screenshots/9-json.png)](docs/json.md) |
| [![A log with marks for its errors and warnings](screenshots/11-logs.png)](docs/text-and-logs.md) | [![A query and its result](screenshots/10-databases.png)](docs/databases.md) |

## Made for working with agents

- **See what an agent changed** in the open Markdown document, in green and red, with **Keep** and **Undo** on each block.
- **Let it suggest instead.** The file changes only when you accept.
- **Point at the exact place.** Ask about a paragraph, a cell or a shape, or collect notes and send them as one message.
- **Hand over a task** from a plan with one click. The agent does it and ticks its box.
- **Check the files that steer agents,** such as `CLAUDE.md`, `AGENTS.md`, `SKILL.md` and Cursor rules.

More in [Working with agents](docs/agents.md).

![An agent's changes in the open document, with Keep and Undo on each](screenshots/3-agent-changes.png)

## Your file stays yours

- **A save changes only what you edited,** so git diffs stay small. Opening a file never writes to it.
- **Nothing is overwritten silently.** If you and an agent both change a Markdown file, Markwright merges the two, and asks
  where you changed the same block.
- **History** keeps earlier versions on the machine that runs bb, to compare and go back to.

More in [Saving and history](docs/saving.md).

## Good to know

- Raw HTML in Markdown is shown as it looks, without images from the internet. You edit it in the source.
- Pivot tables, macros, SmartArt and equations stay in Office files, but can't be edited.
- The older `.doc`, `.xls` and `.ppt` aren't opened, and neither is a file with a password.

Each guide says what its editor can't do. [All guides](docs/README.md) has the limits on size.

## Development

```sh
npm install
npm test
npm run build
bb plugin install .
```

How the code is laid out, and how saves are tested, is in [Development](docs/development.md).

## License

MIT. See [LICENSE](LICENSE).
