// A Word file while it is open: its parts, its styles and lists, and the elements the nodes of the editor come from. It
// is never changed: a save starts from the file as it was (write.ts).
import type { Mark, Node as PMNode, Schema } from "@tiptap/pm/model";
import { IMAGE_TYPES, OfficePackage, parseXml } from "../office/package";
import { attr, kid, kids, Part, points, val } from "./source";
import { readPara, readRun, RUN } from "./props";
import { Numbering } from "./numbering";
import { Styles, Theme } from "./styles";

export interface Entry {
  part: Part;
  element: Element | null;
  xml: string;
  /** As it was read. The same again is written as it was. */
  node: PMNode | null;
  /** What a locked block looks like. */
  body?: PMNode[];
  /** It goes into a run of the text around it. */
  inRun?: boolean;
}
export interface Comment {
  id: string;
  who: string;
  when: string;
  text: string;
  /** The one it answers. */
  parent: string | null;
  done: boolean;
}
export interface NoteText {
  text: string;
  /** One paragraph of plain text, so it can be edited. */
  simple: boolean;
}
export interface Page {
  width: number;
  height: number;
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const textOf = (element: Element) => kids(element).filter(({ localName }) => localName === "p").map((p) => Array.from(p.getElementsByTagName("*")).map((one) => (one.localName === "t" ? one.textContent! : one.localName === "tab" && one.parentElement!.localName === "r" ? "\t" : one.localName === "br" ? "\n" : "")).join("")).join("\n");

export class WordFile {
  readonly pack: OfficePackage;
  readonly main: Part;
  readonly body: Element;
  readonly theme: Theme;
  readonly styles: Styles;
  readonly numbering: Numbering;
  readonly numberingPart: Part | null;
  readonly comments = new Map<string, Comment>();
  readonly notes = { foot: new Map<string, NoteText>(), end: new Map<string, NoteText>() };
  readonly page: Page;
  /** Of the first section. */
  readonly section: Element | null;
  /** Edits should be marked as such, which the editor doesn't do. */
  readonly tracks: boolean;
  readonly tab: number;
  /** Fonts the file names. */
  readonly fonts: string[];
  /** New pictures. */
  readonly pictures = new Map<string, { bytes: Uint8Array; type: string }>();
  readonly entries: Entry[] = [];
  private readonly parts = new Map<string, Part>();
  private readonly marks = new Map<string, { id: number; mark: Mark | null }>();
  private readonly urls = new Map<string, string>();

  constructor(readonly text: string) {
    this.pack = new OfficePackage(text);
    this.main = this.part(this.pack.main());
    const body = kid(this.main.root, "body");
    if (this.main.root.localName !== "document" || !body) throw new Error("it isn't a Word document.");
    this.body = body;
    const root = (type: string) => {
      const path = this.pathOf(type);
      return path ? parseXml(this.pack.text(path)).documentElement : null;
    };
    this.theme = new Theme(root("theme"));
    this.styles = new Styles(root("styles"), this.theme);
    const numbers = this.pathOf("numbering");
    this.numberingPart = numbers ? this.part(numbers) : null;
    this.numbering = new Numbering(this.numberingPart, this.styles);
    const settings = root("settings");
    this.tracks = kid(settings, "trackRevisions") !== null;
    this.tab = points(val(settings, "defaultTabStop")) ?? 36;
    this.fonts = kids(root("fontTable")).flatMap((font) => attr(font, "name") ?? []).filter((name) => !/symbol|wingdings|webdings/i.test(name));

    const parents = new Map<string, { parent: string | null; done: boolean }>();
    for (const one of kids(root("commentsExtended"))) parents.set(one.getAttribute("w15:paraId") ?? "", { parent: one.getAttribute("w15:paraIdParent"), done: /^(?:1|true)$/.test(one.getAttribute("w15:done") ?? "") });
    const byPara = new Map<string, string>();
    const paraOf = (comment: Element) => kids(comment).filter(({ localName }) => localName === "p").at(-1)?.getAttribute("w14:paraId") ?? "";
    const comments = kids(root("comments"));
    for (const one of comments) byPara.set(paraOf(one), attr(one, "id") ?? "");
    for (const one of comments) {
      const more = parents.get(paraOf(one));
      this.comments.set(attr(one, "id") ?? "", { id: attr(one, "id") ?? "", who: attr(one, "author") ?? "Someone", when: attr(one, "date") ?? "", text: textOf(one).trim(), parent: more?.parent ? (byPara.get(more.parent) ?? null) : null, done: more?.done ?? false });
    }
    for (const [type, notes] of [["footnotes", this.notes.foot], ["endnotes", this.notes.end]] as const) {
      for (const one of kids(root(type))) {
        const simple = kids(one).length === 1 && kids(one.firstElementChild).every((child) => child.localName === "pPr" || (child.localName === "r" && kids(child).every(({ localName }) => /^(?:rPr|t|tab|footnoteRef|endnoteRef)$/.test(localName))));
        notes.set(attr(one, "id") ?? "", { text: textOf(one).trim(), simple });
      }
    }

    const sections = Array.from(this.main.root.getElementsByTagName("w:sectPr"));
    this.section = sections[0] ?? null;
    const [size, margin] = [kid(this.section, "pgSz"), kid(this.section, "pgMar")];
    const side = (element: Element | null, name: string, other: number) => Math.min(4000, Math.abs(points(attr(element, name)) ?? other));
    const width = Math.max(72, side(size, "w", 612));
    this.page = { width, height: side(size, "h", 792), top: side(margin, "top", 72), bottom: side(margin, "bottom", 72), left: Math.min(width * 0.45, side(margin, "left", 72)), right: Math.min(width * 0.45, side(margin, "right", 72)) };
  }

  /** Of a kind of part, such as `comments`. */
  pathOf(type: string): string | null {
    const rel = this.pack.rels(this.pack.main()).find((one) => !one.external && one.type.endsWith(`/${type}`));
    return rel && this.pack.has(rel.target) ? rel.target : null;
  }
  part(path: string): Part {
    let part = this.parts.get(path);
    if (!part) this.parts.set(path, (part = new Part(path, this.pack.text(path))));
    return part;
  }
  add(entry: Partial<Entry> & { part: Part }): number {
    return this.entries.push({ element: null, xml: "", node: null, ...entry }) - 1;
  }
  entry = (id: number | null): Entry | null => (id === null ? null : (this.entries[id] ?? null));

  /** The formatting of a run. The same one for all runs that have the same. */
  runMark(schema: Schema, part: Part, rPr: Element | null): Mark | null {
    if (!rPr?.firstElementChild) return null;
    const xml = part.slice(rPr);
    let known = this.marks.get(xml);
    if (!known) {
      const id = this.add({ part, element: rPr });
      this.marks.set(xml, (known = { id, mark: schema.marks.run!.create({ rpr: id, ...readRun(rPr, this.theme) }) }));
    }
    return known.mark;
  }
  private readonly tables = new Map<string, number>();
  /** The lines a table has of its own, and a name for all tables that have the same. `first`: the first of these. */
  lines(src: number | null): { name: string; first: number; element: Element } | null {
    const entry = this.entry(src);
    const element = entry?.element?.localName === "tbl" ? kid(kid(entry.element, "tblPr"), "tblBorders") : null;
    if (!element) return null;
    const xml = entry!.part.slice(element);
    if (!this.tables.has(xml)) this.tables.set(xml, src!);
    return { name: `t-${this.tables.get(xml)}`, first: this.tables.get(xml)!, element };
  }
  /** What a run was before its formatting was changed. */
  runBefore(id: number | null): Record<string, unknown> {
    const entry = this.entry(id);
    const old = kid(kid(entry?.element, "rPrChange"), "rPr");
    return old && entry ? { rpr: this.add({ part: entry.part, element: old }), ...readRun(old, this.theme) } : { rpr: null, ...RUN };
  }

  /** What a paragraph was before its formatting was changed. */
  paraBefore(id: number | null): Record<string, unknown> {
    const entry = this.entry(id);
    const change = kid(kid(entry?.element, "pPr"), "pPrChange");
    return { base: entry && change ? this.add({ part: entry.part, element: change }) : null, ...readPara(kid(change, "pPr"), this.theme) };
  }

  pictureBytes(path: string): { bytes: Uint8Array; type: string } | null {
    const type = IMAGE_TYPES[path.split(".").pop()!.toLowerCase()];
    return this.pictures.get(path) ?? (type && this.pack.has(path) ? { bytes: this.pack.bytes(path), type } : null);
  }
  /** An address to show a picture. Call `close` when the editor goes. */
  picture(path: string): string | null {
    let url = this.urls.get(path);
    if (url) return url;
    const picture = this.pictureBytes(path);
    if (!picture) return null;
    url = URL.createObjectURL(new Blob([picture.bytes as BlobPart], { type: picture.type }));
    this.urls.set(path, url);
    return url;
  }
  private drawings = 0;
  /** A number no picture has. */
  drawing(): number {
    if (!this.drawings) for (const [, id] of this.main.text.matchAll(/<wp:docPr\b[^>]*?\bid="(\d+)"/g)) this.drawings = Math.max(this.drawings, Number(id) % 1e9);
    return (this.drawings += 1);
  }
  private made = 0;
  /** An id no comment and no note has. */
  fresh(): string {
    if (!this.made) this.made = [...this.comments.keys(), ...this.notes.foot.keys(), ...this.notes.end.keys()].reduce((most, id) => Math.max(most, Number(id) || 0), 0);
    return String((this.made += 1));
  }
  close() {
    this.urls.forEach((url) => URL.revokeObjectURL(url));
    this.urls.clear();
  }
}
