// The zip around Office files: what nobody changed stays as it was, byte for byte.
import { unzipSync } from "fflate";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OfficePackage, REL, toBase64, toBytes } from "../files/office/package";

const read = (name: string) => readFileSync(`test/office/${name}`).toString("base64");

describe.each(["openpyxl.xlsx", "xlsxwriter.xlsx", "python-docx.docx", "python-pptx.pptx"])("%s", (name) => {
  it("is the very same file when nothing changed", () => {
    const base64 = read(name);
    const file = new OfficePackage(base64);
    for (const path of file.paths()) if (/\.(xml|rels)$/.test(path)) file.xml(path);
    file.set("[Content_Types].xml", file.text("[Content_Types].xml"));
    expect(file.save()).toBe(base64);
  });

  it("changes only what is changed", () => {
    const file = new OfficePackage(read(name));
    const main = file.main();
    file.xml(main).documentElement.setAttribute("test", "é & <");
    file.touch(main);
    const image = file.addImage("x", new Uint8Array([1, 2, 3]), "image/png");
    expect(file.addImage("x", new Uint8Array([1, 2, 3]), "image/png")).toBe(image);
    const id = file.addRel(main, `${REL}/image`, image);
    const saved = file.save();
    const [before, after] = [unzipSync(toBytes(read(name))), unzipSync(toBytes(saved))]; // another program's reader
    const own = new Set([main, image, "[Content_Types].xml", ...Object.keys(after).filter((path) => path.endsWith(`${main.split("/").pop()}.rels`))]);
    for (const [path, bytes] of Object.entries(before)) if (!own.has(path)) expect(toBase64(after[path]!), path).toBe(toBase64(bytes));
    const again = new OfficePackage(saved);
    expect(again.xml(main).documentElement.getAttribute("test")).toBe("é & <");
    expect(again.rel(main, id)).toMatchObject({ target: image, external: false });
    expect(again.typeOf(image)).toBe("image/png");
  });
});

it("says why a file can't be opened", () => {
  const open = (bytes: number[]) => () => new OfficePackage(toBase64(new Uint8Array(bytes)));
  expect(open([])).toThrow(/empty/);
  expect(open([0xd0, 0xcf, 0x11, 0xe0, ...Array(600).fill(0)])).toThrow(/password/);
  expect(open(Array(600).fill(7))).toThrow(/not an Office file/);
});
