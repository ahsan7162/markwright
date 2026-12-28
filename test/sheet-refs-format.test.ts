import { describe, expect, it } from "vitest";
import { editText, formatNumber, formatText, generalIn, moreDecimals, readTyped, serialOf } from "../files/sheet/format";
import { cellName, colIndex, colName, followMove, moveFormula, parseRange, renameSheet, shiftFormula, tokenize } from "../files/sheet/refs";

describe("references", () => {
  it("names cells and columns", () => {
    expect([0, 25, 26, 701, 702, 16383].map(colName)).toEqual(["A", "Z", "AA", "ZZ", "AAA", "XFD"]);
    for (let i = 0; i < 20000; i += 97) expect(colIndex(colName(i))).toBe(i);
    expect(cellName(6, 1)).toBe("B7");
    expect(parseRange("$C$3:A1")).toEqual({ r1: 0, c1: 0, r2: 2, c2: 2 });
    expect([parseRange("A:B")?.r2, parseRange("2:3")?.c2, parseRange("A"), parseRange("XFE1"), parseRange("A0")]).toEqual([1048575, 16383, null, null, null]);
  });

  it("reads a formula in pieces, losing nothing", () => {
    const formula = `SUM(Sales!A1:$B$2,'My "Sheet"''s'!C3)*1.5e3 & "a ""b"" A1" + rate - LOG10(A1) + Table1[Units] + {1,2;3} <> #N/A + A:A+1:1`;
    const tokens = tokenize(formula);
    expect(tokens.map(({ text }) => text).join("")).toBe(formula);
    expect(tokens.filter(({ kind }) => kind === "ref").map(({ text }) => text)).toEqual(["Sales!A1:$B$2", `'My "Sheet"''s'!C3`, "A1", "A:A", "1:1"]);
    expect(tokens.find(({ text }) => text.startsWith("'My"))!.sheet).toBe(`My "Sheet"'s`);
    expect(tokens.filter(({ kind }) => kind === "function").map(({ text }) => text)).toEqual(["SUM", "LOG10"]);
    expect(tokens.filter(({ kind }) => kind === "bad")).toEqual([]);
  });

  it("moves with a copied formula", () => {
    expect(moveFormula('A1+$A1+A$1+$A$1&"A1"', 2, 1)).toBe('B3+$A3+B$1+$A$1&"A1"');
    expect(moveFormula("A1+B:B+3:$4", -1, 0)).toBe("#REF!+B:B+2:$4");
  });

  it.each([
    ["A5+A1", 2, 1, "A6+A1"],
    ["SUM(A1:A5)", 2, 2, "SUM(A1:A7)"],
    ["SUM(A1:A5)", 5, 1, "SUM(A1:A5)"],
    ["SUM(A1:A5)", 1, -2, "SUM(A1:A3)"],
    ["SUM(A3:A5)", 2, -3, "SUM(#REF!)"],
    ["$A$3+Other!A9+S!A9", 2, -1, "#REF!+Other!A9+S!A8"],
    ["SUM(A:A)", 2, 1, "SUM(A:A)"],
    ["SUM(A4:A9)", 1, -4, "SUM(A2:A5)"],
  ])("shift %s", (formula, at, by, now) => expect(shiftFormula(formula, "S", { sheet: "S", axis: "row", at, by })).toBe(now));

  it("follow a sheet's name and moved cells", () => {
    expect(renameSheet("Sales!A1+'Sales'!B2+Sales2!A1", "Sales", "My sales")).toBe("'My sales'!A1+'My sales'!B2+Sales2!A1");
    expect(renameSheet("Sales!A1", "sales", null)).toBe("#REF!");
    expect(followMove("A1+A2+$B$1", "S", "S", { r1: 0, c1: 0, r2: 0, c2: 1 }, 4, 1)).toBe("B5+A2+$C$5");
    expect(followMove("A1:B1", "S", "S", { r1: 0, c1: 0, r2: 0, c2: 1 }, 1, 0)).toBe("A2:B2");
  });
});

describe("formats", () => {
  const day = serialOf(2026, 3, 5, 14, 7, 9);
  it.each<[number, string, string]>([
    [1234.5, "General", "1234.5"], [0.1 + 0.2, "General", "0.3"], [1e21, "General", "1E+21"], [123456789012, "General", "1.23457E+11"], [-5, "General", "-5"],
    [1234567.891, "#,##0.00", "1,234,567.89"], [1234.5, '"$"#,##0.00', "$1,234.50"], [-3, '"$"#,##0_);("$"#,##0)', "($3)"], [-3, "#,##0", "-3"], [0, "#,##0;-#,##0;-", "-"],
    [0.256, "0%", "26%"], [0.256, "0.0%", "25.6%"], [5, "000", "005"], [0.5, "#.##", ".5"], [12000, "0,", "12"], [1500000, '0.0,,"M"', "1.5M"],
    [1.005, "0.00", "1.01"], [-0.001, "0.00", "0.00"], [12345, "0.00E+00", "1.23E+04"], [0.00012, "0.0E-0", "1.2E-4"], [1.25, "# ?/?", "1 1/4"], [0.333333, "# ??/??", "1/3"],
    [day, "yyyy-mm-dd", "2026-03-05"], [day, "d mmm yyyy", "5 Mar 2026"], [day, "dddd, mmmm d", "Thursday, March 5"], [day, "h:mm AM/PM", "2:07 PM"], [day, "hh:mm:ss", "14:07:09"], [day, "m/d/yy h:mm", "3/5/26 14:07"],
    [1.5, "[h]:mm", "36:00"], [1, "yyyy-mm-dd", "1900-01-01"], [61, "yyyy-mm-dd", "1900-03-01"], [8005551234, "(000) 000-0000", "(800) 555-1234"], [5, '[>3]"big";"small"', "big"], [44, '[$€-407] #,##0', "€ 44"], [3, "0 \\x", "3 x"],
  ])("%d as %s", (value, format, text) => expect(formatNumber(value, format).text).toBe(text));

  it("give colours, and shape text", () => {
    expect(formatNumber(-3, "0;[Red]-0")).toEqual({ text: "-3", color: "#ff0000" });
    expect([formatText("a", '0;0;0;"<"@">"'), formatText("a", "0.00")]).toEqual(["<a>", "a"]);
    expect([moreDecimals("General", 1, 5), moreDecimals("0.0%", 1, 1), moreDecimals("#,##0", 1, 1), moreDecimals("0.0", -1, 1), moreDecimals('"$"#,##0.00_);("$"#,##0.00)', -1, 1)]).toEqual(["0.0", "0.00%", "#,##0.0", "0", '"$"#,##0.0_);("$"#,##0.0)']);
  });

  it.each<[string, unknown, string | null]>([
    ["12", 12, null], ["-1,234.5", -1234.5, "#,##0.00"], ["50%", 0.5, "0%"], ["$3", 3, '"$"#,##0'], ["(5)", -5, null], ["007", "007", null], ["hello", "hello", null], ["TRUE", true, null],
    ["2026-03-05", serialOf(2026, 3, 5), "yyyy-mm-dd"], ["5 Mar 2026", serialOf(2026, 3, 5), "d mmm yyyy"], ["2026-13-05", "2026-13-05", null], ["9:30", 9.5 / 24, "h:mm"], ["1234567890123456789", "1234567890123456789", "@"], ["'12", "12", "@"], [".", ".", null], ["1-2-3", "1-2-3", null], ["", "", null],
  ])("typed %j", (text, value, format) => expect(readTyped(text, "General")).toEqual({ value, format }));

  it("go back to what was typed", () => {
    for (const [text, format] of [["50%", "0%"], ["2026-03-05", "d mmm yyyy"], ["2026-03-05 9:30", "yyyy-mm-dd h:mm"], ["9:30", "h:mm"], ["12.5", "0"]] as const) expect(editText(readTyped(text, format).value, format)).toBe(text);
  });
});

it("writes a plain number shorter in a narrow cell, never as another number", () => {
  const within = (size: number) => (text: string) => text.length <= size;
  expect(generalIn(0.123456789, within(6))).toBe("0.1235");
  expect(generalIn(1234.5678, within(6))).toBe("1234.6");
  expect(generalIn(99.96, within(4))).toBe("100");
  expect(generalIn(0.000012345, within(6))).toBe("1E-05");
  expect(generalIn(1234567890, within(7))).toBe("1.2E+09");
  expect(generalIn(1234567890, within(4))).toBeNull();
});
