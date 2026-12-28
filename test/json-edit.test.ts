// Many edits of real JSON files: each result reads back as what was meant, and the rest of the text is untouched.
import { readFileSync } from "node:fs";
import type { Node } from "jsonc-parser";
import { describe, expect, it } from "vitest";
import { readDoc, type Doc } from "../files/json/doc";
import { applyEdit, between, existing, fresh, freeKey, insertAt, inverse, isBranch, itemOf, keyOf, layout, movedBy, moveTo, rearrange, setKey, setValue, sortKeys, sourceAs, sourceOf, sourceOfString, sourceOfTyped, styleOf, valueOf, type Edit } from "../files/json/edit";

const open = (text: string, path = "/a.jsonc"): Doc => readDoc(text, path);

/** What the text means, with repeated keys, the order of keys and numbers as they are written. */
type Model = { list: Model[] } | { keys: [string, Model][] } | string;
const modelOf = (doc: Doc, node: Node): Model =>
  node.type === "array"
    ? { list: node.children!.map((item) => modelOf(doc, item)) }
    : node.type === "object"
      ? { keys: node.children!.map((item) => [keyOf(item)!, modelOf(doc, valueOf(item))]) }
      : node.type === "string"
        ? JSON.stringify(node.value)
        : sourceOf(doc, node);

function randomFor(name: string) {
  let seed = [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) & 0x7fffffff, 7);
  return (below: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), (seed >> 8) % below);
}

const branches = (root: Node): Node[] => {
  const all: Node[] = [];
  const walk = (node: Node) => {
    if (isBranch(node)) all.push(node);
    node.children?.forEach((item) => walk(valueOf(item)));
  };
  walk(root);
  return all;
};
/** The items of a model, to change it by hand. */
const itemsOf = (model: Model): unknown[] => ("list" in (model as object) ? (model as { list: unknown[] }).list : (model as { keys: unknown[] }).keys);
const modelAt = (doc: Doc, root: Model, node: Node): Model => {
  const way: number[] = [];
  for (let at = itemOf(node); at.parent; at = itemOf(at.parent)) way.unshift(at.parent.children!.indexOf(at));
  return way.reduce<Model>((model, i) => {
    const item = itemsOf(model)[i]!;
    return (Array.isArray(item) ? item[1] : item) as Model;
  }, root);
};

const commented = `// top
{ // of the object
  "name": "caf\\u00e9 \\/ bar", // the name
  /* a block
     of two lines */
  "big": 12345678901234567890, "same": 1.50, "same": -0.0e+10,

  "list": [
    // first
    1, // one
    /* before two */ 2,
    3 // three, with no comma
  ],
  "inline": [1, 2, 3, [ 4 ], { "a": 1, "b": 2 }], // end
  "empty": {}, "none": [ ],
  "noted": { // nothing yet
  },
  "deep": {
\t"tabs": { "x": null },
    "list": [{ "id": 2, "n": "b" }, { "id": 1, "n": "a" }, { "id": 3 }] },
}
// bottom
`;
const samples: Record<string, string> = {
  "package-lock.json": readFileSync("package-lock.json", "utf8"),
  "package.json": readFileSync("package.json", "utf8"),
  "tsconfig.json": readFileSync("tsconfig.json", "utf8"),
  "minified": JSON.stringify(JSON.parse(readFileSync("node_modules/typescript/package.json", "utf8"))),
  "tabs and CRLF": JSON.stringify(JSON.parse(readFileSync("node_modules/vitest/package.json", "utf8")), null, "\t").replace(/\n/g, "\r\n"),
  "with comments": commented,
  "with a mark at the start": `\uFEFF${commented}`,
  "comments and CRLF": commented.replace(/\n/g, "\r\n"),
};

const words = (text: string) => text.match(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g) ?? [];

describe.each(Object.keys(samples))("random edits of %s", (name) => {
  it("mean what they should, leave the rest, and can be taken back", () => {
    const random = randomFor(name);
    const first = open(samples[name]!);
    expect(first.broken).toBe(false);
    const model0 = JSON.stringify(modelOf(first, first.root!));
    const rounds = first.text.length > 100_000 ? 150 : 1200;
    const counts: Record<string, number> = {};
    let doc = first;
    for (let round = 0; round < rounds; round += 1) {
      if (round % 12 === 0) doc = first; // some edits after each other, and then from the start
      const { root } = doc;
      const model = modelOf(doc, root!);
      const all = branches(root!);
      const parent = all[random(all.length)]!;
      const items = parent.children!;
      const own = itemsOf(modelAt(doc, model, parent));
      const at = items.length ? random(items.length) : 0;
      const inObject = parent.type === "object";
      const wrap = (key: string, value: Model) => (inObject ? [key, value] : value);
      let edit: Edit | null = null;
      const kind = ["value", "key", "insert", "copy", "delete", "delete many", "move", "shuffle", "elsewhere", "sort", "type"][random(11)]!;
      let loses = false;
      if (kind === "value" && items.length) {
        const value = valueOf(items[at]!);
        const source = ["-12.50e3", '"a\\nb // c"', "null", '{"k":[1,2,{"z":3}]}', "[]"][random(5)]!;
        edit = setValue(doc, value, source);
        const now = open(source);
        own[at] = wrap(keyOf(items[at]!)!, modelOf(now, now.root!));
        loses = true;
      } else if (kind === "key" && inObject && items.length) {
        edit = setKey(doc, items[at]!, `new "key" ${round}`);
        (own[at] as unknown[])[0] = `new "key" ${round}`;
      } else if (kind === "insert") {
        const place = random(items.length + 1);
        const key = freeKey(parent, "added");
        const sources = ['{"a":[1,{"b":"x"}]}', "9007199254740993", '"text"'].slice(0, 1 + random(3));
        edit = insertAt(doc, parent, place, sources.map((source, i) => fresh(doc, source, `${key}${i}`)));
        own.splice(place, 0, ...sources.map((source, i) => {
          const now = open(source);
          return wrap(`${key}${i}`, modelOf(now, now.root!));
        }));
      } else if (kind === "copy" && items.length) {
        const place = random(items.length + 1);
        const key = freeKey(parent, "copy");
        edit = insertAt(doc, parent, place, [existing(doc, valueOf(items[at]!), key, true)]);
        const value = inObject ? (own[at] as [string, Model])[1] : own[at];
        own.splice(place, 0, wrap(key, structuredClone(value) as Model));
      } else if (kind === "delete" && items.length) {
        edit = rearrange(doc, parent, items.map((_, i) => i).filter((i) => i !== at));
        own.splice(at, 1);
        loses = true;
      } else if (kind === "delete many" && items.length) {
        const kept = items.map((_, i) => i).filter(() => random(2));
        edit = rearrange(doc, parent, kept);
        own.splice(0, own.length, ...kept.map((i) => own[i]));
        loses = true;
      } else if (kind === "move" && items.length > 1) {
        const place = random(items.length + 1);
        edit = moveTo(doc, valueOf(items[at]!), parent, place);
        const [moved] = own.splice(at, 1);
        own.splice(place > at ? place - 1 : place, 0, moved);
      } else if (kind === "shuffle" && items.length > 1) {
        const order = items.map((_, i) => i).sort(() => random(3) - 1);
        edit = rearrange(doc, parent, order);
        own.splice(0, own.length, ...order.map((i) => own[i]));
      } else if (kind === "elsewhere" && items.length) {
        const value = valueOf(items[at]!);
        const other = all[random(all.length)]!;
        let inside = false;
        for (let up: Node | undefined = other; up; up = up.parent) inside ||= up === value;
        if (inside || other === parent) continue;
        const place = random(other.children!.length + 1);
        const target = itemsOf(modelAt(doc, model, other));
        const key = freeKey(other, keyOf(items[at]!) ?? "item");
        edit = moveTo(doc, value, other, place);
        const [moved] = own.splice(at, 1);
        const plain = (inObject ? (moved as [string, Model])[1] : moved) as Model;
        target.splice(place, 0, other.type === "object" ? [key, plain] : plain);
      } else if (kind === "sort") {
        edit = sortKeys(doc, parent, true);
        const by = new Intl.Collator("en", { numeric: true });
        const sort = (one: Model) => {
          if (typeof one === "string") return;
          if ("keys" in one) one.keys.sort((a, b) => by.compare(a[0], b[0])).forEach(([, value]) => sort(value));
          else one.list.forEach(sort);
        };
        sort(modelAt(doc, model, parent));
      } else if (kind === "type" && items.length) {
        const value = valueOf(items[at]!);
        const source = sourceAs(doc, value, (["string", "number", "boolean", "null", "object", "array"] as const)[random(6)]!);
        edit = setValue(doc, value, source);
        const now = open(source);
        expect(now.broken).toBe(false);
        own[at] = wrap(keyOf(items[at]!)!, modelOf(now, now.root!));
        loses = true;
      }
      if (!edit) continue;
      counts[kind] = (counts[kind] ?? 0) + 1;
      const text = applyEdit(doc.text, edit);
      const next = open(text);
      const say = `${name}, round ${round}: ${kind}\n${doc.text.length < 4000 ? `${doc.text}\n=>\n${text}` : ""}`;
      expect(next.problems.filter(({ warning }) => !warning), say).toEqual([]);
      expect(JSON.stringify(modelOf(next, next.root!)), say).toBe(JSON.stringify(model));
      // Nothing is lost that wasn't deleted, and no comment is.
      if (!loses) expect(words(text).length, say).toBeGreaterThanOrEqual(words(doc.text).length);
      if (!samples[name]!.replace(/\r\n/g, "").includes("\n")) expect(/[^\r]\n/.test(text), say).toBe(false);
      let last = 0;
      for (const { at: from, remove } of edit.splices) {
        expect(from, say).toBeGreaterThanOrEqual(last);
        last = from + remove;
      }
      const back = inverse(doc.text, edit);
      expect(applyEdit(text, back), say).toBe(doc.text);
      const [there, home] = [movedBy(edit), movedBy(back)];
      for (const branch of all.slice(0, 200)) {
        const to = there(branch.offset);
        if (to === null || (edit.splices.some((one) => one.at === branch.offset) && loses)) continue;
        expect(text[to], say).toBe(doc.text[branch.offset]);
        expect(home(to), say).toBe(branch.offset);
      }
      if (edit.select !== undefined && kind !== "value" && kind !== "type") expect(open(text).root && text[edit.select], say).toMatch(/["\d[{\-tfn]/);
      doc = next;
    }
    expect(JSON.stringify(modelOf(first, open(samples[name]!).root!))).toBe(model0);
    expect(Object.keys(counts).length).toBeGreaterThan(8);
  });
});

describe("one edit", () => {
  const after = (text: string, make: (doc: Doc, root: Node) => Edit) => {
    const doc = open(text);
    return applyEdit(text, make(doc, doc.root!));
  };
  const child = (node: Node, i: number) => valueOf(node.children![i]!);

  it("follows the file's own way to write", () => {
    expect(after('{\r\n\t"a": 1\r\n}\r\n', (doc, root) => insertAt(doc, root, 1, [fresh(doc, '{"x":[1]}', "b")]))).toBe('{\r\n\t"a": 1,\r\n\t"b": {\r\n\t\t"x": [\r\n\t\t\t1\r\n\t\t]\r\n\t}\r\n}\r\n');
    expect(after('{"a":1}', (doc, root) => insertAt(doc, root, 1, [fresh(doc, "[1, 2]", "b")]))).toBe('{"a":1,"b":[1,2]}');
    expect(after('{ "a": [1, 2] }', (doc, root) => insertAt(doc, child(root, 0), 2, [fresh(doc, "3", "")]))).toBe('{ "a": [1, 2, 3] }');
    expect(after('{\n  "a": {}\n}', (doc, root) => insertAt(doc, child(root, 0), 0, [fresh(doc, "3", "x")]))).toBe('{\n  "a": {\n    "x": 3\n  }\n}');
    expect(after("[]", (doc, root) => insertAt(doc, root, 0, [fresh(doc, "3", "")]))).toBe("[\n  3\n]");
  });
  it("keeps a comment with its value, and the comma before it", () => {
    expect(after("[\n  1, // one\n  2 // two\n]", (doc, root) => insertAt(doc, root, 2, [fresh(doc, "3", "")]))).toBe("[\n  1, // one\n  2, // two\n  3\n]");
    expect(after("[\n  1, // one\n  2 // two\n]", (doc, root) => rearrange(doc, root, [1, 0]))).toBe("[\n  2, // two\n  1 // one\n]");
    expect(after("[\n  1, // one\n  2 // two\n]", (doc, root) => rearrange(doc, root, [0]))).toBe("[\n  1 // one\n]");
    expect(after("[1, 2, 3]", (doc, root) => rearrange(doc, root, [1, 2]))).toBe("[2, 3]");
    expect(after("[\n  1,\n  2,\n]", (doc, root) => rearrange(doc, root, [0]))).toBe("[\n  1,\n]");
    expect(after('{\n  "a": 1\n}', (doc, root) => rearrange(doc, root, []))).toBe("{}");
  });
  it("changes only the letters that differ in a text with escapes", () => {
    expect(sourceOfString("café / tea", '"caf\\u00e9 \\/ bar"')).toBe('"caf\\u00e9 \\/ tea"');
    expect(sourceOfString("aé", '"a"')).toBe('"aé"');
  });
  it("keeps a text a text, and else takes what is typed as it looks", () => {
    const doc = open('["1", 1, null]');
    const [text, number, none] = doc.root!.children!;
    expect(sourceOfTyped(doc, "12", text!)).toBe('"12"');
    expect(sourceOfTyped(doc, "1.10", number!)).toBe("1.10");
    expect(sourceOfTyped(doc, "true", none!)).toBe("true");
    expect(sourceOfTyped(doc, "0123", none!)).toBe('"0123"');
    expect(sourceOfTyped(doc, '{"a": 1}', none!)).toBe('{"a": 1}');
  });
  it("without a change is none", () => {
    const doc = open(commented);
    for (const item of doc.root!.children!) {
      const value = valueOf(item);
      expect(setKey(doc, item, keyOf(item)!).splices).toEqual([]);
      if (!isBranch(value)) expect(setValue(doc, value, value.type === "string" ? sourceOfString(value.value as string, sourceOf(doc, value)) : sourceOf(doc, value)).splices).toEqual([]);
    }
  });
});

describe("the whole text", () => {
  it("is the same data when written anew, with every comment", () => {
    for (const [name, text] of Object.entries(samples)) {
      const doc = open(text);
      const wanted = JSON.stringify(modelOf(doc, doc.root!));
      for (const style of [{ unit: "    " }, { unit: "\t" }, { minified: true, colon: ":" }]) {
        const now = layout(text, { ...styleOf(doc), colon: ": ", minified: false, ...style });
        const next = open(now);
        expect(next.broken, name).toBe(false);
        expect(JSON.stringify(modelOf(next, next.root!)), name).toBe(wanted);
        if (name.includes("om")) expect(words(now).length, name).toBe(words(text).length); // others only have web addresses
        expect(layout(now, { ...styleOf(doc), colon: ": ", minified: false, ...style }), name).toBe(now);
      }
    }
    const pretty = samples["package-lock.json"]!;
    expect(layout(JSON.stringify(JSON.parse(pretty)), { unit: "  ", eol: "\n", colon: ": ", minified: false }) + "\n").toBe(pretty);
  });
  it("differs in one piece", () => {
    expect(between("abcabc", "abcXabc").splices).toEqual([{ at: 3, remove: 0, insert: "X" }]);
    expect(applyEdit("aaa", between("aaa", "aa"))).toBe("aa");
  });
});

describe("what is wrong with a file", () => {
  it("is an error, or in .json a warning", () => {
    expect(open('{"a": 1,}', "/x.json")).toMatchObject({ broken: false, problems: [{ at: 8, warning: true }] });
    expect(open('{"a": 1,}', "/x.jsonc").problems).toEqual([]);
    expect(open('{"a": 1} // c', "/tsconfig.json").problems).toEqual([]);
    expect(open('{"a": "http://x"}', "/x.json").problems).toEqual([]);
    expect(open('{"a" 1}', "/x.json")).toMatchObject({ broken: true, problems: [{ at: 5, warning: false }] });
    expect(open("", "/x.json")).toMatchObject({ broken: false, root: undefined });
    expect(open("[".repeat(200_000), "/x.json").broken).toBe(true);
  });
});
