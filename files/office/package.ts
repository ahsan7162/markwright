// An Office file: a zip of XML parts. A save copies the parts nobody changed as they are, still compressed, so what
// Markwright doesn't know stays in the file, and a save is quick however many pictures are in it.
import { deflateSync, inflateSync } from "fflate";

/** Unpacked. A small file can hold far more than a computer has room for. */
const MAX_PART = 200 * 1024 * 1024;
const MAX_ALL = 600 * 1024 * 1024;

interface Entry {
  name: Uint8Array;
  /** As in the zip. */
  flags: number;
  method: number;
  time: number;
  crc: number;
  /** Null: not packed yet, which waits for the save. */
  packed: Uint8Array | null;
  size: number;
  /** Unpacked, once someone asked for it or changed it. */
  bytes?: Uint8Array;
}

export function toBytes(base64: string): Uint8Array {
  const native = (Uint8Array as unknown as { fromBase64?(text: string): Uint8Array }).fromBase64;
  if (native) return native.call(Uint8Array, base64);
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
  return bytes;
}

export function toBase64(bytes: Uint8Array): string {
  const native = (bytes as unknown as { toBase64?(): string }).toBase64;
  if (native) return native.call(bytes);
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

let table: Uint32Array | null = null;
function crcOf(bytes: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let value = i;
      for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
      table[i] = value;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = (crc >>> 8) ^ table[(crc ^ bytes[i]!) & 255]!;
  return (crc ^ 0xffffffff) >>> 0;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export const NS = {
  types: "http://schemas.openxmlformats.org/package/2006/content-types",
  rels: "http://schemas.openxmlformats.org/package/2006/relationships",
  /** `r:id` in a part. */
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
} as const;
/** The start of the type of most relationships: `${REL}/image`. */
export const REL = NS.r;

export function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("A part of this file is damaged.");
  return doc;
}
export const xmlText = (doc: Document) => XML_HEAD + new XMLSerializer().serializeToString(doc.documentElement);

export interface Rel {
  id: string;
  type: string;
  /** The part, from the top of the package without a "/" before it. An address, when `external`. */
  target: string;
  external: boolean;
}

export class OfficePackage {
  private entries = new Map<string, Entry>();
  private docs = new Map<string, Document>();
  private changed = false;
  private readonly original: string;

  /** Throws with a reason for the user when it isn't such a file. */
  constructor(base64: string) {
    this.original = base64;
    const bytes = toBytes(base64);
    if (bytes.length === 0) throw new Error("it is empty.");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    if (view.getUint16(0) === 0xd0cf) throw new Error("it has a password, or is in the format of Office before 2007.");
    let end = bytes.length - 22;
    const last = Math.max(0, end - 0xffff);
    while (end >= last && view.getUint32(end, true) !== 0x06054b50) end -= 1;
    if (end < last || end < 0) throw new Error("it is damaged, or not an Office file.");
    const count = view.getUint16(end + 10, true);
    let at = view.getUint32(end + 16, true);
    let all = 0;
    for (let i = 0; i < count; i += 1) {
      if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new Error("it is damaged.");
      const [packed, size] = [view.getUint32(at + 20, true), view.getUint32(at + 24, true)];
      const [nameLength, extra, comment] = [view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true)];
      const local = view.getUint32(at + 42, true);
      const name = bytes.slice(at + 46, at + 46 + nameLength);
      if (local + 30 > bytes.length || size === 0xffffffff) throw new Error("it is damaged, or too large.");
      const from = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      all += size;
      if (size > MAX_PART || all > MAX_ALL) throw new Error("it is too large when unpacked.");
      const path = decoder.decode(name);
      if (!path.endsWith("/")) this.entries.set(path, { name, flags: view.getUint16(at + 8, true) & 0x0800, method: view.getUint16(at + 10, true), time: view.getUint32(at + 12, true), crc: view.getUint32(at + 16, true), packed: bytes.subarray(from, from + packed), size });
      at += 46 + nameLength + extra + comment;
    }
    if (!this.has("[Content_Types].xml")) throw new Error("it isn't an Office file.");
  }

  has = (path: string) => this.entries.has(path);
  paths = () => [...this.entries.keys()];

  bytes(path: string): Uint8Array {
    const entry = this.entries.get(path);
    if (!entry) throw new Error(`a part of it is missing: ${path}.`);
    if (!entry.bytes) {
      if (entry.method !== 0 && entry.method !== 8) throw new Error("it is packed in a way Markwright doesn't know.");
      entry.bytes = entry.method === 0 ? entry.packed! : inflateSync(entry.packed!, { out: new Uint8Array(entry.size) });
    }
    return entry.bytes;
  }
  text(path: string): string {
    const bytes = this.bytes(path);
    // Now and then a program writes UTF-16.
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
    return decoder.decode(bytes);
  }
  /** The same document each time. After a change to it, call `touch`. */
  xml(path: string): Document {
    let doc = this.docs.get(path);
    if (!doc) this.docs.set(path, (doc = parseXml(this.text(path))));
    return doc;
  }

  set(path: string, content: Uint8Array | string) {
    const bytes = typeof content === "string" ? encoder.encode(content) : content;
    const old = this.entries.get(path);
    this.docs.delete(path);
    const crc = crcOf(bytes);
    if (old && old.crc === crc && old.size === bytes.length) return;
    // Pictures are packed already.
    const store = /\.(png|jpe?g|gif|webp|mp4|m4a|mp3|zip)$/i.test(path);
    this.entries.set(path, { name: encoder.encode(path), flags: 0x0800, method: store ? 0 : 8, time: old?.time ?? 0x00210000, crc, packed: store ? bytes : null, size: bytes.length, bytes });
    this.changed = true;
  }
  /** The document of `xml(path)` was changed. */
  touch(path: string) {
    const doc = this.docs.get(path);
    if (!doc) return;
    this.set(path, xmlText(doc));
    this.docs.set(path, doc);
  }
  remove(path: string) {
    if (!this.entries.delete(path)) return;
    this.docs.delete(path);
    this.changed = true;
  }

  /** The file as it is now: exactly the one it was made from when nothing is different. */
  save(): string {
    if (!this.changed) return this.original;
    for (const entry of this.entries.values()) entry.packed ??= deflateSync(entry.bytes!, { level: entry.size > 4_000_000 ? 1 : 6 });
    return this.zip();
  }
  /** The same without holding up the window, for large files. */
  async saveLater(): Promise<string> {
    if (!this.changed) return this.original;
    if (typeof CompressionStream !== "undefined") for (const entry of this.entries.values()) {
      if (entry.packed || entry.size < 200_000) continue;
      entry.packed = new Uint8Array(await new Response(new Blob([entry.bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    }
    return this.save();
  }
  private zip(): string {
    // The list of types comes first, which is where some programs look for it.
    const all = [...this.entries.entries()].sort(([a], [b]) => Number(b === "[Content_Types].xml") - Number(a === "[Content_Types].xml"));
    const total = all.reduce((sum, [, { name, packed }]) => sum + 76 + 2 * name.length + packed!.length, 22);
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    let at = 0;
    const head = (from: number, { flags, method, time, crc, packed, size, name }: Entry) => {
      view.setUint16(from, 20, true);
      view.setUint16(from + 2, flags, true);
      view.setUint16(from + 4, method, true);
      view.setUint32(from + 6, time, true);
      view.setUint32(from + 10, crc, true);
      view.setUint32(from + 14, packed!.length, true);
      view.setUint32(from + 18, size, true);
      view.setUint16(from + 22, name.length, true);
    };
    const places: number[] = [];
    for (const [, entry] of all) {
      places.push(at);
      view.setUint32(at, 0x04034b50, true);
      head(at + 4, entry);
      out.set(entry.name, at + 30);
      out.set(entry.packed!, at + 30 + entry.name.length);
      at += 30 + entry.name.length + entry.packed!.length;
    }
    const start = at;
    all.forEach(([, entry], i) => {
      view.setUint32(at, 0x02014b50, true);
      view.setUint16(at + 4, 20, true);
      head(at + 6, entry);
      view.setUint32(at + 42, places[i]!, true);
      out.set(entry.name, at + 46);
      at += 46 + entry.name.length;
    });
    view.setUint32(at, 0x06054b50, true);
    view.setUint16(at + 8, all.length, true);
    view.setUint16(at + 10, all.length, true);
    view.setUint32(at + 12, at - start, true);
    view.setUint32(at + 16, start, true);
    return toBase64(out);
  }

  // How parts belong together.

  /** The main part: the workbook, the document or the presentation. */
  main(): string {
    const rel = this.rels("").find(({ type }) => type.endsWith("/officeDocument"));
    if (!rel || !this.has(rel.target)) throw new Error("its main part is missing.");
    return rel.target;
  }
  /** Of the package itself, for "". */
  rels(path: string): Rel[] {
    const file = relsPath(path);
    if (!this.has(file)) return [];
    const folder = path.split("/").slice(0, -1);
    return Array.from(this.xml(file).getElementsByTagName("*"))
      .filter(({ localName }) => localName === "Relationship")
      .map((rel) => {
        const external = rel.getAttribute("TargetMode") === "External";
        const target = rel.getAttribute("Target") ?? "";
        return { id: rel.getAttribute("Id") ?? "", type: rel.getAttribute("Type") ?? "", target: external ? target : resolvePart(folder, target), external };
      });
  }
  rel = (path: string, id: string | null): Rel | null => (id === null ? null : (this.rels(path).find((rel) => rel.id === id) ?? null));
  /** Returns the id of the new relationship. `type`: such as `${REL}/image`. */
  addRel(path: string, type: string, target: string, external = false): string {
    const file = relsPath(path);
    if (!this.has(file)) this.set(file, `${XML_HEAD}<Relationships xmlns="${NS.rels}"/>`);
    const doc = this.xml(file);
    const used = new Set(this.rels(path).map(({ id }) => id));
    let number = used.size + 1;
    while (used.has(`rId${number}`)) number += 1;
    const element = doc.createElementNS(NS.rels, "Relationship");
    element.setAttribute("Id", `rId${number}`);
    element.setAttribute("Type", type);
    element.setAttribute("Target", external ? target : `/${target}`);
    if (external) element.setAttribute("TargetMode", "External");
    doc.documentElement.append(element);
    this.touch(file);
    return `rId${number}`;
  }
  removeRel(path: string, id: string) {
    const file = relsPath(path);
    if (!this.has(file)) return;
    Array.from(this.xml(file).documentElement.children).find((rel) => rel.getAttribute("Id") === id)?.remove();
    this.touch(file);
  }
  typeOf(path: string): string | null {
    const all = Array.from(this.xml("[Content_Types].xml").documentElement.children);
    const own = all.find((one) => one.localName === "Override" && one.getAttribute("PartName")?.toLowerCase() === `/${path}`.toLowerCase());
    const extension = path.split(".").pop()!.toLowerCase();
    return (own ?? all.find((one) => one.localName === "Default" && one.getAttribute("Extension")?.toLowerCase() === extension))?.getAttribute("ContentType") ?? null;
  }
  /** A new part, with its type. */
  add(path: string, content: Uint8Array | string, type: string) {
    this.set(path, content);
    if (this.typeOf(path) === type) return;
    const doc = this.xml("[Content_Types].xml");
    const image = type.startsWith("image/");
    const extension = path.split(".").pop()!.toLowerCase();
    const element = doc.createElementNS(NS.types, image ? "Default" : "Override");
    element.setAttribute(image ? "Extension" : "PartName", image ? extension : `/${path}`);
    element.setAttribute("ContentType", type);
    if (image) doc.documentElement.prepend(element);
    else doc.documentElement.append(element);
    this.touch("[Content_Types].xml");
  }
  /** Takes a part out, with its type and its own relationships. What points at it is the caller's. */
  drop(path: string) {
    this.remove(path);
    this.remove(relsPath(path));
    const own = Array.from(this.xml("[Content_Types].xml").documentElement.children).find((one) => one.getAttribute("PartName")?.toLowerCase() === `/${path}`.toLowerCase());
    if (!own) return;
    own.remove();
    this.touch("[Content_Types].xml");
  }
  /** A name nothing has: `free("ppt/slides/slide", ".xml")` is `ppt/slides/slide4.xml`. */
  free(before: string, after: string): string {
    let number = 1;
    while (this.has(`${before}${number}${after}`)) number += 1;
    return `${before}${number}${after}`;
  }
  /** Adds a picture to `media` and returns its path. The same picture is only once in the file. */
  addImage(folder: string, bytes: Uint8Array, type: string): string {
    const extension = ({ "image/jpeg": "jpg", "image/svg+xml": "svg" } as Record<string, string>)[type] ?? type.split("/")[1]!;
    const crc = crcOf(bytes);
    for (const [path, entry] of this.entries) if (path.startsWith(`${folder}/media/`) && path.endsWith(`.${extension}`) && entry.crc === crc && entry.size === bytes.length) return path;
    const path = this.free(`${folder}/media/image`, `.${extension}`);
    this.add(path, bytes, type);
    return path;
  }
}

const relsPath = (path: string) => {
  const parts = path.split("/");
  const name = parts.pop()!;
  return [...parts, "_rels", `${name}.rels`].join("/");
};

function resolvePart(folder: readonly string[], target: string): string {
  let path = target.split("#")[0]!;
  try {
    path = decodeURI(path);
  } catch {
    // as it is
  }
  if (path.startsWith("/")) return path.slice(1);
  const parts = [...folder];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && part !== "") parts.push(part);
  }
  return parts.join("/");
}

/** Pictures browsers can show, by the name of their part. An address of its own for each: `revoke` them. */
export const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", svg: "image/svg+xml", avif: "image/avif" };
export const imageType = (path: string): string | null => IMAGE_TYPES[path.split(".").pop()!.toLowerCase()] ?? null;

export const EMU_PER_PX = 9525;
export const PX_PER_PT = 96 / 72;
