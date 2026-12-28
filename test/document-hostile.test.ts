// A Word file comes from anywhere: what its fonts, colours and lists are called must not become rules or tags.
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { OfficePackage } from "../files/office/package";
import { openEditor } from "../files/document/open";
import { sheetOf } from "../files/document/sheet";
import { WordFile } from "../files/document/word-file";

const NAME = "x&quot;;}&lt;/style&gt;&lt;img src=x onerror=alert(1)&gt;*{background:url(//evil.test/a)}";

it("keeps names from a hostile file out of the styles and the tags", () => {
  Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: vi.fn() });
  const pack = new OfficePackage(readFileSync("test/office/word-rich.docx").toString("base64"));
  for (const path of ["word/styles.xml", "word/document.xml", "word/numbering.xml", "word/theme/theme1.xml"]) {
    if (pack.has(path)) pack.set(path, pack.text(path).replace(/(w:(?:ascii|hAnsi|cs|color|fill|val|sz|left|before|after|line|w|styleId|highlight)|typeface|lastClr)="[^"]*"/g, (all, name, at) => (at % 3 ? all : `${name}="${NAME}"`)));
  }
  const file = new WordFile(pack.save());
  const place = document.createElement("div");
  const { editor } = openEditor(file, place, { ask() {}, problem() {}, props: {} } as never);
  expect(sheetOf(file, ".s")).not.toMatch(/<|url\(/);
  expect(place.querySelector("[onerror], [src='x'], script")).toBeNull();
  expect(Array.from(place.querySelectorAll<HTMLElement>("[style]")).map((element) => element.style.cssText).join()).not.toContain("url(");
  editor.destroy();
});
