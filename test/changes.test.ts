import { describe, expect, it } from "vitest";
import { describeChange, patchOf } from "../opener/changes";

/** `text` after `patch`, checking every line of it on the way. */
function apply(text: string, patch: string): string {
  const from = text.split("\n");
  const out: string[] = [];
  let at = 0;
  for (const hunk of patch.split(/^(?=@@ )/m).slice(1)) {
    const [, start, size, newStart, newSize] = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@\n/.exec(hunk)!.map(Number) as [number, number, number, number, number];
    out.push(...from.slice(at, start - 1));
    at = start - 1;
    expect(out.length).toBe(newStart - 1);
    const lines = hunk.split("\n").slice(1, -1);
    for (const line of lines) {
      if (line[0] !== "+") expect(from[at++]).toBe(line.slice(1));
      if (line[0] !== "-") out.push(line.slice(1));
    }
    expect([at - start + 1, out.length - newStart + 1]).toEqual([size, newSize]);
  }
  return [...out, ...from.slice(at)].join("\n");
}

describe("a patch", () => {
  it("has a part for each change, with 3 lines around it", () => {
    const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
    const after = lines.map((line) => (line === "line 5" || line === "line 30" ? `${line}!` : line));
    expect(patchOf(`${lines.join("\n")}\n`, `${after.join("\n")}\n`, "a.md")).toBe(
      "--- a/a.md\n+++ b/a.md\n" +
        "@@ -2,7 +2,7 @@\n line 2\n line 3\n line 4\n-line 5\n+line 5!\n line 6\n line 7\n line 8\n" +
        "@@ -27,7 +27,7 @@\n line 27\n line 28\n line 29\n-line 30\n+line 30!\n line 31\n line 32\n line 33\n",
    );
  });

  it("gives the new text for any change", () => {
    let seed = 4;
    const random = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
    const line = () => ["", "", "a", "b", "c d", `x${random(50)}`][random(6)]!;
    for (let round = 0; round < 3000; round += 1) {
      const before = Array.from({ length: random(30) }, line);
      const after = [...before];
      for (let edits = random(4); edits > 0; edits -= 1) after.splice(random(after.length + 1), random(3), ...Array.from({ length: random(3) }, line));
      const [a, b] = [before.join("\n") + (random(4) ? "\n" : ""), after.join("\n") + (random(4) ? "\n" : "")];
      const cut = a.endsWith("\n") && b.endsWith("\n") ? 1 : 0;
      expect(apply(a.slice(0, a.length - cut), patchOf(a, b, "x.md"))).toBe(b.slice(0, b.length - cut));
      expect(describeChange(a, b) === null).toBe(a === b);
    }
  });
});

describe("the note after a save", () => {
  const note = (before: string, after: string) => describeChange(before, after)?.summary;
  it("counts lines with text", () => {
    expect(note("# A\n\nb\n", "# A\n\nbc\n")).toBe("1 line changed");
    expect(note("# A\n", "# A\n\nb\n\nc\n")).toBe("2 lines added");
    expect(note("# A\n\nb\n\nc\n", "# A\n\nc\n")).toBe("1 line removed");
    expect(note("a\n\nb\n", "a2\n\nb\nc\n")).toBe("1 line changed, 1 added");
    expect(note("a\nb\n", "a\n\nb\n")).toBe("only spacing changed");
    expect(note("a\n", "a\n")).toBeUndefined();
  });
  it("shows the first change, and only the piece of a long line that differs", () => {
    expect(describeChange("- [ ] one\n- [ ] two\n", "- [ ] one\n- [x] two\n")?.example).toBe("− - [ ] two\n+ - [x] two");
    const long = "word ".repeat(40);
    const { example } = describeChange(`${long}old ${long}\n`, `${long}new ${long}\n`)!;
    expect(example).toMatch(/^− ….*old.*…\n\+ ….*new.*…$/);
    expect(example.length).toBeLessThan(140);
  });
});
