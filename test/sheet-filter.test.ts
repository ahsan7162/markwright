// Rows that a filter hides can't be seen to change, so no edit reaches them, and no total counts them.
import { expect, it } from "vitest";
import { Calc } from "../files/sheet/calc";
import { readCsv } from "../files/sheet/csv";
import * as edits from "../files/sheet/edit";
import { cellAt, type Book } from "../files/sheet/model";
import { parseRange, type Range } from "../files/sheet/refs";

const range = (name: string): Range => parseRange(name)!;
const open = (text = "name,n\na,1\nb,2\nc,3\nb,4\ne,5\n") => {
  const { book } = readCsv(text, "csv");
  const { id } = book.sheets[0]!;
  const filter = (hide: string) => {
    const show = new Set(["a", "b", "c", "e", ""].filter((one) => one !== hide));
    return edits.setFilter(book, id, { range: range("A1:B6"), columns: new Map([[0, { kind: "values" as const, show }]]) }, null);
  };
  return { book, id, filtered: filter("b") };
};
const rows = (book: Book) => Array.from({ length: book.sheets[0]!.rowCount }, (_, row) => [0, 1].map((col) => cellAt(book.sheets[0]!, row, col)?.v ?? "").join(","));
const text = (book: Book, id: number, to: string, value: string) => edits.pasteText(book, id, range(to), edits.readTabs(value), null);

it("clears, fills and deletes only the rows in sight", () => {
  const { id, filtered } = open();
  expect(rows(edits.clear(filtered, id, [range("B2:B6")], "text"))).toEqual(["name,n", "a,", "b,2", "c,", "b,4", "e,"]);
  expect(rows(edits.fill(filtered, id, range("B2:B2"), range("B2:B6"), null))).toEqual(["name,n", "a,1", "b,2", "c,1", "b,4", "e,1"]);
  // 1, 3 are in sight, so the next is 5.
  expect(rows(edits.fill(filtered, id, range("B2:B4"), range("B2:B7"), null)).slice(3)).toEqual(["c,3", "b,4", "e,5", ",7"]);
  const dropped = edits.dropRows(filtered, id, 1, 4);
  expect(rows(dropped.book)).toEqual(["name,n", "b,2", "b,4", "e,5"]);
  expect(dropped.kept).toBe(2);
});

it("pastes into the rows in sight", () => {
  const { book, id, filtered } = open();
  expect(rows(text(filtered, id, "B2", "7\n8\n9").book)).toEqual(["name,n", "a,7", "b,2", "c,8", "b,4", "e,9"]);
  expect(rows(text(filtered, id, "B2:B6", "0").book)).toEqual(["name,n", "a,0", "b,2", "c,0", "b,4", "e,0"]);
  const clip = { book, sheet: id, range: range("B2:B3"), cut: false, text: "" };
  const pasted = edits.paste(filtered, id, range("B4"), clip, "all", null);
  expect(rows(pasted.book)).toEqual(["name,n", "a,1", "b,2", "c,1", "b,4", "e,2"]);
  expect(pasted.range).toEqual(range("B4:B6"));
  // Cut cells keep their shape, so that needs all rows.
  expect(() => edits.paste(filtered, id, range("D1"), { ...clip, book: filtered, range: range("B2:B4"), cut: true }, "all", null)).toThrow("filter hides");
});

it("counts what is in sight in SUBTOTAL, also after the filter changes, and leaves rows hidden by hand to 100 and more", () => {
  const { book, id } = open("name,n\na,1\nb,2\nc,3\nb,4\ne,5\n,=\"\",\"\"\n");
  const calc = new Calc();
  const put = edits.put(book, id, [[0, 4, { v: null, f: "SUBTOTAL(9,B2:B6)", s: 0 }], [1, 4, { v: null, f: "SUBTOTAL(109,B2:B6)", s: 0 }], [2, 4, { v: null, f: "E1*2", s: 0 }]]);
  let now = calc.update(book, put);
  const values = () => [0, 1, 2].map((row) => cellAt(now.sheets[0]!, row, 4)!.v);
  expect(values()).toEqual([15, 15, 30]);
  const to = (next: Book) => (now = calc.update(now, next));
  to(edits.setFilter(now, id, { range: range("A1:B6"), columns: new Map([[0, { kind: "values", show: new Set(["a", "c"]) }]]) }, null));
  expect(values()).toEqual([4, 4, 8]);
  to(edits.setFilter(now, id, null, null));
  to(edits.setLines(now, id, "row", 1, 1, { hidden: true }));
  expect(values()).toEqual([15, 14, 30]);
});

it("deletes many separate rows at once with the same result as one by one", () => {
  const { book } = readCsv(`k,n\n${Array.from({ length: 300 }, (_, i) => `${i % 3 ? "x" : "y"},${i}`).join("\n")}\n`, "csv");
  const { id } = book.sheets[0]!;
  const filtered = edits.setFilter(edits.setLines(edits.change(book, id, { frozen: { rows: 1, cols: 0 } }), id, "row", 200, 202, { height: 40 }), id, { range: range("A1:B301"), columns: new Map([[0, { kind: "values", show: new Set(["y"]) }]]) }, null);
  const slow = Array.from({ length: 100 }, (_, i) => 1 + i * 3).reduceRight((now, row) => edits.shift(now, id, "row", row, -1), filtered);
  const quick = edits.dropRows(filtered, id, 1, 300).book;
  expect(rows(quick)).toEqual(rows(slow));
  const [a, b] = [quick.sheets[0]!, slow.sheets[0]!];
  expect([[...a.rows], a.filter?.range, a.frozen, a.rowCount, quick.log]).toEqual([[...b.rows], b.filter?.range, b.frozen, b.rowCount, slow.log]);
});
