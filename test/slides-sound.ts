// What PowerPoint checks when it opens a file, and other readers let pass.
import { expect } from "vitest";
import { OfficePackage } from "../files/office/package";
import { deep, kids, ORDER } from "../files/slides/xml";

const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const ownerOf = (path: string) => path.replace(/_rels\/([^/]+)\.rels$/, "$1");

export function sound(base64: string): OfficePackage {
  const file = new OfficePackage(base64);
  const problems: string[] = [];
  const used = new Set(["[Content_Types].xml", file.main()]);
  for (const path of file.paths()) {
    if (path !== "[Content_Types].xml" && !file.typeOf(path)) problems.push(`${path}: no type`);
    if (path.endsWith(".rels")) {
      const owner = ownerOf(path);
      if (path !== "_rels/.rels" && !file.has(owner)) problems.push(`${path}: of nothing`);
      const rels = file.rels(path === "_rels/.rels" ? "" : owner);
      if (new Set(rels.map(({ id }) => id)).size !== rels.length) problems.push(`${path}: an id twice`);
      for (const rel of rels) {
        if (rel.external) continue;
        used.add(rel.target);
        if (!file.has(rel.target)) problems.push(`${path}: ${rel.target} isn't there`);
      }
      continue;
    }
    if (!/\.xml$/.test(path)) continue;
    const doc = file.xml(path);
    const ids = new Set(path === "[Content_Types].xml" ? [] : file.rels(path).map(({ id }) => id));
    for (const el of deep(doc, "*")) {
      for (const { namespaceURI, value, name } of Array.from(el.attributes)) if (namespaceURI === R && value && !ids.has(value)) problems.push(`${path}: ${el.nodeName} ${name}=${value} is nowhere`);
      const order = ORDER[el.localName];
      if (order && !path.startsWith("ppt/theme")) {
        const places = kids(el).map(({ localName }) => order.indexOf(localName)).filter((place) => place >= 0);
        if (places.some((place, i) => i > 0 && place < places[i - 1]!)) problems.push(`${path}: ${el.nodeName} has ${kids(el).map(({ localName }) => localName).join(" ")}`);
      }
      if (el.localName === "txBody" && !kids(el).some(({ localName }) => localName === "p")) problems.push(`${path}: a text without a paragraph`);
      if (el.localName === "tbl") {
        const columns = deep(el, "gridCol").length;
        for (const row of deep(el, "tr")) if (kids(row).filter(({ localName }) => localName === "tc").length !== columns) problems.push(`${path}: a row with other cells than columns`);
      }
    }
    if (/slides\/slide\d+\.xml$/.test(path)) {
      const seen = new Set<string>();
      for (const el of deep(doc, "cNvPr")) {
        let up = el.parentElement;
        while (up && up.localName !== "Fallback") up = up.parentElement;
        if (up) continue;
        const id = el.getAttribute("id")!;
        if (seen.has(id)) problems.push(`${path}: shape ${id} twice`);
        seen.add(id);
      }
      for (const el of [...deep(doc, "spTgt"), ...deep(doc, "bldP")]) if (!seen.has(el.getAttribute("spid")!)) problems.push(`${path}: an effect for shape ${el.getAttribute("spid")}, which isn't there`);
    }
  }
  for (const path of file.paths()) if (!path.endsWith(".rels") && !used.has(path)) problems.push(`${path}: nothing needs it`);
  const root = file.xml(file.main()).documentElement;
  const lists = deep(root, "sldIdLst");
  const slides = kids(lists.find((el) => el.namespaceURI === root.namespaceURI)).map((el) => el.getAttribute("id")!);
  if (new Set(slides).size !== slides.length || slides.some((id) => Number(id) < 256)) problems.push("ids of slides");
  const sections = lists.filter((el) => el.namespaceURI !== root.namespaceURI).flatMap(kids).map((el) => el.getAttribute("id")!);
  if (sections.length && sections.join() !== slides.join()) problems.push(`sections: ${sections} but slides: ${slides}`);
  expect(problems).toEqual([]);
  return file;
}
