import { describe, expect, it } from "vitest";
import { joinFile, splitFile } from "../fidelity/text";
import { typeAfter } from "./edit";

const join = (original: string, change: (lines: string[]) => void) => {
  const parts = splitFile(original);
  const lines = parts.body.split("\n");
  change(lines);
  return joinFile(parts, lines.join("\n"), original);
};

describe("line endings", () => {
  it("each line keeps its own when the file mixes them", () => {
    expect(typeAfter("a\r\n\r\nX\r\n\r\nb\n\nc\r\n", "X", "Y")).toBe("a\r\n\r\nXY\r\n\r\nb\n\nc\r\n");
    expect(typeAfter("---\r\nt: 1\n---\r\nX\n\nb\r\n", "X", "Y")).toBe("---\r\nt: 1\n---\r\nXY\n\nb\r\n");
  });
  it("a new line has that of the line above it", () => {
    expect(join("a\r\nb\nc\r\n", (lines) => lines.splice(1, 0, "x"))).toBe("a\r\nx\r\nb\nc\r\n");
    expect(join("a\r\nb\nc\r\n", (lines) => lines.splice(2, 0, "x", "y"))).toBe("a\r\nb\nx\ny\nc\r\n");
  });
  it("only one kind stays only one kind", () => {
    expect(join("a\r\nb\r\n", (lines) => lines.splice(1, 1, "x", "y"))).toBe("a\r\nx\r\ny\r\n");
    expect(join("a\rb\r", (lines) => lines.splice(1, 1, "x"))).toBe("a\rx\r");
    expect(join("a", (lines) => lines.push("b", ""))).toBe("a\nb\n");
  });

  it("no line outside a change gets another one", () => {
    let seed = 9;
    const random = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
    for (let round = 0; round < 2000; round += 1) {
      const old = Array.from({ length: 1 + random(12) }, () => ["", "", "a", "b", "- c"][random(5)]!);
      const ends = old.map(() => ["\r\n", "\n"][random(2)]!);
      const original = old.map((line, i) => line + ends[i]).join("");
      const from = random(old.length);
      const [removed, added] = [random(old.length - from + 1), random(3)];
      const out = join(original, (lines) => lines.splice(from, removed, ...Array.from({ length: added }, (_, i) => `new ${i}`)));
      const below = old.slice(from + removed).map((line, i) => line + ends[from + removed + i]).join("");
      const above = old.slice(0, from).map((line, i) => line + ends[i]).join("");
      if (added > 0) expect([out.startsWith(above), out.endsWith(below)]).toEqual([true, true]);
      else expect(out.endsWith(below) || out.startsWith(above)).toBe(true); // which of two equal lines went can't be told
    }
  });
});
