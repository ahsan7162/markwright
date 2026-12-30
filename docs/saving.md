# Saving and history

A save touches only what you edited, and nothing is overwritten silently. This page is about Markdown. The other editors have the same saving, **History** and conflict handling. What a save does to an Office file is in [All guides](README.md#saving-office-files).

## When it saves

- Autosaves 800 ms after you stop typing; ⌘S saves at once. A pending save is flushed
  when the tab loses focus or closes.
- To save only by hand, turn **Save automatically** off in Markwright's settings in bb, or run
  `bb plugin config markwright set autosave false`. A file then changes only when you press
  **Save** or ⌘S, so an agent watching it never sees half-typed text. **Discard** throws your
  unsaved changes away. Until you save, they are kept in a local draft: close the tab, and
  they are there, still unsaved, when you open the file again.
- **The save mark** before the status says how your file is: a dot while something isn't saved, a dot that
  breathes while saving, a tick that draws itself once it is. With *Reduce motion* on in your system settings,
  nothing in Markwright moves; things only fade.
- After a save, the header says what it changed, such as "Saved: 1 line changed". Point at
  it for a short before and after, or click it to see the whole change, or everything that
  changed since you opened the file.

## What a save changes

- Only what you edit changes in the file. In a list or table, that is the item or row:
  the others keep their bullets, indents, numbers and column padding exactly. (Numbers
  below an item you add or remove do move on.)
- What you edit or add follows the file's own style: `*` or `-` bullets, how far lists are
  indented, `_italic_` or `*italic*`, `__bold__`, underlined headings and `~~~` code blocks.
  Where Markdown can't read that style, such as `_` inside a word, it uses the usual one.
- Bare links (`https://…`, `<https://…>`) stay bare, and in a file that mixes Windows and
  Unix line endings each line keeps its own.

## The check before each save

Every save is read back before it is written. If Markdown would read your change
differently from what you see, Markwright doesn't write it: a banner offers
**Show me**, **Undo**, **Edit source** or **Save anyway**. It saves by itself once a
later edit makes it fine. (Closing the tab keeps your change as a local draft. If
there is no room for one, the change is written after all rather than lost.)

## When you and an agent edit the same file

- Every write is compare-and-swap on the file's SHA-256, so nothing is overwritten silently.
  If an agent changed the file while you had unsaved edits, Markwright keeps both and goes on.
- Where you both changed the same paragraph, list item or table, it asks: your version is blue,
  theirs is green below it, each with **Keep mine** and **Use theirs**. Nothing is saved until
  you have chosen for all of them.
- When it can't merge, a banner offers **Compare**, **Use theirs** or **Keep mine** for the
  whole file: in **Source**, where you both changed the same lines or lines next to each other, when you changed the front matter, and for a draft you restore
  after the file has changed.

## History

![Earlier versions of a file by day, and one compared with the file now](../screenshots/4-history.png)

- **History** (the clock in the header) lists earlier versions of the file. Pick one to see what changed
  since, and **Go back to this version** to bring it back; the text you had stays in the
  list. Versions are kept from the first change Markwright saves, or sees an agent make while
  the file is open. Your saves within 5 minutes count as one version.
- Those versions are full copies of the text, in Markwright's own database in bb's data
  folder, on the machine that runs bb. Text you delete from a file stays there until its
  version goes: after 30 days (the next time any version is kept, listed or used for **Who changed what**), or once the file has 100 newer ones or 20 MB of them. A file
  you rename or move starts a new history. Files over 4 MB have none.

## When something goes wrong

- If the file is moved or deleted while it is open, saving stops and a banner offers
  **Save a copy** (to a new file, never over an existing one) or **Put it back here**. If
  the file comes back, Markwright goes on by itself.
- If a save fails or is held back, or a conflict is open, your text is also kept in a local draft and
  offered back the next time you open the file.
