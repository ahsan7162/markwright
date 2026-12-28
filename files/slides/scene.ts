// What a slide gets from its layout, its master and the theme: colours, fonts, and the look of fills and lines.
import type { Deck } from "./deck";
import { all, at, deep, flag, kids, num } from "./xml";

export interface Theme {
  /** `#rrggbb` by its name in the theme, such as `accent1`. */
  colors: Record<string, string>;
  major: string;
  minor: string;
  fills: Element[];
  backgrounds: Element[];
  lines: Element[];
  effects: Element[];
}
/** A slide, or a layout or master shown like one. */
export interface Scene {
  deck: Deck;
  path: string;
  root: Element;
  layout: string | null;
  master: string | null;
  theme: Theme;
  /** From the names slides use, such as `tx1`, to those of the theme. */
  map: Record<string, string>;
}
export type Rgba = [red: number, green: number, blue: number, alpha: number];

const OFFICE: Record<string, string> = { dk1: "#000000", lt1: "#ffffff", dk2: "#44546a", lt2: "#e7e6e6", accent1: "#4472c4", accent2: "#ed7d31", accent3: "#a5a5a5", accent4: "#ffc000", accent5: "#5b9bd5", accent6: "#70ad47", hlink: "#0563c1", folHlink: "#954f72" };
const MAP: Record<string, string> = { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" };

function themeOf(deck: Deck, path: string | null): Theme {
  if (!path) return { colors: OFFICE, major: "Calibri", minor: "Calibri", fills: [], backgrounds: [], lines: [], effects: [] };
  return deck.memo("theme", path, () => {
    const root = at(deck.xml(path).documentElement, "themeElements");
    const colors = { ...OFFICE };
    for (const el of kids(at(root, "clrScheme"))) {
      const color = el.firstElementChild;
      const hex = color?.getAttribute(color.localName === "sysClr" ? "lastClr" : "val");
      if (hex && /^[0-9a-f]{6}$/i.test(hex)) colors[el.localName] = `#${hex.toLowerCase()}`;
      else if (color?.localName === "sysClr") colors[el.localName] = color.getAttribute("val") === "window" ? "#ffffff" : "#000000";
    }
    const font = (name: string) => at(root, "fontScheme", name, "latin")?.getAttribute("typeface") || "Calibri";
    const formats = at(root, "fmtScheme");
    return { colors, major: font("majorFont"), minor: font("minorFont"), fills: kids(at(formats, "fillStyleLst")), backgrounds: kids(at(formats, "bgFillStyleLst")), lines: kids(at(formats, "lnStyleLst")), effects: kids(at(formats, "effectStyleLst")) };
  });
}

export function sceneOf(deck: Deck, path: string): Scene {
  return deck.memo("scene", path, () => {
    const root = deck.xml(path).documentElement;
    const layout = root.localName === "sldLayout" ? path : deck.linked(path, "slideLayout");
    const master = root.localName === "sldMaster" || root.localName === "notesMaster" ? path : deck.linked(layout ?? path, layout ? "slideMaster" : "notesMaster");
    const masterRoot = master ? deck.xml(master).documentElement : null;
    const map = { ...MAP };
    const read = (el: Element | null) => el && Array.from(el.attributes, ({ name, value }) => void (map[name] = value));
    read(at(masterRoot, "clrMap"));
    if (layout && layout !== path) read(at(deck.xml(layout).documentElement, "clrMapOvr", "overrideClrMapping"));
    read(at(root, "clrMapOvr", "overrideClrMapping"));
    return { deck, path, root, layout, master, theme: themeOf(deck, master ? deck.linked(master, "theme") : null), map };
  });
}

// Colours

const PRESET: Record<string, string> = { black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", blue: "#0000ff", yellow: "#ffff00", cyan: "#00ffff", magenta: "#ff00ff", gray: "#808080", grey: "#808080", orange: "#ffa500", purple: "#800080", lime: "#00ff00", navy: "#000080", silver: "#c0c0c0", maroon: "#800000", teal: "#008080", olive: "#808000", pink: "#ffc0cb", brown: "#a52a2a", gold: "#ffd700" };
export const rgbOf = (hex: string): Rgba => [1, 3, 5].map((from) => Number.parseInt(hex.slice(from, from + 2), 16)).concat(1) as Rgba;
export const hexOf = ([red, green, blue]: Rgba) => `#${[red, green, blue].map((one) => Math.round(one).toString(16).padStart(2, "0")).join("")}`;
export const css = (color: Rgba) => (color[3] >= 1 ? hexOf(color) : `rgba(${color.slice(0, 3).map(Math.round).join(", ")}, ${Math.round(color[3] * 1000) / 1000})`);

const linear = (one: number) => (one / 255 <= 0.04045 ? one / 255 / 12.92 : ((one / 255 + 0.055) / 1.055) ** 2.4);
const gamma = (one: number) => 255 * (one <= 0.0031308 ? one * 12.92 : 1.055 * one ** (1 / 2.4) - 0.055);
export function toHsl([r, g, b]: Rgba): [number, number, number] {
  const [red, green, blue] = [r / 255, g / 255, b / 255];
  const [low, high] = [Math.min(red, green, blue), Math.max(red, green, blue)];
  const light = (low + high) / 2;
  const span = high - low;
  if (!span) return [0, 0, light];
  const hue = high === red ? ((green - blue) / span + 6) % 6 : high === green ? (blue - red) / span + 2 : (red - green) / span + 4;
  return [hue / 6, span / (1 - Math.abs(2 * light - 1)), light];
}
export function fromHsl(hue: number, saturation: number, light: number, alpha = 1): Rgba {
  const [s, l] = [Math.min(1, Math.max(0, saturation)), Math.min(1, Math.max(0, light))];
  const part = (n: number) => {
    const k = (n + (((hue % 1) + 1) % 1) * 12) % 12;
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [part(0), part(8), part(4), alpha];
}

/** `el`: a colour such as `schemeClr`, or what holds one, such as `solidFill`. `own`: the colour a shape gives its style. */
export function colorOf(el: Element | null, scene: Scene, own: Rgba | null = null): Rgba | null {
  if (!el) return null;
  if (!el.localName.endsWith("Clr") || /^(bu|fg|bg)Clr$/.test(el.localName)) return colorOf(kids(el).find((one) => one.localName.endsWith("Clr")) ?? null, scene, own);
  const value = el.getAttribute("val") ?? "";
  let color: Rgba | null = null;
  if (el.localName === "srgbClr") color = /^[0-9a-f]{6}$/i.test(value) ? rgbOf(`#${value}`) : null;
  else if (el.localName === "schemeClr") color = value === "phClr" ? (own ?? rgbOf(scene.theme.colors.accent1!)) : rgbOf(scene.theme.colors[scene.map[value] ?? value] ?? "#000000");
  else if (el.localName === "sysClr") color = rgbOf(/^[0-9a-f]{6}$/i.test(el.getAttribute("lastClr") ?? "") ? `#${el.getAttribute("lastClr")}` : value === "window" ? "#ffffff" : "#000000");
  else if (el.localName === "prstClr") color = rgbOf(PRESET[value] ?? "#808080");
  else if (el.localName === "scrgbClr") color = [...["r", "g", "b"].map((name) => gamma(num(el, name) / 100000)), 1] as Rgba;
  else if (el.localName === "hslClr") color = fromHsl(num(el, "hue") / 21600000, num(el, "sat") / 100000, num(el, "lum") / 100000);
  if (!color) return null;
  for (const change of kids(el)) {
    const by = num(change, "val", 100000) / 100000;
    const name = change.localName;
    if (name === "alpha") color[3] = by;
    else if (name === "alphaMod") color[3] *= by;
    else if (name === "alphaOff") color[3] += by;
    else if (name === "tint") color = [...color.slice(0, 3).map((one) => gamma(linear(one) * by + 1 - by)), color[3]] as Rgba;
    else if (name === "shade") color = [...color.slice(0, 3).map((one) => gamma(linear(one) * by)), color[3]] as Rgba;
    else if (/^(lum|sat|hue)(Mod|Off)?$/.test(name)) {
      const hsl = toHsl(color);
      const which = name.startsWith("hue") ? 0 : name.startsWith("sat") ? 1 : 2;
      const amount = which === 0 && !name.endsWith("Mod") ? num(change, "val") / 21600000 : by;
      hsl[which] = name.endsWith("Mod") ? hsl[which] * amount : name.endsWith("Off") ? hsl[which] + amount : amount;
      color = fromHsl(...hsl, color[3]);
    } else if (name === "inv") color = [255 - color[0], 255 - color[1], 255 - color[2], color[3]];
    else if (name === "gray") {
      const grey: number = 0.299 * color[0] + 0.587 * color[1] + 0.114 * color[2];
      color = [grey, grey, grey, color[3]];
    }
  }
  return color;
}

/** The theme's colours to choose from, each with lighter and darker ones, and how the file says them. */
export function themeColors(scene: Scene): { value: string; label: string; scheme: string; mods: readonly (readonly [string, number])[] }[] {
  const NAMES: [string, string][] = [["bg1", "Background 1"], ["tx1", "Text 1"], ["bg2", "Background 2"], ["tx2", "Text 2"], ...[1, 2, 3, 4, 5, 6].map((n): [string, string] => [`accent${n}`, `Accent ${n}`])];
  const STEPS: [string, [string, number][]][] = [["", []], [", lighter", [["lumMod", 20000], ["lumOff", 80000]]], [", light", [["lumMod", 60000], ["lumOff", 40000]]], [", dark", [["lumMod", 75000]]], [", darker", [["lumMod", 50000]]]];
  return STEPS.flatMap(([more, mods]) =>
    NAMES.map(([scheme, name]) => {
      const [hue, saturation, light] = toHsl(rgbOf(scene.theme.colors[scene.map[scheme] ?? scheme] ?? "#000000"));
      const changed = mods.reduce((now, [mod, by]) => (mod === "lumMod" ? now * (by / 100000) : now + by / 100000), light);
      return { value: mods.length ? hexOf(fromHsl(hue, saturation, changed)) : scene.theme.colors[scene.map[scheme] ?? scheme]!, label: `${name}${more}`, scheme, mods };
    }),
  );
}
/** The XML of a colour the user chose: the theme's when it is one of them, so it changes with the theme. */
export function colorXml(hex: string, scene: Scene, alpha = 1): string {
  const known = themeColors(scene).find(({ value }) => value === hex.toLowerCase());
  const more = `${known?.mods.map(([mod, by]) => `<a:${mod} val="${by}"/>`).join("") ?? ""}${alpha < 1 ? `<a:alpha val="${Math.round(alpha * 100000)}"/>` : ""}`;
  return known ? `<a:schemeClr val="${known.scheme}">${more}</a:schemeClr>` : `<a:srgbClr val="${hex.slice(1).toUpperCase()}">${more}</a:srgbClr>`;
}

// Fills, lines and shadows

export type Fill =
  | { kind: "none" }
  | { kind: "solid"; color: Rgba }
  | { kind: "gradient"; stops: { at: number; color: Rgba }[]; /** Degrees, clockwise from the left. Null: from the middle. */ angle: number | null }
  | { kind: "picture"; url: string | null; path: string | null; crop: [number, number, number, number]; tile: boolean; alpha: number };
export interface Line {
  fill: Fill;
  width: number;
  dash: string;
  head: string;
  tail: string;
}
export interface Shadow {
  x: number;
  y: number;
  blur: number;
  color: Rgba;
}
export const NONE: Fill = { kind: "none" };

/** Null when `holder`, such as a `spPr`, says nothing about its fill. */
export function fillIn(holder: Element | null, scene: Scene, own: Rgba | null = null, from = scene.path): Fill | null {
  for (const el of kids(holder)) {
    const fill = fillOf(el, scene, own, from);
    if (fill) return fill;
  }
  return null;
}
export function fillOf(el: Element, scene: Scene, own: Rgba | null = null, from = scene.path): Fill | null {
  if (el.localName === "noFill") return NONE;
  if (el.localName === "solidFill") {
    const color = colorOf(el, scene, own);
    return color ? { kind: "solid", color } : NONE;
  }
  if (el.localName === "gradFill") {
    const stops = all(at(el, "gsLst"), "gs").map((gs) => ({ at: num(gs, "pos") / 100000, color: colorOf(gs, scene, own) ?? ([0, 0, 0, 1] as Rgba) })).sort((a, b) => a.at - b.at);
    return stops.length ? { kind: "gradient", stops, angle: at(el, "path") ? null : num(at(el, "lin"), "ang") / 60000 } : NONE;
  }
  if (el.localName === "pattFill") {
    // A pattern is shown as the colour it has from afar.
    const [front, back] = [colorOf(at(el, "fgClr"), scene, own) ?? [0, 0, 0, 1], colorOf(at(el, "bgClr"), scene, own) ?? [255, 255, 255, 1]] as [Rgba, Rgba];
    const share = Math.min(1, (Number(/^pct(\d+)$/.exec(el.getAttribute("prst") ?? "")?.[1]) || 35) / 100);
    return { kind: "solid", color: front.map((one, i) => one * share + back[i]! * (1 - share)) as Rgba };
  }
  if (el.localName === "blipFill") {
    const blip = at(el, "blip");
    const rel = scene.deck.relOf(from, blip?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "embed") ?? null);
    const path = rel && !rel.external && scene.deck.has(rel.target) ? rel.target : null;
    const rect = at(el, "srcRect");
    return { kind: "picture", url: path ? scene.deck.imageUrl(path) : null, path, crop: ["l", "t", "r", "b"].map((side) => num(rect, side) / 100000) as [number, number, number, number], tile: at(el, "tile") !== null, alpha: num(at(blip, "alphaModFix"), "amt", 100000) / 100000 };
  }
  return null;
}
/** `style`: such as a `fillRef`, which names a fill of the theme and the colour to use in it. */
export function fillOfStyle(style: Element | null, scene: Scene): Fill | null {
  const index = num(style, "idx");
  if (!style || !index) return style ? NONE : null;
  const el = index >= 1001 ? scene.theme.backgrounds[index - 1001] : scene.theme.fills[index - 1];
  const theme = scene.master ? scene.deck.linked(scene.master, "theme") : null;
  return el ? fillOf(el, scene, colorOf(style, scene), theme ?? scene.path) : NONE;
}

/** `sources`: `a:ln` elements, the nearest first. Each says only what is different from the next. */
export function lineOf(sources: readonly (Element | null)[], style: Element | null, scene: Scene): Line | null {
  const own = colorOf(style, scene);
  const themed = style && num(style, "idx") ? (scene.theme.lines[num(style, "idx") - 1] ?? null) : null;
  const lines = [...sources, themed].filter((el): el is Element => el !== null);
  let fill: Fill | null = null;
  for (const el of lines) if ((fill = fillIn(el, scene, el === themed ? own : null))) break;
  if (!fill || fill.kind === "none") return null;
  const width = lines.find((el) => el.hasAttribute("w"));
  const find = (name: string, attribute: string, otherwise: string) => lines.map((el) => at(el, name)).find(Boolean)?.getAttribute(attribute) ?? otherwise;
  return { fill, width: num(width, "w", 9525) / 9525, dash: find("prstDash", "val", "solid"), head: find("headEnd", "type", "none"), tail: find("tailEnd", "type", "none") };
}
/** For `stroke-dasharray`, in widths of the line. */
export const DASHES: Record<string, readonly number[]> = { dot: [1, 3], sysDot: [1, 1], dash: [4, 3], sysDash: [3, 1], lgDash: [8, 3], dashDot: [4, 3, 1, 3], sysDashDot: [3, 1, 1, 1], lgDashDot: [8, 3, 1, 3], lgDashDotDot: [8, 3, 1, 3, 1, 3], sysDashDotDot: [3, 1, 1, 1, 1, 1] };

export function shadowOf(holders: readonly (Element | null)[], style: Element | null, scene: Scene): Shadow | null {
  const list = holders.map((holder) => at(holder, "effectLst")).find(Boolean) ?? at(style && num(style, "idx") ? (scene.theme.effects[num(style, "idx") - 1] ?? null) : null, "effectLst");
  const el = at(list, "outerShdw");
  if (!el) return null;
  const [angle, far] = [(num(el, "dir") / 60000 / 180) * Math.PI, num(el, "dist") / 9525];
  return { x: Math.cos(angle) * far, y: Math.sin(angle) * far, blur: num(el, "blurRad") / 9525, color: colorOf(el, scene, colorOf(style, scene)) ?? [0, 0, 0, 0.4] };
}

/** What is behind all: of the slide, its layout or its master. */
export function backgroundOf(scene: Scene): Fill {
  for (const path of [scene.path, scene.layout, scene.master]) {
    const bg = path ? at(scene.deck.xml(path).documentElement, "cSld", "bg") : null;
    if (!bg) continue;
    const fill = at(bg, "bgPr") ? fillIn(at(bg, "bgPr"), scene, null, path!) : fillOfStyle(at(bg, "bgRef"), scene);
    if (fill) return fill;
  }
  return { kind: "solid", color: rgbOf(scene.theme.colors[scene.map.bg1!] ?? "#ffffff") };
}

// Placeholders: the texts and pictures a layout has a place for

export const placeholderOf = (shape: Element): Element | null => kids(shape).filter(({ localName }) => localName.startsWith("nv")).map((nv) => at(nv, "nvPr", "ph"))[0] ?? null;
export const typeOfPlaceholder = (ph: Element) => ph.getAttribute("type") ?? "obj";
const KIN: Record<string, string> = { ctrTitle: "title", title: "title", dt: "dt", ftr: "ftr", sldNum: "sldNum", hdr: "hdr", sldImg: "sldImg" };
/** Masters have one title and one body. */
export const kinOf = (ph: Element) => KIN[typeOfPlaceholder(ph)] ?? "body";
const placeholdersOf = (scene: Scene, path: string) => scene.deck.memo("placeholders", path, () => deep(scene.deck.xml(path), "ph").map((ph) => ({ ph, shape: ph.parentElement!.parentElement!.parentElement! })));

/** The same place in the layout and in the master, the nearest first. */
export function ancestorsOf(shape: Element, scene: Scene): Element[] {
  const ph = placeholderOf(shape);
  if (!ph) return [];
  const out: Element[] = [];
  const index = ph.getAttribute("idx") ?? "0";
  if (scene.layout && scene.layout !== scene.path) {
    const list = placeholdersOf(scene, scene.layout);
    const kin = kinOf(ph);
    const found = kin === "body"
      ? (list.find((one) => (one.ph.getAttribute("idx") ?? "0") === index && kinOf(one.ph) === "body") ?? (ph.hasAttribute("idx") ? undefined : list.find((one) => typeOfPlaceholder(one.ph) === typeOfPlaceholder(ph))))
      : list.find((one) => kinOf(one.ph) === kin);
    if (found) out.push(found.shape);
  }
  if (scene.master && scene.master !== scene.path) {
    const kin = kinOf(out[0] ? placeholderOf(out[0])! : ph);
    const found = placeholdersOf(scene, scene.master).find((one) => kinOf(one.ph) === kin);
    if (found) out.push(found.shape);
  }
  return out;
}
export const showsMaster = (scene: Scene) => flag(scene.root, "showMasterSp", true) && (!scene.layout || scene.layout === scene.path || flag(scene.deck.xml(scene.layout).documentElement, "showMasterSp", true));
