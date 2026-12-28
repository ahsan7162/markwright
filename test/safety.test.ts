// The safety test: thousands of edits on real files. Every save that says it was checked is
// read back here again, by a comparison of its own, so no save can skip or fake the check.
// The files are the READMEs and changelogs of the packages in node_modules: real writing by
// hundreds of people, the same for everyone through package-lock.json.
import { readdirSync, readFileSync } from "node:fs";
import { splitListItem } from "@tiptap/pm/schema-list";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { expect, it } from "vitest";
import { withAddresses } from "../fidelity/addresses";
import { contentNodes, openDocument, proveBody, saveWithProof, saveWithRemoteProof, type RemoteProof } from "../fidelity/document";
import { codec } from "./edit";

const { nodes, marks } = codec.schema;
const root = `${process.cwd()}/node_modules/`;
const files = readdirSync(root)
  .filter((name) => !name.startsWith("."))
  .flatMap((name) => (name.startsWith("@") ? readdirSync(root + name).map((inner) => `${name}/${inner}`) : [name]))
  .flatMap((name) => readdirSync(root + name).filter((file) => /^(readme|changelog)\.md$/i.test(file)).map((file) => `${name}/${file}`))
  .sort();

/** What a reader sees: each piece of text or object with its formatting and the blocks it is in. */
function meaning(blocks: readonly PMNode[]): string {
  const out: string[] = [];
  const walk = (node: PMNode, inside: string) => {
    const { level, checked, language, raw } = node.attrs;
    const here = `${inside}/${node.type.name}${JSON.stringify({ level, checked, language, raw })}`;
    if (node.isTextblock) {
      let [line, before] = ["", ""];
      node.forEach((child) => {
        if (child.isText && !child.text!.trim()) {
          line += child.text;
          return; // a space looks the same in any formatting
        }
        const look = child.marks.map((mark) => mark.type.name + (mark.attrs.href ?? "")).sort().join();
        line += (look === before ? "" : `{${look}}`) + (child.isText ? child.text : `<${child.type.name} ${child.attrs.src ?? child.attrs.raw ?? ""}>`);
        before = look;
      });
      line = line.replace(/\s+/g, " ").trim();
      if (line) out.push(`${here} ${line}`);
    } else if (node.isLeaf) out.push(here);
    else node.forEach((child) => walk(child, here));
  };
  blocks.forEach((block) => walk(block, ""));
  return out.join("\n");
}

/** The answer a proof worker gives, as in the app. */
const worker: RemoteProof = async (doc, body) => {
  const current = contentNodes(doc).map(withAddresses);
  const { ok, same } = proveBody(body, current, codec);
  return { ok, same, serialized: codec.serialize(current) };
};

/** Random, but the same on every run: a file's edits depend only on its name. */
function randomFor(name: string) {
  let seed = [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) & 0x7fffffff, 7);
  return (below: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff, (seed >> 8) % below);
}

interface Edit {
  kind: string;
  doc: PMNode;
}

const TYPED = ["*", "_", "`", "<", "|", "[", "#", "&", "1. ", "- ", "\\", "~", "$", "https://a.dev/b_c "];

/** The edits to try on one document. `small`: typing or ticking, which should change one line. */
function editsOf(doc: PMNode, random: (below: number) => number): { small: Edit[]; other: Edit[] } {
  const [small, other]: [Edit[], Edit[]] = [[], []];
  const change = (list: Edit[], kind: string, make: (tr: Transform) => unknown) => {
    const tr = new Transform(doc);
    try {
      make(tr);
      tr.doc.check();
    } catch {
      return; // not possible there, as in the editor
    }
    if (tr.docChanged) list.push({ kind, doc: tr.doc });
  };
  const typing = (kind: string, at: number, text = " x") => change(small, kind, (tr) => tr.insert(at, codec.schema.text(text, doc.resolve(at).marks())));

  const tops = new Map<string, Array<{ node: PMNode; pos: number }>>();
  doc.forEach((node, pos) => void (tops.get(node.type.name) ?? tops.set(node.type.name, []).get(node.type.name)!).push({ node, pos }));
  for (const [type, list] of tops) {
    for (const { node, pos } of new Set([list[0]!, list[list.length >> 1]!, list[list.length - 1]!])) {
      const ends: number[] = [];
      let task: number | null = null;
      node.descendants((inner, at) => {
        if (inner.isText) ends.push(pos + 1 + at + inner.nodeSize);
        if (inner.type.name === "taskItem") task ??= pos + 1 + at;
      });
      if (ends.length === 0) continue;
      typing(`type in the first text of a ${type}`, ends[0]!);
      if (ends.length > 1) typing(`type in the last text of a ${type}`, ends[ends.length - 1]!);
      if (task !== null) change(small, "tick", (tr) => tr.setNodeAttribute(task!, "checked", !doc.nodeAt(task!)!.attrs.checked));
    }
  }

  const lines: Array<{ node: PMNode; pos: number; item: boolean }> = [];
  doc.descendants((node, pos, parent) => {
    if ((node.type.name === "paragraph" || node.type.name === "heading") && node.textContent.length > 8) lines.push({ node, pos, item: parent?.type.name === "listItem" });
  });
  const top = [...tops.values()].flat();
  if (lines.length > 0) {
    const { node, pos, item } = lines[random(lines.length)]!;
    const words = [...node.textBetween(0, node.content.size, " ", " ").matchAll(/\S+/g)].map((word) => [pos + 1 + word.index, pos + 1 + word.index + word[0].length] as const);
    const [from, to] = words[random(words.length)]!;
    const middle = from + ((to - from) >> 1);
    const text = TYPED[random(TYPED.length)]!;
    change(other, `type ${text}`, (tr) => tr.insert(random(2) ? from : middle, codec.schema.text(text)));
    for (const name of ["bold", "italic", "strike", "code", "mark", "kbd", "sup"]) change(other, `${name} a word`, (tr) => tr.addMark(from, to, marks[name]!.create()));
    change(other, "bold half a word", (tr) => tr.addMark(from, middle, marks.bold!.create()));
    change(other, "clear formatting", (tr) => tr.removeMark(pos + 1, pos + 1 + node.content.size));
    change(other, "delete a word", (tr) => tr.delete(from, to));
    change(other, "empty a line", (tr) => tr.delete(pos + 1, pos + 1 + node.content.size));
    if (!item) change(other, "split", (tr) => tr.split(from));
    else {
      const state = EditorState.create({ doc, selection: TextSelection.create(doc, from) });
      splitListItem(nodes.listItem!)(state, (tr) => other.push({ kind: "split an item", doc: tr.doc }));
    }
    if (!item) change(other, "heading or text", (tr) => tr.setNodeMarkup(pos, node.type === nodes.heading ? nodes.paragraph! : nodes.heading!, node.type === nodes.heading ? {} : { level: 2 }));
    const block = top[random(top.length)]!;
    change(other, "delete a block", (tr) => tr.delete(block.pos, block.pos + block.node.nodeSize));
  }
  return { small, other };
}

/** The lines that differ, from the first to the last. */
function changed(before: string, after: string): { was: string[]; is: string[] } {
  const [a, b] = [before.split("\n"), after.split("\n")];
  let start = 0;
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  return { was: a.slice(start, a.length - end), is: b.slice(start, b.length - end) };
}

const head = (lines: string[]) => lines.slice(0, 4).join("\n    ");

it("no save of a real file skips the check", async () => {
  const count = { edits: 0, held: 0, small: 0, oneLine: 0 };
  const skipped: string[] = [];
  for (const name of files) {
    const text = readFileSync(root + name, "utf8");
    const opened = openDocument(text, codec);
    if (!opened.ok) continue;
    const { small, other } = editsOf(opened.doc, randomFor(name));
    for (const [i, { kind, doc }] of [...small, ...other].entries()) {
      // Half the saves are proven by a worker, and half here, as when there is no worker.
      const saved = i % 2 ? saveWithProof(doc, opened.baseline, codec) : await saveWithRemoteProof(doc, opened.baseline, codec, worker);
      count.edits += 1;
      const inFile = changed(text, saved.text);
      if (i < small.length) {
        count.small += 1;
        if (inFile.was.length <= 1 && inFile.is.length <= 1) count.oneLine += 1;
      }
      if (!saved.proven) {
        count.held += 1; // not written: the user is asked first
        continue;
      }
      const again = openDocument(saved.text, codec, { doc, previous: opened.baseline });
      const [want, got] = [meaning(contentNodes(doc).map(withAddresses)), again.ok ? meaning(contentNodes(again.doc)) : `read-only: ${again.reason}`];
      if (want === got) continue;
      const read = changed(want, got);
      skipped.push(`${name}, ${kind}\n  the file had    ${head(inFile.was)}\n  and now has     ${head(inFile.is)}\n  the editor has  ${head(read.was)}\n  it reads as     ${head(read.is)}`);
    }
  }
  console.info(`safety test: ${count.edits} edits, ${count.held} held for the user, ${((100 * count.oneLine) / count.small).toFixed(1)}% of small edits changed one line`);
  expect(skipped.length, skipped.slice(0, 10).join("\n\n")).toBe(0);
  // Enough real edits for the above to mean something, few held, and small edits stay small.
  expect(count.edits).toBeGreaterThan(5000);
  expect(count.held / count.edits).toBeLessThan(0.01);
  expect(count.oneLine / count.small).toBeGreaterThan(0.98);
}, 180_000);
