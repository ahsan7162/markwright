// A presentation in lines people can read, to show what changed between two versions of it.
import { OfficePackage, type Rel } from "../office/package";
import { at, deep, kids, rid } from "./xml";

// Of the last two versions, and of each slide by its XML: after an edit, only one slide is read again.
const files = new Map<string, string>();
let parts = new Map<string, string>();

function linesOf(xml: string, read: () => Document): string {
  const known = parts.get(xml);
  if (known !== undefined) return known;
  const lines = deep(read(), "p").filter((p) => p.namespaceURI?.endsWith("/drawingml/2006/main")).map((p) => kids(p).map((el) => (el.localName === "br" ? " " : el.localName === "fld" && el.getAttribute("type") === "slidenum" ? "" : (at(el, "t")?.textContent ?? ""))).join("").trim()).filter(Boolean);
  const text = lines.join("\n");
  parts.set(xml, text);
  return text;
}

export function toText(content: string): string {
  const known = files.get(content);
  if (known !== undefined) return known;
  const file = new OfficePackage(content);
  const main = file.main();
  const byId = new Map(file.rels(main).map((rel) => [rel.id, rel]));
  const old = parts;
  const seen = new Map<string, string>();
  const read = (path: string) => {
    const xml = file.text(path);
    const text = linesOf(xml, () => file.xml(path));
    seen.set(xml, text);
    return text;
  };
  const linked = (rels: readonly Rel[], kind: string) => rels.find((rel) => rel.type.endsWith(`/${kind}`) && file.has(rel.target))?.target;
  const out = kids(at(file.xml(main).documentElement, "sldIdLst")).flatMap((el, i) => {
    const path = byId.get(rid(el) ?? "")?.target;
    if (!path || !file.has(path)) return [];
    const notes = linked(file.rels(path), "notesSlide");
    const said = notes ? read(notes) : "";
    const hidden = /<[\w:]*sld [^>]*\bshow="(0|false)"/.test(file.text(path).slice(0, 2000));
    return [`Slide ${i + 1}${hidden ? " (hidden)" : ""}`, read(path), said ? `Notes: ${said}` : "", ""].filter((line, j) => line || j === 3);
  }).join("\n");
  files.set(content, out);
  // Only what the last versions have is kept.
  if (files.size > 2) {
    files.delete(files.keys().next().value!);
    if (parts.size > seen.size * 3 + 50) parts = new Map([...old].filter(([xml]) => seen.has(xml)));
  }
  return out;
}
