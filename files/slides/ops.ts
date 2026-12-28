// What can be done with whole slides: new ones, copies, another layout, their notes and their background.
import { relsFile, type Deck } from "./deck";
import { NS, REL } from "../office/package";
import { ancestorsOf, colorXml, kinOf, placeholderOf, sceneOf, typeOfPlaceholder } from "./scene";
import { nodesOf, writeBox } from "./shapes";
import { plainText } from "./text";
import { at, deep, kids, make, need, P, part, put, serialize, strip, write, A } from "./xml";

const TYPES = "application/vnd.openxmlformats-officedocument.presentationml";
const THEME = "application/vnd.openxmlformats-officedocument.theme+xml";
const HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
const SPACES = `xmlns:a="${A}" xmlns:r="${NS.r}" xmlns:p="${P}"`;
const TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

/** Places to fill: not the date, the footer and the number, which PowerPoint adds only when asked. */
const toFill = (ph: Element) => !["dt", "ftr", "sldNum"].includes(kinOf(ph));
function placeXml(shape: Element, id: number): string {
  const ph = placeholderOf(shape)!;
  const attributes = ["type", "orient", "sz", "idx"].filter((name) => ph.hasAttribute(name)).map((name) => ` ${name}="${ph.getAttribute(name)!.replace(/[&<"]/g, "")}"`).join("");
  const name = ({ title: "Title", ctrTitle: "Title", subTitle: "Subtitle", body: "Text Placeholder", pic: "Picture Placeholder" } as Record<string, string>)[typeOfPlaceholder(ph)] ?? "Content Placeholder";
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name} ${id - 1}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph${attributes}/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`;
}
const shapesWithPlace = (deck: Deck, path: string) => deep(deck.xml(path), "ph").map((ph) => ph.parentElement!.parentElement!.parentElement!);

/** After the slide at `index`. Returns its id. */
export function addSlide(deck: Deck, index: number, layout: string): string {
  const path = deck.free("ppt/slides/slide", ".xml");
  const places = shapesWithPlace(deck, layout).filter((shape) => toFill(placeholderOf(shape)!));
  deck.add(path, `${HEAD}<p:sld ${SPACES}><p:cSld><p:spTree>${TREE}${places.map((shape, i) => placeXml(shape, i + 2)).join("")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`, `${TYPES}.slide+xml`);
  deck.addRel(path, `${REL}/slideLayout`, layout);
  return deck.insertSlide(path, index);
}
/** After the last of them, in their order. Returns the ids of the copies. */
export function duplicateSlides(deck: Deck, ids: readonly string[]): string[] {
  const slides = deck.slides();
  let index = Math.max(...ids.map((id) => slides.findIndex((slide) => slide.id === id)));
  return slides.filter(({ id }) => ids.includes(id)).map(({ path }) => {
    const copy = deck.copyPart(path);
    const root = deck.xml(copy).documentElement;
    // Each slide has a number of its own.
    for (const el of deep(root, "creationId")) if (el.parentElement?.parentElement?.parentElement?.localName === "cSld") el.setAttribute("val", String(Math.floor(Math.random() * 4294967295)));
    // Comments stay with the slide they are about, and so does what points at them.
    const known = new Set(deck.rels(copy).map(({ id }) => id));
    for (const el of deep(root, "commentRel")) if (!known.has(el.getAttributeNS(NS.r, "id") ?? "")) el.parentElement!.remove();
    deck.touch(copy);
    return deck.insertSlide(copy, index++);
  });
}
export function hideSlides(deck: Deck, paths: readonly string[], hidden: boolean) {
  for (const path of paths) {
    write(deck.xml(path).documentElement, { show: hidden ? 0 : null });
    deck.touch(path);
  }
}

export function changeLayout(deck: Deck, path: string, layout: string) {
  const scene = sceneOf(deck, path);
  if (scene.layout === layout) return;
  // Where everything is now, for what has no place in the new layout.
  const old = nodesOf(scene).filter((node) => placeholderOf(node.el)).map((node) => ({ node, ph: placeholderOf(node.el)!, own: at(at(node.el, "spPr"), "xfrm") !== null || node.el.localName === "graphicFrame", empty: node.el.localName === "sp" && plainText(at(node.el, "txBody")).trim() === "" }));
  const free = shapesWithPlace(deck, layout).map((shape) => placeholderOf(shape)!).filter(toFill);
  const take = (test: (ph: Element) => boolean) => {
    const index = free.findIndex(test);
    return index < 0 ? null : free.splice(index, 1)[0]!;
  };
  // Those with something in them choose first.
  for (const one of [...old].sort((a, b) => Number(a.empty) - Number(b.empty))) {
    if (!toFill(one.ph)) continue;
    const kin = kinOf(one.ph);
    const next = kin === "title" ? take((ph) => kinOf(ph) === "title") : (take((ph) => typeOfPlaceholder(ph) === typeOfPlaceholder(one.ph)) ?? take((ph) => kinOf(ph) === "body"));
    if (next) for (const name of ["type", "idx", "sz", "orient"]) write(one.ph, { [name]: next.getAttribute(name) });
    else if (one.empty) one.node.el.remove();
    else if (!one.own) writeBox(one.node, one.node.box);
  }
  const doc = deck.xml(relsFile(path));
  const rel = kids(doc.documentElement).find((el) => /\/slideLayout$/.test(el.getAttribute("Type") ?? ""));
  if (rel) rel.setAttribute("Target", `/${layout}`);
  deck.touch(relsFile(path));
  if (!rel) deck.addRel(path, `${REL}/slideLayout`, layout);
  const tree = at(scene.root, "cSld", "spTree")!;
  let id = Math.max(1, ...deep(scene.root, "cNvPr").map((el) => Number(el.getAttribute("id")) || 0)) + 1;
  for (const ph of free) tree.insertBefore(part(tree, placeXml(ph.parentElement!.parentElement!.parentElement!, id++)), at(tree, "extLst"));
  deck.touch(path);
}
export const layoutOf = (deck: Deck, path: string) => deck.linked(path, "slideLayout");

/** Null: that of the layout again. */
export function setBackground(deck: Deck, path: string, color: string | null) {
  const scene = sceneOf(deck, path);
  const slide = at(scene.root, "cSld")!;
  strip(slide, "bg");
  if (color) put(slide, part(slide, `<p:bg><p:bgPr><a:solidFill>${colorXml(color, scene)}</a:solidFill><a:effectLst/></p:bgPr></p:bg>`));
  deck.touch(path);
  deck.tidy(path);
}

// Notes

export const notesOf = (deck: Deck, slide: string): string | null => deck.linked(slide, "notesSlide");
/** The shape with the text of the notes. */
export function notesShape(deck: Deck, notes: string): Element | null {
  return deck.memo("notes", notes, () => shapesWithPlace(deck, notes).find((shape) => typeOfPlaceholder(placeholderOf(shape)!) === "body" && shape.localName === "sp") ?? null);
}
/** Makes the notes of a slide, and what they need, when it has none. Returns their part. */
export function needNotes(deck: Deck, slide: string): string {
  const master = notesMaster(deck);
  let notes = notesOf(deck, slide);
  if (!notes) {
    notes = deck.free("ppt/notesSlides/notesSlide", ".xml");
    const image = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>`;
    deck.add(notes, `${HEAD}<p:notes ${SPACES}><p:cSld><p:spTree>${TREE}${image}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`, `${TYPES}.notesSlide+xml`);
    deck.addRel(notes, `${REL}/notesMaster`, master);
    deck.addRel(notes, `${REL}/slide`, slide);
    deck.addRel(slide, `${REL}/notesSlide`, notes);
  }
  const root = deck.xml(notes).documentElement;
  const shape = notesShape(deck, notes);
  if (!shape) {
    const id = Math.max(1, ...deep(root, "cNvPr").map((el) => Number(el.getAttribute("id")) || 0)) + 1;
    const tree = at(root, "cSld", "spTree")!;
    const index = shapesWithPlace(deck, master).map((one) => placeholderOf(one)!).find((ph) => ph.getAttribute("type") === "body")?.getAttribute("idx") ?? "1";
    tree.insertBefore(part(tree, `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Notes Placeholder ${id - 1}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="${index}"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`), at(tree, "extLst"));
    deck.touch(notes);
  } else if (!at(shape, "txBody")) {
    put(shape, part(shape, '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody>'));
    deck.touch(notes);
  }
  return notes;
}
function notesMaster(deck: Deck): string {
  const known = deck.linked(deck.presentation, "notesMaster");
  if (known) return known;
  const root = deck.xml(deck.presentation).documentElement;
  const first = deck.linked(deck.presentation, "slideMaster");
  const theme = first ? deck.linked(first, "theme") : null;
  if (!theme) throw new Error("This file has no theme, so it can't have notes.");
  const own = deck.free("ppt/theme/theme", ".xml");
  // Without its pictures: they would need relationships of their own.
  const doc = new DOMParser().parseFromString(deck.text(theme), "application/xml");
  for (const fill of deep(doc, "blipFill")) fill.replaceWith(part(doc, '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'));
  deck.add(own, HEAD + serialize(doc.documentElement), THEME);
  const path = deck.free("ppt/notesMasters/notesMaster", ".xml");
  const [width, height] = [6858000, 9144000];
  const shape = (id: number, name: string, ph: string, x: number, y: number, w: number, h: number, more: string) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"${ph.includes("sldImg") ? ' noRot="1" noChangeAspect="1"' : ""}/></p:cNvSpPr><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${more}</p:sp>`;
  const levels = Array.from({ length: 9 }, (_, i) => `<a:lvl${i + 1}pPr marL="${i * 457200}" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="1200" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${i + 1}pPr>`).join("");
  deck.add(path, `${HEAD}<p:notesMaster ${SPACES}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${TREE}${shape(2, "Slide Image Placeholder 1", 'type="sldImg" idx="2"', 685800, 1143000, 5486400, 3086100, '<a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr>')}${shape(3, "Notes Placeholder 2", 'type="body" sz="quarter" idx="3"', 685800, 4400550, width - 1371600, height - 5543550, '</p:spPr><p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"/><a:lstStyle/><a:p><a:pPr lvl="0"/><a:r><a:rPr lang="en-US"/><a:t>Click to edit Master text styles</a:t></a:r></a:p></p:txBody>')}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:notesStyle>${levels}</p:notesStyle></p:notesMaster>`, `${TYPES}.notesMaster+xml`);
  deck.addRel(path, `${REL}/theme`, own);
  const list = need(root, P, "notesMasterIdLst");
  const el = make(root, P, "notesMasterId");
  el.setAttributeNS(NS.r, "r:id", deck.addRel(deck.presentation, `${REL}/notesMaster`, path));
  list.replaceChildren(el);
  deck.touch(deck.presentation);
  return path;
}

/** What a place says while it is empty. */
export function promptOf(shape: Element, deck: Deck, path: string): string {
  const scene = sceneOf(deck, path);
  const above = ancestorsOf(shape, scene)[0];
  const ph = placeholderOf(shape);
  if (!ph) return "";
  const own = above && !deep(above, "ph").some((one) => one.getAttribute("hasCustomPrompt") !== "1") ? plainText(at(above, "txBody")).split("\n")[0]! : "";
  return own || (kinOf(ph) === "title" ? "Add a title" : typeOfPlaceholder(ph) === "subTitle" ? "Add a subtitle" : typeOfPlaceholder(ph) === "pic" ? "Add a picture" : "Add text");
}
