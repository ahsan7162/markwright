// Small helpers to read and change the XML of slides. Names are without their prefix ("solidFill"): programs may choose
// other prefixes, and DrawingML has the same elements in more than one namespace.
import { parseXml, NS } from "../office/package";

export const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
export const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
export const C = "http://schemas.openxmlformats.org/drawingml/2006/chart";
export const P14 = "http://schemas.microsoft.com/office/powerpoint/2010/main";

export const kids = (el: Element | null | undefined): Element[] => (el ? Array.from(el.children) : []);
/** The first child of that name, or of these, one in the other: `at(sp, "spPr", "xfrm")`. */
export function at(el: Element | null | undefined, ...names: string[]): Element | null {
  let now: Element | null = el ?? null;
  for (const name of names) {
    let next = now?.firstElementChild ?? null;
    while (next && next.localName !== name) next = next.nextElementSibling;
    now = next;
  }
  return now;
}
export const all = (el: Element | null | undefined, name: string): Element[] => kids(el).filter(({ localName }) => localName === name);
/** Anywhere below. */
export const deep = (el: Element | Document, name: string): Element[] => Array.from(el.getElementsByTagNameNS("*", name));
export const num = (el: Element | null | undefined, name: string, otherwise = 0): number => {
  const value = Number.parseFloat(el?.getAttribute(name) ?? "");
  return Number.isFinite(value) ? value : otherwise;
};
export const flag = (el: Element | null | undefined, name: string, otherwise = false): boolean => {
  const value = el?.getAttribute(name);
  return value == null ? otherwise : value === "1" || value === "true" || value === "on";
};
export const rid = (el: Element | null | undefined, name = "id"): string | null => el?.getAttributeNS(NS.r, name) ?? null;

// PowerPoint says a file is damaged when children are in another order than the standard's.
const FILLS = "noFill solidFill gradFill blipFill pattFill grpFill";
const LINES = "noFill solidFill gradFill pattFill prstDash custDash round bevel miter headEnd tailEnd extLst";
const PARA = "lnSpc spcBef spcAft buClrTx buClr buSzTx buSzPct buSzPts buFontTx buFont buNone buAutoNum buChar buBlip tabLst defRPr extLst";
const RUN = `ln ${FILLS} effectLst effectDag highlight uLnTx uLn uFillTx uFill latin ea cs sym hlinkClick hlinkMouseOver rtl extLst`;
export const ORDER: Record<string, string[]> = Object.fromEntries(
  Object.entries({
    spPr: `xfrm custGeom prstGeom ${FILLS} ln effectLst effectDag scene3d sp3d extLst`,
    grpSpPr: `xfrm ${FILLS} effectLst effectDag scene3d extLst`,
    bgPr: `${FILLS} effectLst effectDag extLst`,
    ln: LINES,
    lnL: LINES, lnR: LINES, lnT: LINES, lnB: LINES,
    rPr: RUN, endParaRPr: RUN, defRPr: RUN,
    pPr: PARA,
    bodyPr: "prstTxWarp noAutofit normAutofit spAutoFit scene3d sp3d flatTx extLst",
    tcPr: `lnL lnR lnT lnB lnTlToBr lnBlToTr cell3D ${FILLS} headers extLst`,
    tc: "txBody tcPr extLst",
    tblPr: `${FILLS} effectLst effectDag tableStyle tableStyleId extLst`,
    cNvPr: "hlinkClick hlinkHover extLst",
    cNvCxnSpPr: "cxnSpLocks stCxn endCxn extLst",
    blipFill: "blip srcRect tile stretch",
    sp: "nvSpPr spPr style txBody extLst",
    cxnSp: "nvCxnSpPr spPr style extLst",
    pic: "nvPicPr blipFill spPr style extLst",
    cSld: "bg spTree custDataLst controls extLst",
    sld: "cSld clrMapOvr transition timing extLst",
    section: "sldIdLst extLst",
    notes: "cSld clrMapOvr extLst",
    presentation: "sldMasterIdLst notesMasterIdLst handoutMasterIdLst sldIdLst sldSz notesSz smartTags embeddedFontLst custShowLst photoAlbum custDataLst kinsoku defaultTextStyle modifyVerifier extLst",
  }).map(([name, order]) => [name, order.split(" ")]),
);

/** Puts `child` where the standard wants it in `parent`. */
export function put(parent: Element, child: Element): Element {
  const order = ORDER[parent.localName];
  const place = order?.indexOf(child.localName) ?? -1;
  const next = place < 0 ? null : kids(parent).find((one) => order!.indexOf(one.localName) > place);
  parent.insertBefore(child, next ?? null);
  return child;
}
/** A new element with the prefix this file has for that namespace. Attributes that are null are left out. */
export function make(near: Element, ns: string, name: string, attributes: Record<string, string | number | null> = {}, ...children: Element[]): Element {
  const prefix = near.namespaceURI === ns ? near.prefix : near.lookupPrefix(ns);
  const usual = ns === A ? "a" : ns === P ? "p" : ns === C ? "c" : ns === P14 ? "p14" : null;
  const el = near.ownerDocument.createElementNS(ns, (prefix ?? usual) ? `${prefix ?? usual}:${name}` : name);
  write(el, attributes);
  el.append(...children);
  return el;
}
export function write(el: Element, attributes: Record<string, string | number | null>) {
  for (const [name, value] of Object.entries(attributes)) {
    if (value === null) el.removeAttribute(name);
    else el.setAttribute(name, String(typeof value === "number" ? Math.round(value) : value));
  }
}
/** The child of that name, made when it isn't there. */
export const need = (parent: Element, ns: string, name: string): Element => at(parent, name) ?? put(parent, make(parent, ns, name));
/** Takes out all children with these names. */
export function strip(parent: Element, ...names: string[]) {
  for (const child of kids(parent)) if (names.includes(child.localName)) child.remove();
}
export const FILL_NAMES = FILLS.split(" ");

const HEAD = `xmlns:a="${A}" xmlns:p="${P}" xmlns:r="${NS.r}" xmlns:c="${C}" xmlns:p14="${P14}"`;
/** Elements written as text, for `near`'s document. */
export function parts(near: Node, text: string): Element[] {
  const doc = near.nodeType === 9 ? (near as Document) : near.ownerDocument!;
  return kids(parseXml(`<x ${HEAD}>${text}</x>`).documentElement).map((el) => doc.importNode(el, true));
}
export const part = (near: Node, text: string): Element => parts(near, text)[0]!;
/** Characters XML can't hold would make the file unreadable. */
export const clean = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");
export const esc = (text: string) => clean(text).replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]!);
export const serialize = (el: Element) => new XMLSerializer().serializeToString(el);
