// The look of a shape and of its text, to give it to others.
import type { Scene } from "./scene";
import type { Node } from "./shapes";
import { setAlign, setBold, setColor, setFont, setHighlight, setItalic, setSize, setStrike, setUnderline, type TextChange, type TextState } from "./text-change";
import { A, at, FILL_NAMES, kids, need, put, strip } from "./xml";

const EFFECTS = ["effectLst", "effectDag"];
export interface Look {
  shape: { kind: Node["kind"]; fill: Element | null; line: Element | null; effects: Element | null; style: Element | null } | null;
  text: TextState | null;
}

const copy = (el: Element | null | undefined) => (el?.cloneNode(true) as Element | undefined) ?? null;
export function lookFrom({ el, kind }: Node): NonNullable<Look["shape"]> {
  const spPr = at(el, "spPr");
  const one = (names: readonly string[]) => copy(kids(spPr).find(({ localName }) => names.includes(localName)));
  return { kind, fill: one(FILL_NAMES), line: one(["ln"]), effects: one(EFFECTS), style: copy(at(el, "style")) };
}

/** What isn't said in the one goes from the other, too. A line has no fill, and the picture is that of a picture. */
export function giveLook({ el, kind }: Node, look: NonNullable<Look["shape"]>) {
  const spPr = need(el, el.namespaceURI!, "spPr");
  const swap = (parent: Element, names: readonly string[], next: Element | null) => {
    strip(parent, ...names);
    const own = copy(next);
    if (own) put(parent, own);
  };
  // The ends of a line stay: an arrow is no part of its look.
  const ends = kind === "line" ? ["headEnd", "tailEnd"].map((name) => copy(at(spPr, "ln", name))) : [];
  swap(spPr, ["ln"], look.line);
  const ln = at(spPr, "ln");
  if (ln) strip(ln, "headEnd", "tailEnd");
  for (const end of ends) if (end) put(need(spPr, A, "ln"), end);
  swap(spPr, EFFECTS, look.effects);
  const paints = kind === "shape" && look.kind === "shape";
  // A picture as a fill is a part of its own slide.
  if (paints && look.fill?.localName !== "blipFill") swap(spPr, FILL_NAMES, look.fill);
  if (paints || kind === look.kind || look.style) swap(el, ["style"], look.style);
}

/** What several texts don't have in common is left as it is. */
export function textLook(state: TextState, scene: Scene): TextChange {
  const { major, minor } = scene.theme;
  const { size, font, color, align } = state;
  const runs = [
    setBold(state.bold), setItalic(state.italic), setUnderline(state.underline), setStrike(state.strike), setHighlight(state.highlight),
    size !== null && setSize(size), font !== null && setFont(font === minor ? "+mn-lt" : font === major ? "+mj-lt" : font), color !== null && setColor(color, scene),
  ].filter((change) => change !== false);
  return { run: (el) => runs.forEach(({ run }) => run?.(el)), ...(align ? { paragraph: setAlign(align).paragraph! } : {}) };
}
