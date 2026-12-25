// The user and an agent edit real files at the same time, block by block, so what the merge must
// give is known. The files are those of outside-real.test.tsx.
import { readdirSync, readFileSync } from "node:fs";
import { act, cleanup, render } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { createRef, type MutableRefObject } from "react";
import { afterEach, expect, it } from "vitest";
import { keepChanges, kindOf, outsideChanges, undoChanges } from "../editor/outside-changes";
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
  .filter((_, i) => i % Number(process.env.EVERY ?? 3) === 2 % Number(process.env.EVERY ?? 3) /* EVERY=1: all of them */);

const lines = (text: string) => text.split(/\r?\n/).filter((line) => line.trim());

it("keeps what both did, and asks only where it is the same block", { timeout: 60_000 }, async () => {
  const wrong: string[] = [];
  let [rounds, asked, held, exact] = [0, 0, 0, 0];
  for (const name of files) {
    const base = readFileSync(root + name, "utf8");
    const first = openDocument(base);
    if (!first.ok || base.length > 30_000 || first.baseline.segments.length < 6) continue;
    let seed = [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) & 0x7fffffff, 7);
    const random = (below: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff, (seed >> 8) % below);
    const segments = first.baseline.segments.map(({ raw, trail }) => raw + trail);
    const build = (blocks: readonly string[]) => joinFile(first.baseline.parts, blocks.join(""), base);
    for (const clash of [false, true]) {
      const [mine, theirs, both] = [[...segments], [...segments], [...segments]];
      const change = (at: number, who: string) => {
        const block = segments[at]!;
        const kind = random(4);
        if (kind === 0) return `${who} added ${at}.\n\n${block}`;
        if (/^\s*\[/.test(block)) return block; // others may refer to it
        if (kind === 1) return "";
        return block.replace(/(^|\n)([^\n]*?)([a-z]{4,})(?![^(]*\))/, `$1$2${who.toLowerCase()}`);
      };
      const taken = new Set<number>();
      for (let n = 0; n < 6; n += 1) {
        // Often right beside each other.
        const at = n % 2 ? Math.min([...taken].at(-1)! + 1, segments.length - 1) : random(segments.length - 1);
        if (taken.has(at)) continue;
        taken.add(at);
        const side = n % 2 ? theirs : mine;
        side[at] = both[at] = change(at, n % 2 ? "Theirs" : "Mine");
      }
      let place = -1;
      if (clash) {
        place = segments.findIndex((block, at) => !taken.has(at) && !taken.has(at - 1) && !taken.has(at + 1) && /^[A-Z][a-z]+ [a-z]+/.test(block));
        if (place < 0) continue;
        mine[place] = segments[place]!.replace(/^\w+/, "Myself");
        theirs[place] = segments[place]!.replace(/^\w+/, "Themselves");
      }
      const [own, other] = [build(mine), build(theirs)];
      const opened = openDocument(own);
      const agents = openDocument(other);
      if (!agents.ok || !opened.ok) continue;
      // Two lists, say, become one when the text between them goes: then a question is right, too.
      const count = (blocks: readonly string[]) => blocks.reduce((sum, block) => sum + (block === "" ? 0 : /^(Mine|Theirs) added/.test(block) ? 2 : 1), 0);
      const joined = opened.baseline.segments.length !== count(mine) || agents.baseline.segments.length !== count(theirs);
      for (const how of clash ? (["mine", "theirs"] as const) : (["merge"] as const)) {
        const writer = createRef<Writer>() as MutableRefObject<Writer | null>;
        const view = render(<RichEditor text={own} opened={opened} writer={writer} resolveImageSrc={(src) => src} onDirty={() => {}} onOpenLink={() => {}} />);
        const { editor } = view.getByLabelText("Document") as HTMLElement & { editor: Editor };
        await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
        rounds += 1;
        let result = "";
        act(() => void (result = writer.current!.merge!(base, other)));
        const asks = result === "asks";
        if (asks) {
          asked += 1;
          if (!clash && !joined) wrong.push(`${name}: asked about ${outsideChanges(editor.state).map(({ from, to }) => JSON.stringify(editor.state.doc.textBetween(from, to, "|").slice(0, 60)))}`);
          if (writer.current!.getText() !== own) wrong.push(`${name}: asking changed the text`);
          act(() => (how === "theirs" ? undoChanges : keepChanges)(editor.view));
          act(() => void (result = writer.current!.merge!(base, other)));
        } else if (clash) wrong.push(`${name}: didn't ask`);
        if (result !== "merged" || kindOf(editor.state) === "clash") wrong.push(`${name} ${how}: ${result}`);
        const saved = await writer.current!.textForSave!();
        if (!saved.proven) held += 1;
        if (!asks) {
          // Their part is one step to undo, and to do again.
          act(() => void editor.commands.undo());
          if ((await writer.current!.textForSave!()).text !== own) wrong.push(`${name} ${how}: ⌘Z isn't mine`);
          act(() => void editor.commands.redo());
          if ((await writer.current!.textForSave!()).text !== saved.text) wrong.push(`${name} ${how}: ⇧⌘Z isn't both`);
        }
        if (clash) both[place] = how === "theirs" ? theirs[place]! : mine[place]!;
        const expected = build(both);
        if (joined && how !== "theirs") {
          const text = lines(saved.text);
          for (const line of lines(own)) if (!lines(base).includes(line) && !text.includes(line)) wrong.push(`${name} ${how}: lost ${line.slice(0, 80)}`);
          for (const line of lines(own)) if (lines(other).includes(line) && !text.includes(line)) wrong.push(`${name} ${how}: lost ${line.slice(0, 80)}, which both have`);
        }
        if (joined && !asks && how === "merge") for (const line of lines(other)) if (!lines(base).includes(line) && !lines(saved.text).includes(line)) wrong.push(`${name}: lost theirs, ${line.slice(0, 80)}`);
        if (joined) {
          view.unmount();
          continue;
        }
        if (saved.text === expected) exact += 1;
        const [got, want] = [lines(saved.text), lines(expected)];
        const at = got.findIndex((line, i) => line !== want[i]);
        if (at >= 0 || got.length !== want.length) wrong.push(`${name} ${how}: ${JSON.stringify(got[at]?.slice(0, 80))} for ${JSON.stringify(want[at < 0 ? got.length : at]?.slice(0, 80))}`);
        // The user can still take back all the other one did.
        act(() => undoChanges(editor.view));
        const back = lines(await writer.current!.textForSave!().then(({ text }) => text));
        if (how !== "theirs" && back.join("\n") !== lines(own).join("\n")) wrong.push(`${name} ${how}: undoing their part isn't mine`);
        view.unmount();
      }
    }
  }
  console.log(`merges: ${rounds} rounds, ${asked} asked, ${wrong.length} wrong, ${held} held, ${exact} right to the byte`);
  expect(wrong.slice(0, 40)).toEqual([]);
  expect(held).toBe(0);
  expect(rounds).toBeGreaterThan(50);
});
