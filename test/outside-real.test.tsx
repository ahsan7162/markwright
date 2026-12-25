// Another program changes real files, a few blocks at a time, and the user undoes it. The
// files are the READMEs of the packages in node_modules, as in safety.test.ts.
import { readdirSync, readFileSync } from "node:fs";
import { cleanup, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef, type MutableRefObject } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { outsideChanges, undoChanges } from "../editor/outside-changes";
import { RichEditor } from "../editor/RichEditor";
import { openDocument } from "../fidelity/document";
import { joinFile } from "../fidelity/text";
import type { Writer } from "../opener/document-session";

afterEach(cleanup);
const root = `${process.cwd()}/node_modules/`;
const files = readdirSync(root)
  .filter((name) => !name.startsWith(".") && !name.startsWith("@"))
  .flatMap((name) => readdirSync(root + name).filter((file) => /^readme\.md$/i.test(file)).map((file) => `${name}/${file}`))
  .sort()
  .filter((_, i) => i % Number(process.env.EVERY ?? 3) === 0 /* EVERY=1: all of them */);

/** Far enough apart, two writes are two steps for ⌘Z. */
let apart = 0;
const clock = Date.now;
vi.spyOn(Date, "now").mockImplementation(() => clock() + apart);

it("gives every file back exactly when all is undone, in one go, one by one or with ⌘Z", { timeout: 60_000 }, async () => {
  const wrong: string[] = [];
  let [changed, marks, held, steps] = [0, 0, 0, 0];
  for (const name of files) {
    const text = readFileSync(root + name, "utf8");
    const opened = openDocument(text);
    if (!opened.ok || text.length > 30_000 || opened.baseline.segments.length < 4) continue;
    const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
    const view = render(<RichEditor text={text} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
    const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
    await new Promise((resolve) => setTimeout(resolve, 0));
    let seed = [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) & 0x7fffffff, 7);
    const random = (below: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff, (seed >> 8) % below);
    for (const oneByOne of [false, true]) {
      // The agent writes twice before the user looks.
      const blocks = opened.baseline.segments.map(({ raw, trail }) => raw + trail);
      let agent = text;
      const written = [text];
      apart += 10_000;
      for (let write = 0; write < 2; write += 1) {
        for (let n = 0; n < 2; n += 1) {
          const at = random(blocks.length);
          const kind = random(5);
          if (kind === 0) blocks.splice(at, 1);
          else if (kind === 1) blocks.splice(at, 0, `New text ${random(99)}.\n\n`);
          else if (kind === 2) blocks[at] = `Other *text* ${random(99)}.\n\n`;
          else if (kind === 3 && blocks[at]) {
            // Two items of a list, or two lines of anything else.
            const lines = blocks[at]!.split("\n");
            for (const i of [0, lines.length >> 1]) lines[i] = lines[i]!.replace(/[a-z]{4,}(?![^(]*\))/, "edited");
            blocks[at] = lines.join("\n");
          } else blocks[at] = (blocks[at] ?? "a\n\n").replace(/[a-z]{4,}/, "changed");
        }
        agent = joinFile(opened.baseline.parts, blocks.join(""), text);
        if (!openDocument(agent).ok) break;
        const before = editor.state.doc;
        if (oneByOne) apart += 10_000;
        else written.length = 1;
        writer.current!.applyExternal(agent, "outside");
        // Only how it is written changed: that is no step.
        if (editor.state.doc.eq(before)) written.push("");
        written.push(agent);
      }
      if (writer.current!.getText() !== agent) break; // refused: nothing was shown
      changed += 1;
      if (!written.includes("")) {
        const marked = outsideChanges(editor.state).length;
        const there = async (i: number, go: "undo" | "redo") => {
          editor.commands[go]();
          const { text: now, proven } = await writer.current!.textForSave!();
          if (now !== written[i] || !proven) wrong.push(`${name} ${oneByOne}: ${go} to version ${i} of ${written.length - 1}`);
          writer.current!.saved(now);
          steps += 1;
        };
        for (let i = written.length - 2; i >= 0; i -= 1) await there(i, "undo");
        if (outsideChanges(editor.state).length) wrong.push(`${name} ${oneByOne}: marks after all was undone`);
        for (let i = 1; i < written.length; i += 1) await there(i, "redo");
        if (outsideChanges(editor.state).length !== marked) wrong.push(`${name} ${oneByOne}: other marks after redo`);
      }
      const waiting = outsideChanges(editor.state);
      marks += waiting.length;
      if (oneByOne) {
        for (let left = waiting.length; left > 0; left = outsideChanges(editor.state).length) {
          undoChanges(editor.view, [outsideChanges(editor.state)[random(left)]!.id]);
          // One undo can settle another: a block is as it was once the address of its link is back.
          if (outsideChanges(editor.state).length >= left) throw new Error(`${name}: an undo did nothing`);
          const saved = await writer.current!.textForSave!();
          if (!saved.proven) held += 1;
          // Nothing is written in a new way: each line is from the file before, or from the agent's.
          const known = new Set([text, agent].join("\n").split(/\r?\n/));
          for (const line of saved.text.split(/\r?\n/)) if (!known.has(line)) wrong.push(`${name}: wrote ${JSON.stringify(line.slice(0, 90))}`);
        }
      } else undoChanges(editor.view);
      const { text: back, proven } = await writer.current!.textForSave!();
      if (!proven) held += 1;
      if (back !== text) wrong.push(`${name} ${oneByOne} (${waiting.length} marks)`);
      writer.current!.applyExternal(text);
      if (writer.current!.getText() !== text) wrong.push(`${name}: not reset`);
    }
    view.unmount();
  }
  console.log(`outside changes: ${changed} rounds, ${marks} marks, ${steps} times ⌘Z or ⇧⌘Z, ${wrong.length} not exact, ${held} held`);
  expect(wrong).toEqual([]);
  expect(held).toBe(0);
  expect(changed).toBeGreaterThan(50);
});
