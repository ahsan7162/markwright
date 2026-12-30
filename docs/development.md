# Development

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
