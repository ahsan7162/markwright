// The presentation: its parts, the list of slides, and undo. The XML of the parts is the model. An edit changes some
// of it, and the state before is the bytes of the parts that are different from the opened file, so a step is small.
import { imageType, OfficePackage, type Rel } from "../office/package";
import { Undo } from "../kit/undo";
import { at, deep, kids, num, P, P14, make, need, put, rid } from "./xml";

export interface SlideRef {
  /** Of the slide in the presentation. It stays when the slide moves. */
  id: string;
  path: string;
}
/** Where the user was: it comes back with an undo. */
export interface Place {
  slide: string | null;
  shapes: readonly string[];
}
interface State {
  /** What is different from the opened file. Null: the part is gone. Empty: nothing is. */
  parts: ReadonlyMap<string, Uint8Array | null>;
  place: Place;
}
export interface LayoutRef {
  path: string;
  name: string;
}

export const relsFile = (path: string) => path.replace(/([^/]+)$/, "_rels/$1.rels");
const ownerOf = (path: string) => path.replace(/_rels\/([^/]+)\.rels$/, "$1");
const same = (a: Uint8Array | null, b: Uint8Array | null) => a === b || (a !== null && b !== null && a.length === b.length && a.every((byte, i) => byte === b[i]));
export const isKind = (rel: Rel, ...kinds: string[]) => kinds.some((kind) => rel.type.endsWith(`/${kind}`));

export class Deck extends OfficePackage {
  /** Parts as they were in the opened file, from their first change on. */
  private origin = new Map<string, Uint8Array | null>();
  private open = new Set<string>();
  private parts: ReadonlyMap<string, Uint8Array | null> = new Map();
  private steps = new Undo<State>();
  private texts = new WeakMap<object, string>();
  private revisions = new Map<string, number>();
  private urls = new Map<string, string>();
  private memos = new Map<string, { of: string; value: unknown }>();
  private listeners = new Set<() => void>();
  private busy = false;
  /** Goes up with each change. */
  version = 0;
  /** Of what slides share, such as layouts and the theme. */
  sharedRevision = 0;
  place: Place = { slide: null, shapes: [] };
  /** Text that is being typed, and isn't in the XML yet. */
  live: (() => void) | null = null;
  readonly presentation: string;

  constructor(base64: string) {
    super(base64);
    this.texts.set(this.parts, base64);
    this.presentation = this.main();
    if (this.xml(this.presentation).documentElement.localName !== "presentation") throw new Error("it isn't a presentation.");
  }

  // Changes

  override set(path: string, content: Uint8Array | string) {
    this.changing(path);
    super.set(path, content);
  }
  override remove(path: string) {
    this.changing(path);
    super.remove(path);
  }
  private changing(path: string) {
    if (!this.origin.has(path)) this.origin.set(path, this.has(path) ? this.bytes(path) : null);
    this.open.add(path);
    const owner = ownerOf(path);
    this.revisions.set(owner, this.revision(owner) + 1);
    if (!/\/(slides|notesSlides|media)\/|^\[|^docProps/.test(owner) && owner !== this.presentation) this.sharedRevision += 1;
  }
  revision = (path: string) => this.revisions.get(path) ?? 0;

  private commit() {
    const parts = new Map(this.parts);
    for (const path of this.open) {
      const now = this.has(path) ? this.bytes(path) : null;
      if (same(now, this.origin.get(path)!)) parts.delete(path);
      else parts.set(path, now);
    }
    this.open.clear();
    if (parts.size === 0) this.texts.set(parts, this.texts.get(this.first)!);
    this.parts = parts;
  }
  private readonly first = this.parts;

  /** One step of undo. Steps with the same `key` right after each other are one. When it fails, nothing has changed. */
  edit<T>(does: () => T, key = ""): T {
    if (this.busy) return does(); // a part of a larger step
    this.live?.();
    const before = { parts: this.parts, place: this.place };
    this.busy = true;
    try {
      const result = does();
      if (this.open.size) {
        this.commit();
        this.steps.push(before, key);
        this.tell();
      }
      return result;
    } catch (cause) {
      this.commit();
      this.restore(before);
      throw cause;
    } finally {
      this.busy = false;
    }
  }
  private restore(to: State) {
    for (const path of new Set([...this.parts.keys(), ...to.parts.keys()])) {
      const [now, want] = [this.parts, to.parts].map((parts) => (parts.has(path) ? parts.get(path)! : this.origin.get(path)!)) as [Uint8Array | null, Uint8Array | null];
      if (now === want) continue;
      if (want) this.set(path, want);
      else this.remove(path);
    }
    this.open.clear();
    this.parts = to.parts;
    this.tell();
  }
  /** Where the change was, or null when there is nothing to take back. */
  undo(): Place | null {
    this.live?.();
    const to = this.steps.undo({ parts: this.parts, place: this.place });
    if (to) this.restore(to);
    return to?.place ?? null;
  }
  redo(): Place | null {
    this.live?.();
    const to = this.steps.redo({ parts: this.parts, place: this.place });
    if (to) this.restore(to);
    return to?.place ?? null;
  }
  get canUndo() {
    return this.steps.canUndo;
  }
  get canRedo() {
    return this.steps.canRedo;
  }
  onChange = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private tell() {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }

  getText(): string {
    this.live?.();
    let text = this.texts.get(this.parts);
    if (text === undefined) this.texts.set(this.parts, (text = this.save()));
    return text;
  }
  /** Another version of the file, as one step that undo takes back. */
  take(text: string) {
    this.edit(() => this.takeParts(new OfficePackage(text)));
    this.texts.set(this.parts, text);
  }
  private takeParts(other: OfficePackage, only?: ReadonlySet<string>) {
    for (const path of only ?? new Set([...this.paths(), ...other.paths()])) {
      const [now, want] = [this.has(path) ? this.bytes(path) : null, other.has(path) ? other.bytes(path) : null];
      if (same(now, want)) continue;
      if (want) this.set(path, want);
      else this.remove(path);
    }
  }
  /** Joins what another program changed since `base`, when it was in other parts, such as other slides. */
  merge(base: string, theirs: string): boolean {
    this.live?.();
    const [from, other] = [new OfficePackage(base), new OfficePackage(theirs)];
    const bytes = (file: OfficePackage, path: string) => (file.has(path) ? file.bytes(path) : null);
    const different = (file: OfficePackage) => new Set([...from.paths(), ...file.paths()].filter((path) => !same(bytes(from, path), bytes(file, path))));
    const [mine, changed] = [different(this), different(other)];
    for (const path of changed) if (mine.has(path) && !same(bytes(this, path), bytes(other, path))) return false;
    try {
      this.edit(() => {
        this.takeParts(other, changed);
        if (this.broken().length) throw new Error("They don't go together.");
      });
      return true;
    } catch {
      return false;
    }
  }
  /** Relationships to a part that isn't there. */
  broken = () => this.paths().filter((path) => path.endsWith(".rels")).flatMap((path) => (path === "_rels/.rels" ? [] : this.rels(ownerOf(path)).filter((rel) => !rel.external && !this.has(rel.target)).map(({ target }) => target)));

  // Reading

  /** Kept until `path`, or something slides share, changes. */
  memo<T>(name: string, path: string, read: () => T): T {
    const of = `${this.revision(path)}/${this.sharedRevision}`;
    const known = this.memos.get(`${name} ${path}`);
    if (known?.of === of) return known.value as T;
    const value = read();
    this.memos.set(`${name} ${path}`, { of, value });
    return value;
  }
  relsOf = (path: string): readonly Rel[] => this.memo("rels", path, () => this.rels(path));
  relOf = (path: string, id: string | null): Rel | null => (id === null ? null : (this.relsOf(path).find((rel) => rel.id === id) ?? null));
  /** The part that `path` has of that kind, such as its `slideLayout`. */
  linked = (path: string, kind: string): string | null => this.relsOf(path).find((rel) => isKind(rel, kind) && !rel.external && this.has(rel.target))?.target ?? null;

  slides = (): readonly SlideRef[] =>
    this.memo("slides", this.presentation, () =>
      kids(at(this.xml(this.presentation).documentElement, "sldIdLst")).flatMap((el) => {
        const target = this.relOf(this.presentation, rid(el))?.target;
        return target && this.has(target) ? [{ id: el.getAttribute("id")!, path: target }] : [];
      }),
    );
  size = (): { width: number; height: number } =>
    this.memo("size", this.presentation, () => {
      const el = at(this.xml(this.presentation).documentElement, "sldSz");
      return { width: num(el, "cx", 12192000), height: num(el, "cy", 6858000) };
    });
  layouts = (): readonly LayoutRef[] =>
    this.memo("layouts", this.presentation, () =>
      kids(at(this.xml(this.presentation).documentElement, "sldMasterIdLst")).flatMap((master) => {
        const path = this.relOf(this.presentation, rid(master))?.target;
        if (!path || !this.has(path)) return [];
        return kids(at(this.xml(path).documentElement, "sldLayoutIdLst")).flatMap((el) => {
          const layout = this.relOf(path, rid(el))?.target;
          return layout && this.has(layout) ? [{ path: layout, name: at(this.xml(layout).documentElement, "cSld")?.getAttribute("name") || "Layout" }] : [];
        });
      }),
    );
  isHidden = (path: string) => /^(0|false)$/.test(this.xml(path).documentElement.getAttribute("show") ?? "");

  /** For a picture in the file. Null when a browser can't show it. */
  imageUrl(path: string): string | null {
    const type = imageType(path);
    if (!type || !this.has(path)) return null;
    const key = `${path} ${this.revision(path)}`;
    let url = this.urls.get(key);
    if (!url) this.urls.set(key, (url = URL.createObjectURL(new Blob([this.bytes(path) as BlobPart], { type }))));
    return url;
  }
  dispose() {
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
  }

  // Parts that belong to a slide

  /** Takes these parts out when nothing in the file needs them any more, and then what only they needed. */
  sweep(paths: readonly string[]) {
    if (!paths.length) return;
    const uses = new Map<string, number>();
    const count = (path: string, by: number) => {
      for (const rel of this.rels(path)) if (!rel.external) uses.set(rel.target, (uses.get(rel.target) ?? 0) + by);
    };
    count("", 1);
    for (const path of this.paths()) if (path.endsWith(".rels") && path !== "_rels/.rels") count(ownerOf(path), 1);
    const check = (path: string) => {
      if (!this.has(path) || uses.get(path)) return;
      const own = this.rels(path).filter((rel) => !rel.external);
      count(path, -1);
      this.drop(path);
      for (const { target } of own) check(target);
    };
    paths.forEach(check);
  }
  /** After elements were taken out of `path`: their pictures, charts and links go, too, unless something else uses them. */
  tidy(path: string) {
    const used = new Set<string>();
    for (const el of deep(this.xml(path), "*")) for (const attribute of Array.from(el.attributes)) if (attribute.namespaceURI?.endsWith("/relationships")) used.add(attribute.value);
    const gone = this.rels(path).filter((rel) => !used.has(rel.id) && isKind(rel, "image", "hyperlink", "chart", "chartEx", "media", "video", "audio", "oleObject", "package", "slide", "diagramData", "diagramLayout", "diagramQuickStyle", "diagramColors", "diagramDrawing"));
    // A slide's notes point at it without an id in their XML.
    const going = gone.filter((rel) => !(isKind(rel, "slide") && this.typeOf(path)?.includes("notesSlide")));
    for (const { id } of going) this.removeRel(path, id);
    this.sweep(going.filter((rel) => !rel.external).map(({ target }) => target));
  }

  /** A copy of a part. What only it can use, such as a chart and its workbook, is copied, too; pictures are shared. */
  copyPart(path: string, made = new Map<string, string>()): string {
    const [, before = path, after = ""] = /^(.*?)\d*(\.[^./]+)$/.exec(path) ?? [];
    const copy = this.free(before, after);
    made.set(path, copy);
    this.add(copy, this.bytes(path), this.typeOf(path) ?? "application/xml");
    const rels = this.rels(path);
    if (!rels.length) return copy;
    const doc = new DOMParser().parseFromString(this.text(relsFile(path)), "application/xml");
    for (const el of kids(doc.documentElement)) {
      const rel = rels.find(({ id }) => id === el.getAttribute("Id"));
      if (!rel || rel.external) continue;
      // Comments are about the slide they were made on.
      if (/comments?$/i.test(rel.type) || !this.has(rel.target)) el.remove();
      else el.setAttribute("Target", `/${made.get(rel.target) ?? (isKind(rel, "slideLayout", "slideMaster", "notesMaster", "theme", "image", "media", "video", "audio", "slide", "font") ? rel.target : this.copyPart(rel.target, made))}`);
    }
    this.set(relsFile(copy), new XMLSerializer().serializeToString(doc));
    return copy;
  }

  // The list of slides. Sections and shows have lists of their own.

  /** Puts a slide after the one at `index`, and returns its id. */
  insertSlide(path: string, index: number): string {
    const root = this.xml(this.presentation).documentElement;
    const list = need(root, P, "sldIdLst");
    const id = String(Math.max(255, ...kids(list).map((el) => num(el, "id"))) + 1);
    const el = make(root, P, "sldId", { id });
    const rel = this.addRel(this.presentation, "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide", path);
    el.setAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "r:id", rel);
    const after = this.slides()[index];
    const before = after ? kids(list).find((one) => one.getAttribute("id") === after.id)!.nextSibling : list.firstChild;
    list.insertBefore(el, before);
    this.fixSections();
    this.touch(this.presentation);
    return id;
  }
  /** `to`: the slide they go before, by its place now; the number of slides for the end. */
  moveSlides(ids: readonly string[], to: number) {
    const list = at(this.xml(this.presentation).documentElement, "sldIdLst");
    if (!list) return;
    const slides = this.slides();
    const next = slides.slice(to).find(({ id }) => !ids.includes(id));
    const byId = new Map(kids(list).map((el) => [el.getAttribute("id")!, el]));
    const moving = slides.filter(({ id }) => ids.includes(id)).map(({ id }) => byId.get(id)!);
    const before = next ? byId.get(next.id)! : null;
    for (const el of moving) list.insertBefore(el, before);
    this.fixSections(new Set(ids));
    this.touch(this.presentation);
  }
  removeSlides(ids: readonly string[]) {
    const root = this.xml(this.presentation).documentElement;
    const going = this.slides().filter(({ id }) => ids.includes(id));
    const names = going.map(({ path }) => path);
    // What points at them: links on other slides, custom shows, the outline view.
    for (const file of this.paths()) {
      if (!file.endsWith(".rels") || file === "_rels/.rels") continue;
      const owner = ownerOf(file);
      if (names.includes(owner) || !this.has(owner)) continue;
      const text = this.text(file);
      if (!names.some((name) => text.includes(name.split("/").pop()!))) continue;
      const dead = this.rels(owner).filter((rel) => !rel.external && names.includes(rel.target) && isKind(rel, "slide"));
      if (!dead.length || this.typeOf(owner)?.includes("notesSlide")) continue;
      const lost = new Set(dead.map(({ id }) => id));
      for (const el of deep(this.xml(owner), "*")) if (lost.has(rid(el) ?? "") && ["sldId", "sld", "hlinkClick", "hlinkHover", "hlinkMouseOver"].includes(el.localName)) el.remove();
      for (const { id } of dead) this.removeRel(owner, id);
      this.touch(owner);
    }
    for (const list of deep(root, "sldId")) if (list.namespaceURI === P14 && ids.includes(list.getAttribute("id")!)) list.remove();
    this.touch(this.presentation);
    const own = names.flatMap((path) => this.rels(path).filter((rel) => !rel.external).map(({ target }) => target));
    for (const path of names) this.drop(path);
    this.sweep(own);
  }
  /** Each slide is in one section, in the order of the slides. New and `moved` ones are in the section of the slide before them. */
  private fixSections(moved: ReadonlySet<string> = new Set()) {
    const root = this.xml(this.presentation).documentElement;
    const sections = deep(root, "section").filter((el) => el.namespaceURI === P14);
    if (!sections.length) return;
    const known = new Map<string, Element>();
    const old = new Map<string, Element>();
    for (const section of sections) {
      for (const el of kids(at(section, "sldIdLst"))) {
        old.set(el.getAttribute("id")!, el);
        if (!moved.has(el.getAttribute("id")!)) known.set(el.getAttribute("id")!, section);
      }
      at(section, "sldIdLst")?.replaceChildren();
    }
    const ids = kids(at(root, "sldIdLst")).map((el) => el.getAttribute("id")!);
    let section = ids.map((id) => known.get(id)).find(Boolean) ?? sections[0]!;
    for (const id of ids) {
      section = known.get(id) ?? section;
      const list = at(section, "sldIdLst") ?? put(section, make(section, P14, "sldIdLst"));
      list.append(old.get(id) ?? make(section, P14, "sldId", { id }));
    }
  }
}
