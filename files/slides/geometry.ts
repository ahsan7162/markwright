// The shapes of PowerPoint as SVG paths. The names and the numbers people can change (`adj`) are those of the standard.
import { all, at, flag, kids, num } from "./xml";

export interface Geometry {
  d: string;
  /** Lines on top that aren't filled, such as the edges of a cube. */
  lines?: string;
  /** Where the text goes. The whole shape without it. */
  text?: [left: number, top: number, right: number, bottom: number];
  /** A line, which has no inside. */
  open?: boolean;
  /** Markwright doesn't know this shape. */
  unknown?: boolean;
}
type Adjust = (name: string, otherwise: number) => number;
type Draw = (w: number, h: number, a: Adjust) => Geometry;

const n = (value: number) => Math.round(value * 100) / 100;
const poly = (...points: [number, number][]) => `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}Z`;
const oval = (cx: number, cy: number, rx: number, ry: number) => `M${n(cx - rx)} ${n(cy)}A${n(rx)} ${n(ry)} 0 1 1 ${n(cx + rx)} ${n(cy)}A${n(rx)} ${n(ry)} 0 1 1 ${n(cx - rx)} ${n(cy)}Z`;
/** Degrees from the right, clockwise, as the standard has them. */
const on = (w: number, h: number, degrees: number, share = 1): [number, number] => {
  const angle = (degrees / 180) * Math.PI;
  const t = Math.atan2((w / 2) * Math.sin(angle), (h / 2) * Math.cos(angle));
  return [w / 2 + (w / 2) * share * Math.cos(t), h / 2 + (h / 2) * share * Math.sin(t)];
};
const arc = (w: number, h: number, from: number, to: number, share = 1, back = false) => {
  const sweep = (((to - from) % 360) + 360) % 360;
  const [x, y] = on(w, h, back ? from : to, share);
  return `A${n((w / 2) * share)} ${n((h / 2) * share)} 0 ${sweep > 180 ? 1 : 0} ${back ? 0 : 1} ${n(x)} ${n(y)}`;
};
const star = (points: number, share: number): Draw => (w, h, a) => {
  const inner = Math.min(0.5, a("adj", share) / 100000);
  return { d: poly(...Array.from({ length: points * 2 }, (_, i): [number, number] => {
    const angle = (i / points) * Math.PI - Math.PI / 2;
    const r = i % 2 ? inner : 0.5;
    return [w * (0.5 + r * Math.cos(angle)), h * (0.5 + r * Math.sin(angle))];
  })), text: [w * 0.25, h * 0.25, w * 0.75, h * 0.75] };
};
/** Each corner: round, cut off, or as it is. */
const corners = (w: number, h: number, sizes: readonly number[], cut = false) => {
  const [a = 0, b = 0, c = 0, d = 0] = sizes;
  const turn = (r: number, x: number, y: number) => (r ? (cut ? `L${n(x)} ${n(y)}` : `A${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y)}`) : "");
  return `M${n(a)} 0H${n(w - b)}${turn(b, w, b)}V${n(h - c)}${turn(c, w - c, h)}H${n(d)}${turn(d, 0, h - d)}V${n(a)}${turn(a, a, 0)}Z`;
};
const least = Math.min;
const share = (a: Adjust, name: string, otherwise: number, most = 100000) => Math.max(0, least(most, a(name, otherwise))) / 100000;
const arrow = (w: number, h: number, a: Adjust): { neck: number; head: number } => ({ neck: share(a, "adj1", 50000), head: least(w, (least(w, h) * a("adj2", 50000)) / 100000) });
const turned = (draw: Draw, turn: (x: number, y: number, w: number, h: number) => [number, number], swap = false): Draw => (w, h, a) => {
  // Only for shapes made of straight lines.
  const { d } = swap ? draw(h, w, a) : draw(w, h, a);
  return { d: d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x: string, y: string) => turn(Number(x), Number(y), w, h).map(n).join(" ")) };
};
const rightArrow: Draw = (w, h, a) => {
  const { neck, head } = arrow(w, h, a);
  const [top, bottom] = [(h * (1 - neck)) / 2, (h * (1 + neck)) / 2];
  return { d: poly([0, top], [w - head, top], [w - head, 0], [w, h / 2], [w - head, h], [w - head, bottom], [0, bottom]), text: [0, top, w - head / 2, bottom] };
};
const doubleArrow: Draw = (w, h, a) => {
  const { neck } = arrow(w, h, a);
  const head = least(w / 2, (least(w, h) * a("adj2", 50000)) / 100000);
  const [top, bottom] = [(h * (1 - neck)) / 2, (h * (1 + neck)) / 2];
  return { d: poly([0, h / 2], [head, 0], [head, top], [w - head, top], [w - head, 0], [w, h / 2], [w - head, h], [w - head, bottom], [head, bottom], [head, h]) };
};
/** A box with a tip that leaves it at the side nearest to where it points. */
const callout = (round: (w: number, h: number, a: Adjust) => number): Draw => (w, h, a) => {
  const r = round(w, h, a);
  const [x, y] = [w / 2 + (w * a("adj1", -20833)) / 100000, h / 2 + (h * a("adj2", 62500)) / 100000];
  const flat = Math.abs(x - w / 2) * h > Math.abs(y - h / 2) * w;
  const side = flat ? (x < w / 2 ? "left" : "right") : y < h / 2 ? "top" : "bottom";
  const [from, to] = (flat ? y < h / 2 : x < w / 2) ? [1 / 6, 5 / 12] : [7 / 12, 5 / 6];
  const tip = `L${n(x)} ${n(y)}L`;
  const turn = (px: number, py: number) => (r ? `A${n(r)} ${n(r)} 0 0 1 ${n(px)} ${n(py)}` : "");
  return {
    d: `M${n(r)} 0${side === "top" ? `H${n(w * from)}${tip}${n(w * to)} 0` : ""}H${n(w - r)}${turn(w, r)}${side === "right" ? `V${n(h * from)}${tip}${n(w)} ${n(h * to)}` : ""}V${n(h - r)}${turn(w - r, h)}${side === "bottom" ? `H${n(w * to)}${tip}${n(w * from)} ${n(h)}` : ""}H${n(r)}${turn(0, h - r)}${side === "left" ? `V${n(h * to)}${tip}0 ${n(h * from)}` : ""}V${n(r)}${turn(r, 0)}Z`,
    text: [0, 0, w, h],
  };
};
const rect: Draw = (w, h) => ({ d: `M0 0H${n(w)}V${n(h)}H0Z` });
const ellipse: Draw = (w, h) => ({ d: oval(w / 2, h / 2, w / 2, h / 2), text: [w * 0.1464, h * 0.1464, w * 0.8536, h * 0.8536] });
const roundRect: Draw = (w, h, a) => {
  const r = least(w, h) * share(a, "adj", 16667, 50000);
  return { d: corners(w, h, [r, r, r, r]), text: [r * 0.29, r * 0.29, w - r * 0.29, h - r * 0.29] };
};
const diamond: Draw = (w, h) => ({ d: poly([w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]), text: [w / 4, h / 4, w * 0.75, h * 0.75] });
const parallelogram: Draw = (w, h, a) => {
  const x = least(w, (least(w, h) * a("adj", 25000)) / 100000);
  return { d: poly([x, 0], [w, 0], [w - x, h], [0, h]), text: [x / 2, h * 0.1, w - x / 2, h * 0.9] };
};
const hexagon: Draw = (w, h, a) => {
  const x = least(w / 2, (least(w, h) * a("adj", 25000)) / 100000);
  return { d: poly([x, 0], [w - x, 0], [w, h / 2], [w - x, h], [x, h], [0, h / 2]), text: [x * 0.7, h * 0.12, w - x * 0.7, h * 0.88] };
};
const trapezoid: Draw = (w, h, a) => {
  const x = least(w / 2, (least(w, h) * a("adj", 25000)) / 100000);
  return { d: poly([x, 0], [w - x, 0], [w, h], [0, h]), text: [x * 0.7, h * 0.2, w - x * 0.7, h] };
};
const can: Draw = (w, h, a) => {
  const y = (least(w, h) * a("adj", 25000)) / 200000;
  return { d: `M0 ${n(y)}A${n(w / 2)} ${n(y)} 0 0 1 ${n(w)} ${n(y)}V${n(h - y)}A${n(w / 2)} ${n(y)} 0 0 1 0 ${n(h - y)}Z`, lines: `M0 ${n(y)}A${n(w / 2)} ${n(y)} 0 0 0 ${n(w)} ${n(y)}`, text: [0, y * 2, w, h - y] };
};
const line: Draw = (w, h) => ({ d: `M0 0L${n(w)} ${n(h)}`, open: true });
const bent: Draw = (w, h, a) => {
  const x = (w * a("adj1", 50000)) / 100000;
  return { d: `M0 0H${n(x)}V${n(h)}H${n(w)}`, open: true };
};
const curved: Draw = (w, h, a) => {
  const x = (w * a("adj1", 50000)) / 100000;
  return { d: `M0 0C${n(x / 2)} 0 ${n(x)} ${n(h / 4)} ${n(x)} ${n(h / 2)}C${n(x)} ${n(h * 0.75)} ${n((w + x) / 2)} ${n(h)} ${n(w)} ${n(h)}`, open: true };
};
const brace = (w: number, h: number, a: Adjust, right: boolean) => {
  const r = least(h / 4, (least(w, h) * a("adj1", 8333)) / 100000);
  const y = (h * a("adj2", 50000)) / 100000;
  const x = (at: number) => n(right ? at : w - at);
  const sweep = right ? 1 : 0;
  const half = w / 2;
  return { d: `M${x(0)} 0A${n(half)} ${n(r)} 0 0 ${sweep} ${x(half)} ${n(r)}V${n(y - r)}A${n(half)} ${n(r)} 0 0 ${1 - sweep} ${x(w)} ${n(y)}A${n(half)} ${n(r)} 0 0 ${1 - sweep} ${x(half)} ${n(y + r)}V${n(h - r)}A${n(half)} ${n(r)} 0 0 ${sweep} ${x(0)} ${n(h)}`, open: true };
};
const bracket = (w: number, h: number, a: Adjust, right: boolean) => {
  const r = least(h / 2, (least(w, h) * a("adj", 8333)) / 100000);
  const x = (at: number) => n(right ? at : w - at);
  return { d: `M${x(0)} 0A${n(w)} ${n(r)} 0 0 ${right ? 1 : 0} ${x(w)} ${n(r)}V${n(h - r)}A${n(w)} ${n(r)} 0 0 ${right ? 1 : 0} ${x(0)} ${n(h)}`, open: true };
};

const SHAPES: Record<string, Draw> = {
  rect, ellipse, roundRect, diamond, parallelogram, hexagon, trapezoid, can, rightArrow, line,
  round1Rect: (w, h, a) => ({ d: corners(w, h, [0, least(w, h) * share(a, "adj", 16667, 50000)]) }),
  round2SameRect: (w, h, a) => { const [r, s] = [least(w, h) * share(a, "adj1", 16667, 50000), least(w, h) * share(a, "adj2", 0, 50000)]; return { d: corners(w, h, [r, r, s, s]) }; },
  round2DiagRect: (w, h, a) => { const [r, s] = [least(w, h) * share(a, "adj1", 16667, 50000), least(w, h) * share(a, "adj2", 0, 50000)]; return { d: corners(w, h, [r, s, r, s]) }; },
  snip1Rect: (w, h, a) => ({ d: corners(w, h, [0, least(w, h) * share(a, "adj", 16667, 50000)], true) }),
  snip2SameRect: (w, h, a) => { const [r, s] = [least(w, h) * share(a, "adj1", 16667, 50000), least(w, h) * share(a, "adj2", 0, 50000)]; return { d: corners(w, h, [r, r, s, s], true) }; },
  snip2DiagRect: (w, h, a) => { const [r, s] = [least(w, h) * share(a, "adj1", 0, 50000), least(w, h) * share(a, "adj2", 16667, 50000)]; return { d: corners(w, h, [r, s, r, s], true) }; },
  octagon: (w, h, a) => { const r = least(w, h) * share(a, "adj", 29289, 50000); return { d: corners(w, h, [r, r, r, r], true), text: [r / 2, r / 2, w - r / 2, h - r / 2] }; },
  plaque: (w, h, a) => { const r = least(w, h) * share(a, "adj", 16667, 50000); return { d: `M0 ${n(r)}A${n(r)} ${n(r)} 0 0 0 ${n(r)} 0H${n(w - r)}A${n(r)} ${n(r)} 0 0 0 ${n(w)} ${n(r)}V${n(h - r)}A${n(r)} ${n(r)} 0 0 0 ${n(w - r)} ${n(h)}H${n(r)}A${n(r)} ${n(r)} 0 0 0 0 ${n(h - r)}Z`, text: [r * 0.7, r * 0.7, w - r * 0.7, h - r * 0.7] }; },
  triangle: (w, h, a) => { const x = w * share(a, "adj", 50000); return { d: poly([x, 0], [w, h], [0, h]), text: [x / 2, h / 2, (w + x) / 2, h] }; },
  rtTriangle: (w, h) => ({ d: poly([0, 0], [w, h], [0, h]), text: [w * 0.08, h * 0.58, w * 0.58, h * 0.92] }),
  pentagon: (w, h) => ({ d: poly([w / 2, 0], [w, h * 0.382], [w * 0.809, h], [w * 0.191, h], [0, h * 0.382]), text: [w * 0.19, h * 0.2, w * 0.81, h] }),
  heptagon: (w, h) => ({ d: poly([w / 2, 0], [w * 0.9, h * 0.2], [w, h * 0.643], [w * 0.723, h], [w * 0.277, h], [0, h * 0.643], [w * 0.1, h * 0.2]), text: [w * 0.15, h * 0.15, w * 0.85, h * 0.85] }),
  plus: (w, h, a) => { const x = least(w, h) * share(a, "adj", 25000, 50000); return { d: poly([x, 0], [w - x, 0], [w - x, x], [w, x], [w, h - x], [w - x, h - x], [w - x, h], [x, h], [x, h - x], [0, h - x], [0, x], [x, x]), text: [0, x, w, h - x] }; },
  star4: star(4, 12500), star5: star(5, 19098), star6: star(6, 28868), star7: star(7, 34601), star8: star(8, 37500), star10: star(10, 42533), star12: star(12, 37500), star16: star(16, 37500), star24: star(24, 37500), star32: star(32, 37500),
  leftArrow: turned(rightArrow, (x, y, w) => [w - x, y]),
  upArrow: turned(rightArrow, (x, y, _w, h) => [y, h - x], true),
  downArrow: turned(rightArrow, (x, y) => [y, x], true),
  leftRightArrow: doubleArrow,
  upDownArrow: turned(doubleArrow, (x, y) => [y, x], true),
  notchedRightArrow: (w, h, a) => { const { neck, head } = arrow(w, h, a); const [top, bottom] = [(h * (1 - neck)) / 2, (h * (1 + neck)) / 2]; const notch = (head * neck) / 2 / 0.5 / 2; return { d: poly([0, top], [w - head, top], [w - head, 0], [w, h / 2], [w - head, h], [w - head, bottom], [0, bottom], [notch, h / 2]) }; },
  bentUpArrow: (w, h, a) => { const s = least(w, h); const [t, x, head] = [(s * a("adj1", 25000)) / 100000, (s * a("adj2", 25000)) / 100000, (s * a("adj3", 25000)) / 100000]; const mid = w - x; return { d: poly([0, h - t], [mid - t / 2, h - t], [mid - t / 2, head], [w - 2 * x, head], [mid, 0], [w, head], [mid + t / 2, head], [mid + t / 2, h], [0, h]) }; },
  chevron: (w, h, a) => { const x = least(w, (least(w, h) * a("adj", 50000)) / 100000); return { d: poly([0, 0], [w - x, 0], [w, h / 2], [w - x, h], [0, h], [x, h / 2]), text: [least(x, w - x), 0, Math.max(x, w - x), h] }; },
  homePlate: (w, h, a) => { const x = least(w, (least(w, h) * a("adj", 50000)) / 100000); return { d: poly([0, 0], [w - x, 0], [w, h / 2], [w - x, h], [0, h]), text: [0, 0, w - x / 2, h] }; },
  wedgeRectCallout: callout(() => 0),
  wedgeRoundRectCallout: callout((w, h, a) => least(w, h) * share(a, "adj3", 16667, 50000)),
  wedgeEllipseCallout: (w, h, a) => { const tip: [number, number] = [w / 2 + (w * a("adj1", -20833)) / 100000, h / 2 + (h * a("adj2", 62500)) / 100000]; const angle = (Math.atan2((tip[1] - h / 2) * w, (tip[0] - w / 2) * h) / Math.PI) * 180; const [from, to] = [angle + 11, angle - 11].map((one) => { const t = (one / 180) * Math.PI; return [w / 2 + (w / 2) * Math.cos(t), h / 2 + (h / 2) * Math.sin(t)] as [number, number]; }) as [[number, number], [number, number]]; return { d: `M${from.map(n).join(" ")}A${n(w / 2)} ${n(h / 2)} 0 1 1 ${to.map(n).join(" ")}L${tip.map(n).join(" ")}Z`, text: [w * 0.1464, h * 0.1464, w * 0.8536, h * 0.8536] }; },
  cloud: (w, h) => { const p = (x: number, y: number) => `${n(x * w)} ${n(y * h)}`; const r = (x: number, y: number) => `A${n(x * w)} ${n(y * h)} 0 0 1 `; return { d: `M${p(0.09, 0.35)}${r(0.156, 0.21)}${p(0.324, 0.115)}${r(0.12, 0.16)}${p(0.52, 0.075)}${r(0.1, 0.13)}${p(0.69, 0.06)}${r(0.125, 0.165)}${p(0.89, 0.21)}${r(0.115, 0.15)}${p(0.965, 0.42)}${r(0.155, 0.205)}${p(0.865, 0.7)}${r(0.137, 0.18)}${p(0.66, 0.83)}${r(0.155, 0.205)}${p(0.385, 0.885)}${r(0.18, 0.235)}${p(0.135, 0.81)}${r(0.105, 0.14)}${p(0.05, 0.57)}${r(0.09, 0.12)}${p(0.09, 0.35)}Z`, text: [w * 0.14, h * 0.16, w * 0.79, h * 0.8] }; },
  heart: (w, h) => ({ d: `M${n(w / 2)} ${n(h / 4)}C${n(w * 0.71)} ${n(-h / 3)} ${n(w * 1.53)} ${n(h / 4)} ${n(w / 2)} ${n(h)}C${n(-w * 0.53)} ${n(h / 4)} ${n(w * 0.29)} ${n(-h / 3)} ${n(w / 2)} ${n(h / 4)}Z`, text: [w * 0.17, h * 0.25, w * 0.83, h * 0.67] }),
  lightningBolt: (w, h) => ({ d: poly(...([[8472, 0], [12860, 6080], [11050, 6797], [16577, 12007], [14767, 12877], [21600, 21600], [10012, 14915], [12222, 13987], [5022, 9705], [7602, 8382], [0, 3890]] as [number, number][]).map(([x, y]): [number, number] => [(x / 21600) * w, (y / 21600) * h])) }),
  sun: (w, h) => ({ d: `${oval(w / 2, h / 2, w / 4, h / 4)}${Array.from({ length: 8 }, (_, i) => { const at = (angle: number, r: number): [number, number] => [w / 2 + w * r * Math.cos(angle), h / 2 + h * r * Math.sin(angle)]; const angle = (i * Math.PI) / 4; return poly(at(angle - 0.21, 0.31), at(angle, 0.5), at(angle + 0.21, 0.31)); }).join("")}`, text: [w * 0.32, h * 0.32, w * 0.68, h * 0.68] }),
  moon: (w, h, a) => { const x = w * share(a, "adj", 50000, 87500); return { d: `M${n(w)} 0A${n(w)} ${n(h / 2)} 0 0 0 ${n(w)} ${n(h)}A${n(w - x)} ${n(h / 2)} 0 0 1 ${n(w)} 0Z` }; },
  donut: (w, h, a) => { const r = least(w, h) * share(a, "adj", 25000, 50000); return { d: `${oval(w / 2, h / 2, w / 2, h / 2)}${oval(w / 2, h / 2, Math.max(0, w / 2 - r), Math.max(0, h / 2 - r))}`, text: ellipse(w, h, a).text! }; },
  noSmoking: (w, h, a) => { const r = least(w, h) * share(a, "adj", 18750, 50000); const [x, y] = [Math.max(1, w / 2 - r), Math.max(1, h / 2 - r)]; const t = r / least(w, h); const part = (from: number) => { const p = (angle: number): [number, number] => [w / 2 + x * Math.cos(angle), h / 2 + y * Math.sin(angle)]; const [one, two] = [p(from + 0.2 + t), p(from + Math.PI - 0.2 - t)]; return `M${one.map(n).join(" ")}A${n(x)} ${n(y)} 0 0 1 ${two.map(n).join(" ")}Z`; }; return { d: `${oval(w / 2, h / 2, w / 2, h / 2)}${part(Math.PI / 4)}${part(-Math.PI * 0.75)}` }; },
  blockArc: (w, h, a) => { const [from, to] = [a("adj1", 10800000) / 60000, a("adj2", 0) / 60000]; const inner = Math.max(0, 1 - 2 * share(a, "adj3", 25000, 50000)); const [start, end] = [on(w, h, from), on(w, h, to, inner)]; return { d: `M${start.map(n).join(" ")}${arc(w, h, from, to)}L${end.map(n).join(" ")}${arc(w, h, from, to, inner, true)}Z` }; },
  pie: (w, h, a) => { const [from, to] = [a("adj1", 0) / 60000, a("adj2", 16200000) / 60000]; return { d: `M${on(w, h, from).map(n).join(" ")}${arc(w, h, from, to)}L${n(w / 2)} ${n(h / 2)}Z` }; },
  chord: (w, h, a) => { const [from, to] = [a("adj1", 2700000) / 60000, a("adj2", 16200000) / 60000]; return { d: `M${on(w, h, from).map(n).join(" ")}${arc(w, h, from, to)}Z` }; },
  arc: (w, h, a) => { const [from, to] = [a("adj1", 16200000) / 60000, a("adj2", 0) / 60000]; return { d: `M${on(w, h, from).map(n).join(" ")}${arc(w, h, from, to)}`, open: true }; },
  teardrop: (w, h) => ({ d: `M0 ${n(h / 2)}A${n(w / 2)} ${n(h / 2)} 0 0 1 ${n(w / 2)} 0Q${n(w * 0.75)} 0 ${n(w)} 0Q${n(w)} ${n(h / 4)} ${n(w)} ${n(h / 2)}A${n(w / 2)} ${n(h / 2)} 0 0 1 0 ${n(h / 2)}Z`, text: [w * 0.1464, h * 0.1464, w * 0.8536, h * 0.8536] }),
  cube: (w, h, a) => { const y = least(w, h) * share(a, "adj", 25000); return { d: poly([0, y], [y, 0], [w, 0], [w, h - y], [w - y, h], [0, h]), lines: `M0 ${n(y)}H${n(w - y)}V${n(h)}M${n(w - y)} ${n(y)}L${n(w)} 0`, text: [0, y, w - y, h] }; },
  foldedCorner: (w, h, a) => { const r = least(w, h) * share(a, "adj", 16667, 50000); return { d: poly([0, 0], [w, 0], [w, h - r], [w - r, h], [0, h]), lines: `M${n(w - r)} ${n(h)}L${n(w - r * 0.8)} ${n(h - r * 0.8)}L${n(w)} ${n(h - r)}`, text: [0, 0, w, h - r] }; },
  bevel: (w, h, a) => { const r = least(w, h) * share(a, "adj", 12500, 50000); return { d: `M0 0H${n(w)}V${n(h)}H0Z`, lines: `M${n(r)} ${n(r)}H${n(w - r)}V${n(h - r)}H${n(r)}ZM0 0L${n(r)} ${n(r)}M${n(w)} 0L${n(w - r)} ${n(r)}M${n(w)} ${n(h)}L${n(w - r)} ${n(h - r)}M0 ${n(h)}L${n(r)} ${n(h - r)}`, text: [r, r, w - r, h - r] }; },
  frame: (w, h, a) => { const r = least(w, h) * share(a, "adj1", 12500, 50000); return { d: `M0 0H${n(w)}V${n(h)}H0ZM${n(r)} ${n(r)}H${n(w - r)}V${n(h - r)}H${n(r)}Z`, text: [r, r, w - r, h - r] }; },
  halfFrame: (w, h) => { const r = least(w, h) / 3; return { d: poly([0, 0], [w, 0], [w - (r * w) / h, r], [r, r], [r, h - (r * h) / w], [0, h]) }; },
  corner: (w, h, a) => { const s = least(w, h); const [y, x] = [(s * a("adj1", 50000)) / 100000, (s * a("adj2", 50000)) / 100000]; return { d: poly([0, 0], [x, 0], [x, h - y], [w, h - y], [w, h], [0, h]), text: [0, h - y, w, h] }; },
  smileyFace: (w, h) => ({ d: oval(w / 2, h / 2, w / 2, h / 2), lines: `${oval(w * 0.35, h * 0.35, w * 0.05, h * 0.05)}${oval(w * 0.65, h * 0.35, w * 0.05, h * 0.05)}M${n(w * 0.23)} ${n(h * 0.72)}Q${n(w / 2)} ${n(h * 0.9)} ${n(w * 0.77)} ${n(h * 0.72)}` }),
  mathPlus: (w, h, a) => { const t = (least(w, h) * a("adj1", 23520)) / 200000; const [x, y] = [w * 0.1325, h * 0.1325]; const [cx, cy] = [w / 2, h / 2]; return { d: poly([x, cy - t], [cx - t, cy - t], [cx - t, y], [cx + t, y], [cx + t, cy - t], [w - x, cy - t], [w - x, cy + t], [cx + t, cy + t], [cx + t, h - y], [cx - t, h - y], [cx - t, cy + t], [x, cy + t]) }; },
  mathMinus: (w, h, a) => { const t = (h * a("adj1", 23520)) / 200000; return { d: `M${n(w * 0.1325)} ${n(h / 2 - t)}H${n(w * 0.8675)}V${n(h / 2 + t)}H${n(w * 0.1325)}Z` }; },
  mathMultiply: (w, h, a) => { const s = least(w, h); const t = (s * a("adj1", 23520)) / 200000 / Math.SQRT2; const r = s * 0.26; const [x, y] = [w / 2, h / 2]; return { d: poly([x - r - t, y - r + t], [x - r + t, y - r - t], [x, y - 2 * t], [x + r - t, y - r - t], [x + r + t, y - r + t], [x + 2 * t, y], [x + r + t, y + r - t], [x + r - t, y + r + t], [x, y + 2 * t], [x - r + t, y + r + t], [x - r - t, y + r - t], [x - 2 * t, y]) }; },
  mathEqual: (w, h, a) => { const [t, gap] = [(h * a("adj1", 23520)) / 100000, (h * a("adj2", 11760)) / 200000]; const x = w * 0.1325; return { d: `M${n(x)} ${n(h / 2 - gap - t)}H${n(w - x)}V${n(h / 2 - gap)}H${n(x)}ZM${n(x)} ${n(h / 2 + gap)}H${n(w - x)}V${n(h / 2 + gap + t)}H${n(x)}Z` }; },
  bracketPair: (w, h, a) => { const r = least(w, h) * share(a, "adj", 16667, 50000); return { d: `M${n(r)} 0A${n(r)} ${n(r)} 0 0 0 0 ${n(r)}V${n(h - r)}A${n(r)} ${n(r)} 0 0 0 ${n(r)} ${n(h)}M${n(w - r)} 0A${n(r)} ${n(r)} 0 0 1 ${n(w)} ${n(r)}V${n(h - r)}A${n(r)} ${n(r)} 0 0 1 ${n(w - r)} ${n(h)}`, open: true }; },
  leftBrace: (w, h, a) => brace(w, h, a, false), rightBrace: (w, h, a) => brace(w, h, a, true),
  leftBracket: (w, h, a) => bracket(w, h, a, false), rightBracket: (w, h, a) => bracket(w, h, a, true),
  straightConnector1: line,
  bentConnector2: (w, h) => ({ d: `M0 0H${n(w)}V${n(h)}`, open: true }),
  bentConnector3: bent,
  bentConnector4: (w, h, a) => { const [x, y] = [(w * a("adj1", 50000)) / 100000, (h * a("adj2", 50000)) / 100000]; return { d: `M0 0H${n(x)}V${n(y)}H${n(w)}V${n(h)}`, open: true }; },
  bentConnector5: (w, h, a) => { const [x, y, z] = [(w * a("adj1", 50000)) / 100000, (h * a("adj2", 50000)) / 100000, (w * a("adj3", 50000)) / 100000]; return { d: `M0 0H${n(x)}V${n(y)}H${n(z)}V${n(h)}H${n(w)}`, open: true }; },
  curvedConnector2: (w, h) => ({ d: `M0 0C${n(w / 2)} 0 ${n(w)} ${n(h / 2)} ${n(w)} ${n(h)}`, open: true }),
  curvedConnector3: curved, curvedConnector4: curved, curvedConnector5: curved,
  flowChartProcess: rect, flowChartDecision: diamond, flowChartConnector: ellipse, flowChartPreparation: (w, h) => hexagon(w, h, () => (20000 * w) / least(w, h)), flowChartInputOutput: (w, h) => parallelogram(w, h, () => (20000 * w) / least(w, h)),
  flowChartAlternateProcess: roundRect, flowChartMagneticDisk: (w, h) => can(w, h, () => (33333 * h) / least(w, h)),
  flowChartTerminator: (w, h) => ({ d: corners(w, h, Array(4).fill(least(w, h) / 2) as number[]), text: [h * 0.15, h * 0.1, w - h * 0.15, h * 0.9] }),
  flowChartDocument: (w, h) => ({ d: `M0 0H${n(w)}V${n(h * 0.8)}C${n(w / 2)} ${n(h * 0.8)} ${n(w / 2)} ${n(h * 1.1)} 0 ${n(h * 0.935)}Z`, text: [0, 0, w, h * 0.8] }),
  flowChartPredefinedProcess: (w, h) => ({ d: rect(w, h, (_, one) => one).d, lines: `M${n(w / 8)} 0V${n(h)}M${n(w * 0.875)} 0V${n(h)}`, text: [w / 8, 0, w * 0.875, h] }),
  flowChartManualInput: (w, h) => ({ d: poly([0, h / 5], [w, 0], [w, h], [0, h]), text: [0, h / 5, w, h] }),
  flowChartManualOperation: (w, h) => ({ d: poly([0, 0], [w, 0], [w * 0.8, h], [w * 0.2, h]), text: [w * 0.2, 0, w * 0.8, h] }),
  flowChartMerge: (w, h) => ({ d: poly([0, 0], [w, 0], [w / 2, h]) }), flowChartExtract: (w, h) => ({ d: poly([w / 2, 0], [w, h], [0, h]) }),
  flowChartOffpageConnector: (w, h) => ({ d: poly([0, 0], [w, 0], [w, h * 0.8], [w / 2, h], [0, h * 0.8]) }),
  flowChartDelay: (w, h) => ({ d: `M0 0H${n(w / 2)}A${n(w / 2)} ${n(h / 2)} 0 0 1 ${n(w / 2)} ${n(h)}H0Z` }),
};
SHAPES.flowChartOnlineStorage = roundRect;

/** Those people can choose from. */
export const SHAPE_MENU: readonly (readonly [group: string, shapes: readonly (readonly [string, string])[]])[] = [
  ["Basic", [["rect", "Rectangle"], ["roundRect", "Rounded rectangle"], ["ellipse", "Ellipse"], ["triangle", "Triangle"], ["rtTriangle", "Right triangle"], ["diamond", "Diamond"], ["parallelogram", "Parallelogram"], ["trapezoid", "Trapezoid"], ["pentagon", "Pentagon"], ["hexagon", "Hexagon"], ["octagon", "Octagon"], ["plus", "Cross"], ["donut", "Ring"], ["blockArc", "Block arc"], ["pie", "Pie"], ["can", "Cylinder"], ["cube", "Cube"], ["cloud", "Cloud"], ["heart", "Heart"], ["foldedCorner", "Folded corner"], ["frame", "Frame"], ["snip1Rect", "Cut corner"], ["round2SameRect", "Rounded top"], ["teardrop", "Drop"], ["moon", "Moon"], ["sun", "Sun"], ["lightningBolt", "Lightning"], ["smileyFace", "Smiley"]]],
  ["Arrows", [["rightArrow", "Arrow right"], ["leftArrow", "Arrow left"], ["upArrow", "Arrow up"], ["downArrow", "Arrow down"], ["leftRightArrow", "Arrow left and right"], ["upDownArrow", "Arrow up and down"], ["bentUpArrow", "Bent arrow"], ["notchedRightArrow", "Notched arrow"], ["homePlate", "Pentagon arrow"], ["chevron", "Chevron"]]],
  ["Stars and callouts", [["star4", "Star with 4 points"], ["star5", "Star"], ["star6", "Star with 6 points"], ["star8", "Star with 8 points"], ["star12", "Star with 12 points"], ["wedgeRectCallout", "Callout"], ["wedgeRoundRectCallout", "Rounded callout"], ["wedgeEllipseCallout", "Oval callout"]]],
  ["Flowchart", [["flowChartTerminator", "Start or end"], ["flowChartDocument", "Document"], ["flowChartPredefinedProcess", "Known process"], ["flowChartManualInput", "Input by hand"], ["flowChartMagneticDisk", "Storage"], ["flowChartDelay", "Delay"], ["mathPlus", "Plus"], ["mathMinus", "Minus"], ["mathMultiply", "Times"], ["mathEqual", "Equal"]]],
];

/** `w` and `h` are in pixels. */
export function presetGeometry(name: string, w: number, h: number, adjust: Adjust = (_, otherwise) => otherwise): Geometry {
  const draw = Object.hasOwn(SHAPES, name) ? SHAPES[name] : undefined;
  return draw ? draw(w, h, adjust) : { ...rect(w, h, adjust), unknown: true };
}
/** `spPr`: of the shape, or of its placeholder in the layout. */
export function geometryOf(spPr: Element | null, w: number, h: number): Geometry {
  const custom = at(spPr, "custGeom");
  if (custom) return customGeometry(custom, w, h);
  const preset = at(spPr, "prstGeom");
  const values = new Map(kids(at(preset, "avLst")).map((gd) => [gd.getAttribute("name") ?? "", Number(/val (-?\d+)/.exec(gd.getAttribute("fmla") ?? "")?.[1])]));
  return presetGeometry(preset?.getAttribute("prst") ?? "rect", w, h, (name, otherwise) => {
    const value = values.get(name) ?? (name === "adj1" ? values.get("adj") : undefined);
    return value === undefined || Number.isNaN(value) ? otherwise : value;
  });
}

/** Shapes drawn by hand: a path with formulas. */
function customGeometry(el: Element, w: number, h: number): Geometry {
  const [W, H] = [w * 9525, h * 9525];
  const short = least(W, H);
  const known: Record<string, number> = { w: W, h: H, l: 0, t: 0, r: W, b: H, hc: W / 2, vc: H / 2, ss: short, ls: Math.max(W, H), cd2: 10800000, cd4: 5400000, cd8: 2700000, "3cd4": 16200000, "3cd8": 8100000, "5cd8": 13500000, "7cd8": 18900000 };
  for (const by of [2, 3, 4, 5, 6, 8, 10, 12, 16, 32]) Object.assign(known, { [`wd${by}`]: W / by, [`hd${by}`]: H / by, [`ssd${by}`]: short / by });
  const guides = new Map(Object.entries(known));
  const value = (text: string | null) => (text === null ? 0 : (guides.get(text) ?? (Number(text) || 0)));
  const turn = (angle: number) => (angle / 60000 / 180) * Math.PI;
  for (const gd of [...kids(at(el, "avLst")), ...kids(at(el, "gdLst"))]) {
    const [op = "", ...rest] = (gd.getAttribute("fmla") ?? "").trim().split(/\s+/);
    const [x = 0, y = 0, z = 0] = rest.map(value);
    const result: Record<string, () => number> = { val: () => x, "*/": () => (x * y) / (z || 1), "+-": () => x + y - z, "+/": () => (x + y) / (z || 1), "?:": () => (x > 0 ? y : z), abs: () => Math.abs(x), at2: () => (Math.atan2(y, x) / Math.PI) * 10800000, cat2: () => x * Math.cos(Math.atan2(z, y)), sat2: () => x * Math.sin(Math.atan2(z, y)), cos: () => x * Math.cos(turn(y)), sin: () => x * Math.sin(turn(y)), tan: () => x * Math.tan(turn(y)), max: () => Math.max(x, y), min: () => least(x, y), mod: () => Math.hypot(x, y, z), pin: () => (y < x ? x : y > z ? z : y), sqrt: () => Math.sqrt(Math.max(0, x)) };
    guides.set(gd.getAttribute("name") ?? "", result[op]?.() ?? 0);
  }
  let [d, lines, open] = ["", "", true];
  for (const path of all(at(el, "pathLst"), "path")) {
    const [sx, sy] = [w / (num(path, "w") || W || 1), h / (num(path, "h") || H || 1)];
    let out = "";
    let [cx, cy] = [0, 0];
    const point = (pt: Element) => ([cx, cy] = [value(pt.getAttribute("x")), value(pt.getAttribute("y"))]) && `${n(cx * sx)} ${n(cy * sy)}`;
    for (const step of kids(path)) {
      const name = step.localName;
      if (name === "close") out += "Z";
      else if (name === "arcTo") {
        const [rx, ry, from, sweep] = ["wR", "hR", "stAng", "swAng"].map((attribute) => value(step.getAttribute(attribute))) as [number, number, number, number];
        const at2 = (angle: number) => Math.atan2(rx * Math.sin(turn(angle)), ry * Math.cos(turn(angle)));
        const [ox, oy] = [cx - rx * Math.cos(at2(from)), cy - ry * Math.sin(at2(from))];
        // An arc of a whole turn has the same start and end, which SVG draws as nothing.
        for (const part of Math.abs(sweep) > 10800000 ? [sweep / 2, sweep] : [sweep]) {
          [cx, cy] = [ox + rx * Math.cos(at2(from + part)), oy + ry * Math.sin(at2(from + part))];
          out += `A${n(rx * sx)} ${n(ry * sy)} 0 0 ${sweep > 0 ? 1 : 0} ${n(cx * sx)} ${n(cy * sy)}`;
        }
      } else out += `${{ moveTo: "M", lnTo: "L", cubicBezTo: "C", quadBezTo: "Q" }[name] ?? ""}${all(step, "pt").map(point).join(" ")}`;
    }
    if (path.getAttribute("fill") === "none") {
      if (flag(path, "stroke", true)) lines += out;
    } else {
      d += out;
      open = false;
    }
  }
  const rect = at(el, "rect");
  const text = rect ? (["l", "t", "r", "b"].map((side) => value(rect.getAttribute(side)) / 9525) as Geometry["text"]) : undefined;
  return open ? { d: lines, open, text } : { d, lines: lines || undefined, text };
}

/** Where a connector can hold on to a shape, in parts of its size. The order is the standard's. */
const EIGHTH = 0.1464;
const SITES: Record<string, readonly [number, number][]> = {
  ellipse: [[0.5, 0], [EIGHTH, EIGHTH], [0, 0.5], [EIGHTH, 1 - EIGHTH], [0.5, 1], [1 - EIGHTH, 1 - EIGHTH], [1, 0.5], [1 - EIGHTH, EIGHTH]],
  triangle: [[0.5, 0], [0.25, 0.5], [0, 1], [0.5, 1], [1, 1], [0.75, 0.5]],
};
export const sitesOf = (name: string): readonly [number, number][] => SITES[name] ?? [[0.5, 0], [0, 0.5], [0.5, 1], [1, 0.5]];
