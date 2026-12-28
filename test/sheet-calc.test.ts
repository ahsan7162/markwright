import * as library from "@formulajs/formulajs";
import { describe, expect, it } from "vitest";
import { Calc } from "../files/sheet/calc";
import { readCsv, writeCsv, csvCell } from "../files/sheet/csv";
import { sort } from "../files/sheet/edit";
import { fromFile, parseFormula, toFile } from "../files/sheet/formula";
import { cellAt, Draft, type Book, type Cell } from "../files/sheet/model";
import { parseRange } from "../files/sheet/refs";

const table = `n,name,x
1,Ann,10
2,Bob,20
3,Cat,30
4,Ann,40
`;
const open = (text = table) => readCsv(text, "csv").book;
const put = (book: Book, cells: Record<string, string>): Book => {
  const draft = new Draft(book);
  for (const [name, text] of Object.entries(cells)) {
    const at = parseRange(name)!;
    const cell = csvCell(text);
    draft.set(book.sheets[0]!.id, at.r1, at.c1, text.startsWith("=") ? { v: null, f: text.slice(1), s: 0 } : cell);
  }
  return draft.book;
};
const at = (book: Book, name: string): Cell | undefined => cellAt(book.sheets[0]!, parseRange(name)!.r1, parseRange(name)!.c1);
const work = (formula: string, book = open()) => {
  const calc = new Calc();
  calc.setLibrary(library as never);
  const now = calc.update(book, put(book, { F1: `=${formula}` }));
  const cell = at(now, "F1")!;
  if (!cell.size) return typeof cell.v === "object" && cell.v ? cell.v.code : cell.v;
  return Array.from({ length: cell.size[0] }, (_, r) => Array.from({ length: cell.size![1] }, (_, c) => String(cellAt(now.sheets[0]!, r, 5 + c)?.v)).join(",")).join(";");
};

describe("formulas", () => {
  it.each<[string, unknown]>([
    ["1+2*3^2", 19], ["-2^2", 4], ["(1+2)*3", 9], ["10%*50", 5], ["2^3^2", 64], ['"a"&1&TRUE', "a1TRUE"], ["1/0", "#DIV/0!"], ['1="1"', false], ['"A"="a"', true], ["0.1+0.2=0.3", true], ["1-0.9-0.1", 0],
    ["SUM(A2:A5)", 10], ["SUM(C:C)", 100], ["SUM(A2:A5,5,C2)", 25], ["AVERAGE(C2:C5)", 25], ["COUNT(A1:C5)", 8], ["COUNTA(A1:C6)", 15], ["COUNTBLANK(A1:C6)", 3], ["MAX(C2:C5)-MIN(C2:C5)", 30], ["MEDIAN(A2:A5)", 2.5], ["ROUND(STDEV(A2:A5),4)", 1.291], ["LARGE(C2:C5,2)", 30], ["RANK(20,C2:C5)", 3],
    ['SUMIF(B2:B5,"Ann",C2:C5)', 50], ['SUMIF(C2:C5,">15")', 90], ['COUNTIF(B2:B5,"*a*")', 3], ['COUNTIFS(B2:B5,"Ann",C2:C5,">10")', 1], ['SUMIFS(C2:C5,B2:B5,"Ann",A2:A5,">=1")', 50], ['AVERAGEIF(B2:B5,"Zoe",C2:C5)', "#DIV/0!"], ["SUMPRODUCT(A2:A5,C2:C5)", 300], ["SUMPRODUCT((B2:B5=\"Ann\")*C2:C5)", 50], ["SUBTOTAL(9,C2:C5)", 100],
    ['VLOOKUP(3,A2:C5,2,FALSE)', "Cat"], ["VLOOKUP(2.5,A2:C5,3)", 20], ["VLOOKUP(9,A2:C5,2,0)", "#N/A"], ["VLOOKUP(1,A2:C5,9,0)", "#REF!"], ['HLOOKUP("x",A1:C5,3,0)', 20], ['MATCH("Cat",B1:B5,0)', 4], ['INDEX(C2:C5,MATCH("Bob",B2:B5,0))', 20], ["SUM(INDEX(A2:C5,0,3))", 100], ['XLOOKUP("Bob",B2:B5,C2:C5)', 20], ['XLOOKUP("Zed",B2:B5,C2:C5,"none")', "none"], ['XLOOKUP(25,C2:C5,B2:B5,,-1)', "Bob"], ["SUM(OFFSET(A2,0,2,2,1))", 30], ['INDIRECT("C"&3)', 20], ["SUM(A2:INDEX(A2:A5,2))", 3],
    ['IF(A2>5,"big","small")', "small"], ["IF(TRUE,1,1/0)", 1], ["IFERROR(1/0,7)", 7], ["IFERROR(A2,7)", 1], ["IFS(A2=2,1,A2=1,5)", 5], ['SWITCH(A3,1,"a",2,"b","c")', "b"], ["AND(A2:A5>0)", true], ["OR(FALSE,A2=9)", false], ["CHOOSE(2,1,\"two\")", "two"], ["ISERROR(NA())", true], ["ISBLANK(D9)", true],
    ['LEFT("hello",2)&RIGHT("hello",1)&MID("hello",2,3)', "heoell"], ['LEN(TRIM("  a  b "))', 3], ['PROPER("ann o\'neil")', "Ann O'Neil"], ['SUBSTITUTE("a-b-c","-","+",2)', "a-b+c"], ['SEARCH("L*","hello")', 3], ['FIND("z","a")', "#VALUE!"], ['TEXTJOIN("/",TRUE,B2:B5)', "Ann/Bob/Cat/Ann"], ['TEXT(1234.5,"#,##0.00")', "1,234.50"], ['TEXT(DATE(2026,3,5),"d mmm yyyy")', "5 Mar 2026"], ['VALUE("12%")', 0.12], ['TEXTBEFORE("a@b","@")', "a"], ["FIXED(1234567.891,1)", "1,234,567.9"], ['REPT("ab",3)', "ababab"],
    ["DATE(2024,2,30)", 45352], ["YEAR(DATE(2026,3,5))", 2026], ["DAY(EOMONTH(DATE(2024,1,31),1))", 29], ["MONTH(EDATE(DATE(2024,1,31),1))", 2], ["WEEKDAY(DATE(2026,12,29))", 3], ['DATEDIF(DATE(2020,5,10),DATE(2026,3,5),"Y")', 5], ["NETWORKDAYS(DATE(2026,12,1),DATE(2026,12,31))", 23], ["HOUR(TIME(13,45,0))+MINUTE(TIME(13,45,0))", 58], ['"2026-03-05"+1', 46087],
    ["ROUND(2.675,2)", 2.68], ["ROUND(-1.5,0)", -2], ["ROUNDUP(1.1,0)", 2], ["MOD(-3,5)", 2], ["CEILING(7,5)", 10], ["INT(-1.5)", -2], ["ROUND(1234,-2)", 1200],
    ["TRANSPOSE(A2:A4)", "1,2,3"], ["A2:A4*2", "2;4;6"], ['FILTER(B2:C5,C2:C5>25)', "Cat,30;Ann,40"], ["UNIQUE(B2:B5)", "Ann;Bob;Cat"], ["SORT(C2:C5,1,-1)", "40;30;20;10"], ["SEQUENCE(2,3)", "1,2,3;4,5,6"], ["{1,2;3,4}", "1,2;3,4"], ["SUM(SORT(UNIQUE(A2:A5)))", 10], ["TAKE(A2:C5,1,2)", "1,Ann"], ['TEXTSPLIT("a,b;c,d",",",";")', "a,b;c,d"],
    ["LET(a,5,b,a*2,a+b)", 15], ["LAMBDA(x,x+1)(2)", 3], ["MAP(A2:A4,LAMBDA(v,v*v))", "1;4;9"], ["REDUCE(0,A2:A5,LAMBDA(t,v,t+v))", 10], ["BYROW(A2:A3,LAMBDA(r,SUM(r)))", "1;2"],
    ["ROUND(PMT(0.05/12,60,-10000),2)", 188.71], ["ROUND(NORM.S.INV(0.975),2)", 1.96], ["GCD(12,18)", 6], ["NOPE(1)", "#NAME?"], ["nope", "#NAME?"], ["Other!A1", "#REF!"], ["F1+1", "#REF!"],
  ])("%s", (formula, value) => expect(work(formula)).toEqual(value));

  it("say what is wrong", () => {
    for (const [text, words] of [["SUM(1", "missing"], ["1+", "missing"], ["1 2", "expected"], [")", "expected"], ["{1,A1}", "Only values"]] as const) expect(() => parseFormula(text)).toThrow(words);
  });

  it("go to the file and back", () => {
    const formula = "LET(a,1,a+SUM(FILTER(A1:A3,A1:A3>a)))&concat(b,\"xlookup(\")";
    expect(toFile(formula)).toBe('_xlfn.LET(_xlpm.a,1,_xlpm.a+SUM(_xlfn._xlws.FILTER(A1:A3,A1:A3>_xlpm.a)))&_xlfn.CONCAT(b,"xlookup(")');
    expect(fromFile(toFile("SORT(UNIQUE(A1:A3))"))).toBe("SORT(UNIQUE(A1:A3))");
  });
});

describe("working out after an edit", () => {
  it("does what depends on it, in any order, and nothing else", () => {
    const calc = new Calc();
    const start = open();
    let book = calc.update(start, put(start, { E1: "=E2+1", E2: "=E3*2", E3: "=SUM(A2:A5)", D1: "=C2" }));
    expect([at(book, "E1")!.v, at(book, "E2")!.v]).toEqual([21, 20]);
    const other = at(book, "D1");
    book = calc.update(book, put(book, { A2: "11" }));
    expect(at(book, "E1")!.v).toBe(41);
    expect(at(book, "D1")).toBe(other);
    const before = book;
    book = calc.update(book, put(book, { E3: "5" }));
    expect(at(book, "E1")!.v).toBe(11);
    calc.follow(book, before);
    expect(at(calc.update(before, put(before, { A2: "1" })), "E1")!.v).toBe(21);
  });

  it("fills cells, moves out of the way, and says when it can't", () => {
    const calc = new Calc();
    const start = open();
    let book = calc.update(start, put(start, { E1: "=FILTER(A2:A5,A2:A5>1)", G1: "=SUM(E1:E4)", G2: "=E3", G3: "=SUM(E1#)" }));
    expect([at(book, "E3")!.v, at(book, "G1")!.v, at(book, "G2")!.v, at(book, "G3")!.v]).toEqual([4, 9, 4, 9]);
    book = calc.update(book, put(book, { A3: "0" }));
    expect([at(book, "E1")!.v, at(book, "E3"), at(book, "G1")!.v, at(book, "G2")!.v]).toEqual([3, undefined, 7, 0]);
    book = calc.update(book, put(book, { A3: "2", E2: "mine" }));
    expect([String(at(book, "E1")!.v), at(book, "E2")!.v]).toEqual(["#SPILL!", "mine"]);
  });

  it("stops at a circle", () => {
    const calc = new Calc();
    const start = open();
    const book = calc.update(start, put(start, { E1: "=E2", E2: "=E1+1", E3: "=1" }));
    expect([String(at(book, "E1")!.v), String(at(book, "E2")!.v), at(book, "E3")!.v, calc.circular > 0]).toEqual(["#REF!", "#REF!", 1, true]);
  });

  it("asks for the rare functions once a sheet has one", () => {
    const calc = new Calc();
    const start = open();
    const book = calc.update(start, put(start, { E1: "=GCD(4,6)" }));
    expect([calc.wantsLibrary, at(book, "E1")!.stale]).toEqual([true, true]);
    calc.setLibrary(library as never);
    expect(at(calc.all(book), "E1")).toMatchObject({ v: 2, stale: undefined });
  });

  it("is quick with many formulas", () => {
    const rows = 20_000;
    const start = open(Array.from({ length: rows }, (_, i) => `${i},=A${i + 1}*2,=C${i || 1}+B${i + 1},=SUM(A$1:A${(i % 500) + 1})`).join("\n").replace("=C1+B1", "0"));
    const calc = new Calc();
    let from = performance.now();
    let book = calc.all(start);
    const all = performance.now() - from;
    from = performance.now();
    book = calc.update(book, put(book, { A1: "5" }));
    const one = performance.now() - from;
    from = performance.now();
    calc.update(book, put(book, { [`A${rows}`]: "5" }));
    const last = performance.now() - from;
    console.log({ all, one, last });
    expect(at(book, `C${rows}`)!.v).toBe(rows * (rows - 1) - 0);
    expect(all + one).toBeLessThan(8000);
    expect(last).toBeLessThan(200);
  });
});

describe("CSV", () => {
  it.each([
    ["simple", "a,b\n1,2\n", "a,b\n1,2\n"], ["no end", "a,b\r\n1,2", "a,b\r\n1,2"], ["quotes", '"a ""x""", b ,"c\nd"\n007,1.50,\n\n,,\n', '"a ""x""", b ,"c\nd"\n007,1.50,\n\n,,\n'], ["bom", "\ufeffa;b\n1;2\n", "\ufeffa;b\n1;2\n"], ["odd", 'a"b,"c"d\n"open', 'a"b,"c"d\n"open'],
  ])("goes back as it was: %s", (_, text, same) => {
    const { book, shape } = readCsv(text, "csv");
    expect(writeCsv(book.sheets[0]!, shape)).toBe(same);
  });

  it("changes only the field that was edited", () => {
    const text = '"id", name ,note\r\n007,"Ann, B.",1.50\r\n008,Bob,\r\n';
    const { book, shape } = readCsv(text, "csv");
    expect([at(book, "B2")!.v, at(book, "A2")!.v, at(book, "C2")!.v, at(book, "C2")!.t]).toEqual(["Ann, B.", "007", 1.5, "1.50"]);
    expect(writeCsv(put(book, { C3: 'say "hi"' }).sheets[0]!, shape)).toBe('"id", name ,note\r\n007,"Ann, B.",1.50\r\n008,Bob,"say ""hi"""\r\n');
    expect(writeCsv(put(book, { A5: "x" }).sheets[0]!, shape)).toBe(`${text}\r\nx,,\r\n`);
    expect(writeCsv(put(book, { B3: "" }).sheets[0]!, shape)).toBe(text.replace("Bob", ""));
  });

  it("opens a large file at once", () => {
    const text = Array.from({ length: 300_000 }, (_, i) => `${i},name ${i},${i * 1.5},"quoted, ${i}"`).join("\n");
    const from = performance.now();
    const { book, shape } = readCsv(text, "csv");
    const read = performance.now() - from;
    const then = performance.now();
    writeCsv(put(book, { B200000: "x" }).sheets[0]!, shape);
    console.log({ size: text.length, read, write: performance.now() - then });
    expect(read).toBeLessThan(2000);
  });
});

describe("numbers as people write them in a CSV file", () => {
  it.each<[string, unknown]>([
    ["$1,200.50", 1200.5], ["-$5", -5], ["$-5.25", -5.25], ["(80.00)", -80], ["12%", 0.12], ["12.5 %", 0.125], ["1,500", 1500], ["1,234,567.8", 1234567.8], ["€20", 20], ["20 €", 20], ["AED 1,000", 1000], ["1,000 AED", 1000], ["+5%", 0.05],
    // Not sure enough, or not a number at all.
    ["1,50", "1,50"], ["12,34,567", "12,34,567"], ["(5)", "(5)"], ["007", "007"], ["$007", "$007"], ["03/04/2026", "03/04/2026"], ["2026-03-04", "2026-03-04"], ["+44 20 7946", "+44 20 7946"], ["1.200,50", "1.200,50"], ["ABC 5", "ABC 5"], ["5%5", "5%5"], ["$", "$"], ["1,500.", "1,500."],
  ])("%s", (text, value) => {
    expect(csvCell(text)!.v).toBe(value);
    expect(csvCell(text)!.t).toBe(text);
  });

  it("are calculated and sorted, and stay as they are in the file", () => {
    const text = 'name,price\nb,"$1,200.00"\na,$90.50\nc,12%\n';
    const { book, shape } = readCsv(text, "csv");
    expect(work("SUM(B2:B4)", book)).toBeCloseTo(1290.62);
    const sorted = sort(book, book.sheets[0]!.id, { r1: 1, c1: 0, r2: 3, c2: 1 }, [{ col: 1, down: false }]);
    expect(writeCsv(sorted.sheets[0]!, shape)).toBe('name,price\nc,12%\na,$90.50\nb,"$1,200.00"\n');
    expect(cellAt(readCsv("a;b\n1,500;2\n", "csv").book.sheets[0]!, 1, 0)!.v).toBe("1,500"); // there it may be one and a half
  });

  it("finds the separator below a title, and takes another when the user says so", () => {
    expect(readCsv("Sales report\nmade today\na;b;c\n1;2;3\n1,5;2,5;3\n4;5;6\n7;8;9\n7;8;9\n7;8;9\n", "csv").shape.delimiter).toBe(";");
    const { book, shape } = readCsv("a|b,c\n1|2,3\n", "csv", "|");
    expect(cellAt(book.sheets[0]!, 0, 1)!.v).toBe("b,c");
    expect(writeCsv(book.sheets[0]!, shape)).toBe("a|b,c\n1|2,3\n");
  });
});
