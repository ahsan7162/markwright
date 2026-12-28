import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Calc } from "../files/sheet/calc";
import * as edit from "../files/sheet/edit";
import { cellAt, sheetOf, type Book } from "../files/sheet/model";
import { parseRange } from "../files/sheet/refs";
import { XlsxFile } from "../files/sheet/xlsx";
import { OfficePackage } from "../files/office/package";

const OUT = process.env.SHEET_OUT;
const fixture = (name: string) => readFileSync(`test/office/${name}`).toString("base64");
const open = (name = "openpyxl.xlsx") => {
  const file = new XlsxFile(fixture(name));
  const calc = new Calc();
  return { file, calc, book: calc.all(file.book, (cell) => cell.v === null) };
};
const range = (name: string) => parseRange(name)!;
const cell = (book: Book, name: string, sheet = 0) => cellAt(book.sheets[sheet]!, range(name).r1, range(name).c1);
const type = (book: Book, file: XlsxFile, cells: Record<string, string>, sheet = 0) => {
  const on = book.sheets[sheet]!;
  return edit.put(book, on.id, Object.entries(cells).map(([name, text]) => [range(name).r1, range(name).c1, edit.typedCell(book, on, range(name).r1, range(name).c1, text, file.styles)]));
};
/** Saves it, looks at it again, and keeps it for the independent check (check.py). */
const saved = (file: XlsxFile, book: Book, name: string, original = file.book) => {
  const text = file.write(book, original);
  if (OUT) {
    mkdirSync(OUT, { recursive: true });
    writeFileSync(`${OUT}/${name}.xlsx`, Buffer.from(text, "base64"));
  }
  return { text, again: new XlsxFile(text), pack: new OfficePackage(text) };
};

describe("an Excel file", () => {
  it("is read", () => {
    const { file, book } = open();
    const [sales, notes] = book.sheets;
    expect([sales!.name, notes!.name, sales!.rowCount, sales!.colCount]).toEqual(["Sales", "Notes & more", 9, 6]);
    expect([cell(book, "A2")!.v, cell(book, "C2")!.v, cell(book, "E2")!.f, cell(book, "E2")!.v, cell(book, "E7")!.v]).toEqual(["North", 120, "C2*D2", 1140, 1140 + 780 + 540 + 1650]);
    expect([edit.shown(cell(book, "E2"), file.styles), edit.shown(cell(book, "F2"), file.styles)]).toEqual(["$1,140.00", "2026-02-03"]);
    expect(file.styles.look(cell(book, "A1")!.s)).toMatchObject({ bold: true, color: "#ffffff", fill: "#2f5597", align: "center" });
    expect(sales).toMatchObject({ frozen: { rows: 1, cols: 1 }, merges: [range("A9:C9")], filter: { range: range("A1:F5") } });
    expect([sales!.cols.get(0)!.width, sales!.comments.size, sales!.validations[0]!.formula1, sales!.conditions.map(({ type: one }) => one), sales!.drawings[0]!.kind]).toEqual([126, 1, '"Q1,Q2,Q3,Q4"', ["cellIs", "colorScale"], "chart"]);
    expect([cell(book, "A1", 1)!.v, cell(book, "A2", 1)!.v, cell(book, "A3", 1)!.v, cell(book, "B1", 1)!.v, notes!.color]).toEqual([8220, "007", true, "  spaces ", "#ff9900"]);
  });

  it("goes back as it was when nothing changed", () => {
    for (const name of ["openpyxl.xlsx", "xlsxwriter.xlsx"]) {
      const { file } = open(name);
      expect(file.write(file.book)).toBe(fixture(name));
    }
  });

  it("changes only the sheet that was edited", () => {
    const { file, calc, book } = open();
    const now = calc.update(book, type(book, file, { C2: "200", A3: " <b>&x ", G1: "=SUM(C2:C5)", G2: "50%", G3: "TRUE" }));
    const { again, pack } = saved(file, now, "typed");
    expect(["C2", "A3", "E2", "E7", "G1", "G2", "G3"].map((name) => cell(again.book, name)!.v)).toEqual([200, " <b>&x ", 1900, 4870, 525, 0.5, true]);
    expect(cell(again.book, "A2")!.raw).toBe(cell(file.book, "A2")!.raw);
    const before = new OfficePackage(fixture("openpyxl.xlsx"));
    const changed = before.paths().filter((path) => before.text(path) !== pack.text(path));
    expect(changed.sort()).toEqual(["xl/styles.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"]);
  });

  it("keeps looks, and adds new ones", () => {
    const { file, book } = open();
    const id = book.sheets[0]!.id;
    let now = edit.setLook(book, id, [range("A2:B3")], file.styles, { bold: true, fill: "#ffee00", color: "#112233", size: 14, align: "right", wrap: true, format: "0.00%" });
    now = edit.setBorders(now, id, [range("A2:B3")], file.styles, "outer", { style: "medium", color: "#ff0000" });
    now = edit.setLook(now, id, [range("H1:H1048576")], file.styles, { italic: true });
    const { again } = saved(file, now, "looks");
    expect(again.styles.look(cell(again.book, "A2")!.s)).toMatchObject({ bold: true, fill: "#ffee00", color: "#112233", size: 14, align: "right", wrap: true, format: "0.00%", borders: { top: { style: "medium", color: "#ff0000" }, right: null } });
    expect(again.styles.look(again.book.sheets[0]!.cols.get(7)!.style!).italic).toBe(true);
    expect(again.styles.look(cell(again.book, "A1")!.s)).toEqual(file.styles.look(cell(book, "A1")!.s));
  });

  it("puts everything right when rows and columns come and go", () => {
    const { file, calc, book } = open();
    const id = book.sheets[0]!.id;
    let now = calc.all(edit.shift(book, id, "row", 1, 2));
    expect([cell(now, "E4")!.f, cell(now, "E9")!.f, cell(now, "A1", 1)!.f, cell(now, "E9")!.v]).toEqual(["C4*D4", "SUM(E4:E7)", "'Sales'!E9*2", 4110]);
    now = calc.all(edit.shift(now, id, "col", 1, 1));
    expect(cell(now, "F4")!.f).toBe("D4*E4");
    const { again, pack } = saved(file, now, "inserted");
    const sheet = again.book.sheets[0]!;
    expect(sheet).toMatchObject({ frozen: { rows: 1, cols: 1 }, merges: [range("A11:D11")], filter: { range: range("A1:G7") } });
    expect([sheet.validations[0]!.ranges, sheet.conditions.map(({ ranges }) => ranges), [...sheet.comments.keys()], sheet.drawings[0]!.anchor.col]).toEqual([[range("C4:C7")], [[range("D4:D7")], [range("E4:E7")]], [3 * 16384], 8]);
    expect(pack.text("xl/charts/chart1.xml")).toMatch(/Sales'?!\$D\$4:\$D\$7/);
    now = calc.all(edit.shift(now, id, "row", 3, -2));
    expect([cell(now, "D7")!.f, cell(now, "D7")!.v]).toEqual(["SUM(D4:D5)", 245]);
    saved(file, now, "deleted");
  });

  it("knows shared formulas, and gives each cell its own once one changes", () => {
    const pack = new OfficePackage(fixture("openpyxl.xlsx"));
    pack.set("xl/worksheets/sheet2.xml", '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1"><f t="shared" ref="B1:B3" si="0">A1*2+$A$1</f><v>3</v></c></row><row r="2"><c r="A2"><v>2</v></c><c r="B2"><f t="shared" si="0"/><v>5</v></c></row><row r="3"><c r="A3"><v>3</v></c><c r="B3"><f t="shared" si="0"/><v>7</v></c></row><row r="5"><c r="D5"><f t="array" ref="D5:D7">A1:A3*2</f><v>2</v></c></row><row r="6"><c r="D6"><v>4</v></c></row><row r="7"><c r="D7"><v>6</v></c></row></sheetData></worksheet>');
    const file = new XlsxFile(pack.save());
    const calc = new Calc();
    expect([cell(file.book, "B3", 1)!.f, cell(file.book, "D7", 1)!.up]).toEqual(["A3*2+$A$1", [2, 0]]);
    const now = calc.update(file.book, type(file.book, file, { A3: "10", B1: "" }, 1));
    const { again } = saved(file, now, "shared");
    expect(["B2", "B3", "D6", "D7"].map((name) => [cell(again.book, name, 1)!.f, cell(again.book, name, 1)!.v])).toEqual([["A2*2+$A$1", 5], ["A3*2+$A$1", 21], [undefined, 4], [undefined, 20]]);
    expect(cell(again.book, "D5", 1)!.size).toEqual([3, 1]);
  });

  it("adds, copies, renames, moves and deletes sheets", () => {
    const { file, calc, book } = open();
    let now = edit.nameSheet(book, book.sheets[0]!.id, "My sales");
    expect(cell(now, "A1", 1)!.f).toBe("'My sales'!E7*2");
    const added = edit.addSheet(now, now.sheets[1]!.id);
    now = type(added.book, file, { A1: "new", B2: "='My sales'!C2" }, 2);
    now = edit.copySheet(now, now.sheets[0]!.id).book;
    now = calc.all({ ...now, sheets: [now.sheets[2]!, now.sheets[0]!, now.sheets[1]!, now.sheets[3]!] });
    const { again } = saved(file, now, "sheets");
    expect(again.book.sheets.map(({ name }) => name)).toEqual(["Notes & more", "My sales", "My sales (2)", "Sheet1"]);
    expect([cell(again.book, "B2", 3)!.v, cell(again.book, "E7", 2)!.v, again.book.sheets[2]!.merges.length]).toEqual([120, 4110, 1]);
    const gone = calc.all(edit.dropSheet(now, book.sheets[0]!.id));
    const after = saved(file, gone, "dropped");
    expect([after.again.book.sheets.length, String(cell(after.again.book, "A1", 0)!.v), after.pack.paths().filter((path) => /chart|comment/.test(path))]).toEqual([3, "#REF!", ["xl/comments1.xml"]]);
  });

  it("keeps notes, links, rules, choices, filters, tables and charts", () => {
    const { file, calc, book } = open();
    const { id } = book.sheets[0]!;
    let now = edit.change(book, id, {
      comments: new Map([...book.sheets[0]!.comments, [2 * 16384 + 1, { author: "Me", text: "Look <here>\nplease" }]]),
      links: new Map([[16384, { url: "https://example.com/?a=1&b=2" }], [2 * 16384, { url: "#'Notes & more'!A1" }]]),
      conditions: [...book.sheets[0]!.conditions, { ranges: [range("E2:E5")], type: "expression", priority: 3, formulas: ["E2>1000"], dxf: file.styles.addDiff({ bold: true, fill: "#ffcccc" }) }, { ranges: [range("C2:C5")], type: "dataBar", priority: 4, formulas: [], points: [{ type: "min", value: null }, { type: "max", value: null }], colors: ["#638ec6"] }],
      validations: [...book.sheets[0]!.validations, { ranges: [range("C2:C5")], type: "whole", operator: "between", formula1: "1", formula2: "1000", blank: true, style: "stop", error: "1 to 1000" }],
      drawings: [...book.sheets[0]!.drawings, { id: 99, kind: "chart", name: "By region", path: null, anchor: { row: 11, col: 1, dx: 5, dy: 5, width: 400, height: 240 }, chart: { kind: "line", stacked: false, title: "Units & price", range: range("A1:D5"), sheet: id, headerRow: true, headerCol: true, legend: true } }],
    });
    now = edit.setFilter(now, id, { range: range("A1:F5"), columns: new Map([[1, { kind: "values", show: new Set(["Q2"]) }]]) }, file.styles);
    const { again, pack } = saved(file, calc.all(now), "extras");
    const sheet = again.book.sheets[0]!;
    expect([...sheet.comments.values()].map(({ text }) => text)).toEqual(["Check this one", "Look <here>\nplease"]);
    expect([...sheet.links.values()].map(({ url }) => url)).toEqual(["https://example.com/?a=1&b=2", "#'Notes & more'!A1"]);
    expect([sheet.conditions.length, sheet.validations.length, sheet.drawings.length, [...sheet.rows].filter(([, { hidden }]) => hidden).map(([row]) => row)]).toEqual([4, 2, 2, [1, 2]]);
    expect(pack.text("xl/charts/chart2.xml")).toContain("Units &amp; price");
    const none = saved(file, edit.change(now, id, { comments: new Map(), links: new Map(), drawings: [], conditions: [], validations: [] }), "bare");
    expect([none.again.book.sheets[0]!.comments.size, none.again.book.sheets[0]!.drawings.length]).toEqual([0, 0]);
  });

  it("keeps tables right", () => {
    const { file, calc, book } = open("xlsxwriter.xlsx");
    const { id } = book.sheets[0]!;
    let now = calc.update(book, type(book, file, { A5: "d", B5: "0.1", D1: "=SUM(Table1[Share])", A1: "Who" }));
    expect([now.sheets[0]!.tables[0]!.range, now.sheets[0]!.tables[0]!.columns, cell(now, "D1")!.v]).toEqual([range("A1:B5"), ["Who", "Share"], 1.1]);
    now = calc.all(edit.shift(now, id, "col", 1, 1));
    const { again } = saved(file, now, "table");
    expect([again.book.sheets[0]!.tables[0]!.columns, cell(again.book, "B1")!.v, cell(again.book, "E1")!.v, cell(again.book, "D2")!.rich?.includes("<b/>")]).toEqual([["Who", "Column2", "Share"], "Column2", 1.1, true]);
  });

  it("opens and saves a large one quickly", () => {
    const pack = new OfficePackage(fixture("openpyxl.xlsx"));
    const rows = Array.from({ length: 100_000 }, (_, i) => `<row r="${i + 1}">${Array.from({ length: 10 }, (_, c) => `<c r="${String.fromCharCode(65 + c)}${i + 1}"><v>${i * c}</v></c>`).join("")}</row>`).join("");
    pack.set("xl/worksheets/sheet2.xml", `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`);
    const base64 = pack.save();
    let from = performance.now();
    const step = (name: string) => {
      times[name] = Math.round(performance.now() - from);
      from = performance.now();
    };
    const times: Record<string, number> = { size: Math.round(base64.length / 1e6) };
    const file = new XlsxFile(base64);
    step("open");
    const calc = new Calc();
    let now = calc.update(file.book, type(file.book, file, { K5: "=SUM(A1:A100000)" }, 1));
    step("first formula");
    now = calc.update(now, type(now, file, { A5: "7" }, 1));
    step("edit");
    file.write(now);
    step("save");
    now = calc.all(edit.shift(now, now.sheets[1]!.id, "row", 10, 1));
    step("insert a row");
    now = calc.all(edit.shift(now, now.sheets[1]!.id, "col", 1, 1));
    step("insert a column");
    console.log(times);
    expect(sheetOf(now, now.sheets[1]!.id).rowCount).toBe(100_001);
  });
});
