# Working with agents

An agent's edits show up in the document you have open, and you can point the agent at an exact part of it.

![An agent's changes in the open document, with Keep and Undo on each](../screenshots/3-agent-changes.png)

## See, keep or undo what an agent changed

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

## Let an agent suggest instead

An agent can **suggest** changes and leave the file alone (`bb markwright propose`).
Tell it to suggest rather than edit. Each suggestion shows below the text it is for, with
**Accept** and **Reject**. Only what you accept goes into the document, and it is saved like
any edit. What you wrote since the agent started stays, with one exception: if you edited
the very text a suggestion is for, **Accept** replaces your version, the one struck out.
Suggestions wait until you decide, for up to 30 days, in the plugin's own database.

## Give an agent the right context

- **Ask an agent about a part:** select text, then **Quote in chat** in the bubble. Its exact
  Markdown goes into the thread's chat box with the file and lines, such as
  `docs/plan.md:12-14`. Quote as many parts as you like, then type your message.
  **Ask agent** does the same and puts the cursor in the chat box. Nothing is sent until you
  send it.
- **Review a document with notes:** select text, press **Add note** in the bubble and say what
  should change. Do that on as many parts as you like. **Notes** in the header lists them:
  **Put notes in chat** writes one message with every new note, its text and its lines, and you
  send it. Each note shows whether it is new, in the chat or done. The agent marks a note done
  when it has dealt with it, and so can you. Notes are never written to the file.
- **Attach a document to a message:** type `@` in the chat box and pick one under **Attach a
  document's text**. The agent gets its text as saved when you send, so it needn't look the
  file up. Edits you haven't saved yet aren't in it. Of a very long document the agent gets
  the first 100,000 characters, and is told to read the rest from the file. In a very large
  project the first search can take too long and show nothing: type one more letter.

The editors for other files have **Ask the agent** and notes, too: see [All guides](README.md#what-the-editors-share).

## Work through a plan

- **Edit a plan in the chat:** a plan an agent wrote can show in its reply as a small card.
  Tick its checkboxes, edit its text, or press **Open in tab** for the full editor. It is the
  file itself, saved the same way, and it always shows the file as it is now. The agent does
  this by writing `::markwright{path="docs/plan.md"}` on a line of its own.
- **Start a task from a plan:** point at an open checkbox and press the paper plane at its right. This one
  **is sent at once**: the agent in the thread gets the task with everything under it, does only
  that, and ticks its box. If it is busy, the task waits for its turn. If you have already begun
  a message, the task is only added to it. It isn't sent either when the file has unsaved edits
  or the thread is new. Then **you** send it. Plans shown in the chat don't have this button.

## Files that steer agents

**Agent file** (a button in the header) shows what to know about a file that steers agents. It only
warns, and never changes the file:

- `CLAUDE.md` and `CLAUDE.local.md`: a warning over 200 lines, as Anthropic advises to stay below that.
- `SKILL.md`: its `name` and `description`, and what is wrong with them by the
  [Agent Skills standard](https://agentskills.io/specification). Claude Code itself is less strict.
- Cursor rules (`.mdc`): `description`, `globs` and `alwaysApply`, and when Cursor applies the rule.
- `@docs/guide.md` in `CLAUDE.md` or `AGENTS.md` is a link: ⌘-click opens the file. One that leads
  nowhere gets a wavy line and counts as a warning. A name without an ending such as `.md` stays
  plain text, because `@name` is mostly a person, a team or a package.

## Who changed what

**Who changed what** (a button under **History**) shows a line beside each block, or item of a list:
one blue line where you changed it last, two green ones where something outside Markwright did, also
while the file was closed, if **History** had a version of it by then. Point at a block to see when. It comes from the versions in **History**, so
without a line, a block is as it was in the oldest one. A suggestion you accept counts as yours, and
the lines are never in the file.

## Check a document

An agent can **check** that a document it wrote opens for visual editing
(`bb markwright check`). It learns why not, and which lines show only as source.
