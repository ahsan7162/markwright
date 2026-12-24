// An agent suggests changes to real files, the user has edited them since, and accepts all, some
// or none. The files are those of outside-real.test.tsx.
import { readdirSync, readFileSync } from "node:fs";
import { act, cleanup, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef, type MutableRefObject } from "react";
import { afterEach, expect, it } from "vitest";
import { keepChanges, outsideChanges, undoChanges } from "../editor/outside-changes";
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
  .filter((_, i) => i % Number(process.env.EVERY ?? 3) === 1 % Number(process.env.EVERY ?? 3) /* EVERY=1: all of them */);

it("writes only lines of the file and of the suggestion, and never loses the user's", { timeout: 60_000 }, async () => {
  const wrong: string[] = [];
  let [rounds, marks, held, exact] = [0, 0, 0, 0];
  for (const name of files) {
    const base = readFileSync(root + name, "utf8");
    const first = openDocument(base);
    if (!first.ok || base.length > 30_000 || first.baseline.segments.length < 4) continue;
    let seed = [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) & 0x7fffffff, 11);
    const random = (below: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff, (seed >> 8) % below);
    const segments = first.baseline.segments.map(({ raw, trail }) => raw + trail);
    const build = (blocks: readonly string[]) => joinFile(first.baseline.parts, blocks.join(""), base);
    for (const edited of [false, true]) {
      // Per block of the file, what stands there after the agent, and after the user.
      const [suggested, own] = [segments.map((block) => [block]), segments.map((block) => [block])];
      for (let n = 0; n < 4; n += 1) {
        const at = random(segments.length - 1);
        const kind = random(5);
        if (kind === 0) suggested[at] = [];
        else if (kind === 1) suggested[at]!.unshift(`New text ${random(99)}.\n\n`);
        else if (kind === 2) [suggested[at], suggested[at + 1]] = [random(2) ? [] : [`Both in ${random(99)}.\n\n`], []];
        else {
          const lines = segments[at]!.split("\n");
          for (const i of kind === 3 ? [0] : [0, lines.length >> 1]) lines[i] = lines[i]!.replace(/[a-z]{4,}(?![^(]*\))/, "edited");
          suggested[at] = [lines.join("\n")];
        }
        // The user was in the same place, or just beside it: a new paragraph, or one instead of the block.
        const beside = Math.min(at + random(2), segments.length - 1);
        if (edited && n < 2) own[beside] = random(3) ? [`Mine, ${n}.\n\n`, ...own[beside]!] : [`Mine, ${n}.\n\n`];
      }
      const [text, file] = [build(suggested.flat()), build(own.flat())];
      const opened = openDocument(file);
      if (!openDocument(text).ok || !opened.ok) continue;
      const known = new Set([file, text].join("\n").split(/\r?\n/));
      const mine = ["Mine, 0.", "Mine, 1."].filter((line) => file.split(/\r?\n/).includes(line));
      for (const how of ["all", "some", "none"] as const) {
        const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
        const view = render(<RichEditor text={file} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} suggestion={{ id: 1, base, text, settled: [] }} />);
        const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
        await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
        if (writer.current!.getText() !== file) wrong.push(`${name}: only showing it changed the text`);
        rounds += 1;
        marks += outsideChanges(editor.state).length;
        act(() => {
          if (how === "all") undoChanges(editor.view);
          else if (how === "none") keepChanges(editor.view);
          else for (let i = 0; outsideChanges(editor.state).length; i += 1) (i % 2 ? keepChanges : undoChanges)(editor.view, [outsideChanges(editor.state)[random(outsideChanges(editor.state).length)]!.id]);
        });
        const saved = await writer.current!.textForSave!();
        if (!saved.proven) held += 1;
        const lines = saved.text.split(/\r?\n/);
        if (how === "none" && saved.text !== file) wrong.push(`${name}: rejecting changed the file`);
        // `[name\][]`: the user took out the line that says where it goes, so now it is plain text.
        for (const line of lines) if (!known.has(line) && !known.has(line.replace(/\\\]/g, "]"))) wrong.push(`${name} ${edited} ${how}: wrote ${JSON.stringify(line.slice(0, 90))}`);
        for (const line of mine) if (!lines.includes(line)) wrong.push(`${name} ${how}: lost ${line}`);
        if (how === "all" && !edited) {
          const plain = (version: string) => version.replace(/\r\n/g, "\n").replace(/\n{2,}/g, "\n").trim();
          if (plain(saved.text) !== plain(text)) wrong.push(`${name}: accepting all isn't the suggestion`);
          else if (saved.text === text) exact += 1;
        }
        view.unmount();
      }
    }
  }
  console.log(`suggestions: ${rounds} rounds, ${marks} marks, ${wrong.length} wrong, ${held} held, ${exact} accepted whole to the byte`);
  expect(wrong.slice(0, 40)).toEqual([]);
  expect(held).toBe(0);
  expect(rounds).toBeGreaterThan(100);
});
