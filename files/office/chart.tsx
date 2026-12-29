// Charts of Office files, drawn from the values the file keeps for them. The sheet and slides editors share it.
import type { ReactNode } from "react";

export type SeriesKind = "column" | "bar" | "line" | "area" | "pie" | "doughnut" | "scatter";
export interface ChartSeries {
  name: string;
  nameRef: string | null;
  color: string | null;
  values: (number | null)[];
  valuesRef: string | null;
  categories: string[];
  categoriesRef: string | null;
  /** Of a scatter chart. */
  x?: (number | null)[];
  xRef?: string | null;
  pointColors?: (string | null)[];
  /** Its own, in a chart of several kinds. */
  kind?: SeriesKind;
  /** Measured by the axis at the right. */
  second?: boolean;
  /** The line between its points isn't drawn. */
  noLine?: boolean;
}
export interface ChartData {
  kind: SeriesKind | "other";
  grouping: "clustered" | "stacked" | "percentStacked" | "standard";
  title: string | null;
  legend: "r" | "l" | "t" | "b" | null;
  series: ChartSeries[];
  format: string | null;
  axisTitles: { x: string | null; y: string | null };
  /** Written beside each point. */
  labels?: "value" | "percent" | null;
  min?: number | null;
  max?: number | null;
}

const kids = (el: Element | null | undefined) => (el ? Array.from(el.children) : []);
function at(el: Element | null | undefined, ...names: string[]): Element | null {
  let now: Element | null = el ?? null;
  for (const name of names) now = kids(now).find(({ localName }) => localName === name) ?? null;
  return now;
}
const val = (el: Element | null) => el?.getAttribute("val") ?? null;
/** `<c:delete/>` without a value means yes. */
const isOn = (el: Element | null) => el !== null && !["0", "false"].includes(val(el) ?? "1");
const textOf = (el: Element | null) => (el ? Array.from(el.getElementsByTagNameNS("*", "p"), (p) => Array.from(p.getElementsByTagNameNS("*", "t"), (t) => t.textContent).join("")).join(" ").trim() || null : null);

/** The points of a `strRef`, `numRef`, `strLit`, `numLit` or `multiLvlStrRef`. A file can say it has far more than it holds. */
function pointsOf(el: Element | null): { ref: string | null; points: (string | null)[]; format: string | null } {
  const source = kids(el)[0] ?? null;
  const cache = kids(source).find(({ localName }) => localName.endsWith("Cache")) ?? source;
  const holder = at(cache, "lvl") ?? cache;
  const found = kids(holder).filter(({ localName }) => localName === "pt");
  const last = found.reduce((most, pt) => Math.max(most, Number(pt.getAttribute("idx")) || 0), -1);
  const points: (string | null)[] = new Array(Math.min(20_000, Math.max(last + 1, Math.min(Number(val(at(cache, "ptCount"))) || 0, found.length ? 20_000 : 0)))).fill(null);
  for (const pt of found) {
    const index = Number(pt.getAttribute("idx"));
    if (index < points.length) points[index] = at(pt, "v")?.textContent ?? null;
  }
  return { ref: at(source, "f")?.textContent ?? null, points, format: at(cache, "formatCode")?.textContent ?? null };
}
const numbers = (points: (string | null)[]) => points.map((point) => (point === null || point === "" || !Number.isFinite(Number(point)) ? null : Number(point)));

const KINDS: Record<string, SeriesKind | "bars"> = { barChart: "bars", bar3DChart: "bars", lineChart: "line", line3DChart: "line", areaChart: "area", area3DChart: "area", pieChart: "pie", pie3DChart: "pie", ofPieChart: "pie", doughnutChart: "doughnut", scatterChart: "scatter" };

/** `colorOf` gets the element that holds a colour, such as `a:solidFill`. */
export function readChart(doc: Document, colorOf: (element: Element) => string | null): ChartData {
  const chart = at(doc.documentElement, "chart");
  const area = at(chart, "plotArea");
  const color = (spPr: Element | null) => {
    const fill = at(spPr, "solidFill") ?? at(spPr, "ln", "solidFill") ?? at(spPr, "gradFill", "gsLst", "gs");
    return fill ? colorOf(fill) : null;
  };
  const groups = kids(area).filter(({ localName }) => localName.endsWith("Chart"));
  const axes = kids(area).filter(({ localName }) => /^(cat|val|date|ser)Ax$/.test(localName));
  const axisOf = (group: Element) => axes.find((axis) => axis.localName === "valAx" && kids(group).some((id) => id.localName === "axId" && val(id) === val(at(axis, "axId"))));
  const main = groups[0] ? axisOf(groups[0]) : undefined;
  let format: string | null = null;
  let labels: ChartData["labels"] = null;
  const series = groups.flatMap((group) => {
    const known = KINDS[group.localName];
    if (!known) return [];
    const kind = known === "bars" ? (val(at(group, "barDir")) === "bar" ? "bar" : "column") : known;
    const own = axisOf(group);
    return kids(group).filter(({ localName }) => localName === "ser").map((ser): ChartSeries => {
      const [name, categories, values, x] = [pointsOf(at(ser, "tx")), pointsOf(at(ser, "cat")), pointsOf(at(ser, "val") ?? at(ser, "yVal")), pointsOf(at(ser, "xVal"))];
      format ??= values.format;
      const shown = at(ser, "dLbls") ?? at(group, "dLbls");
      if (isOn(at(shown, "showPercent"))) labels ??= "percent";
      else if (isOn(at(shown, "showVal"))) labels ??= "value";
      const pointColors: (string | null)[] = [];
      for (const point of kids(ser)) if (point.localName === "dPt") pointColors[Math.min(20_000, Number(val(at(point, "idx"))) || 0)] = color(at(point, "spPr"));
      return {
        name: name.points[0] ?? at(ser, "tx", "v")?.textContent ?? `Series ${(Number(val(at(ser, "idx"))) || 0) + 1}`,
        nameRef: name.ref,
        color: color(at(ser, "spPr")) ?? (kind === "scatter" ? color(at(ser, "marker", "spPr")) : null),
        values: numbers(values.points),
        valuesRef: values.ref,
        categories: categories.points.map((point) => (point === null ? "" : categories.format && isDate(categories.format) && Number.isFinite(Number(point)) ? shownNumber(Number(point), categories.format) : point)),
        categoriesRef: categories.ref,
        ...(kind === "scatter" ? { x: numbers(x.points), xRef: x.ref, noLine: at(ser, "spPr", "ln", "noFill") !== null } : {}),
        ...(pointColors.length ? { pointColors: Array.from(pointColors, (one) => one ?? null) } : {}),
        kind,
        ...(own && main && own !== main ? { second: true } : {}),
      };
    });
  });
  const kind = series[0]?.kind ?? "other";
  const titled = at(chart, "title");
  const axisTitle = (names: string[]) => axes.filter((axis) => names.includes(axis.localName)).map((axis) => textOf(at(axis, "title")))[0] ?? null;
  const values = axes.filter((axis) => axis.localName === "valAx");
  const limit = (name: string) => {
    const text = val(at(main, "scaling", name));
    return text !== null && Number.isFinite(Number(text)) ? Number(text) : null;
  };
  const legend = at(chart, "legend");
  const place = val(at(legend, "legendPos")) ?? "r";
  return {
    kind,
    grouping: (val(at(groups[0], "grouping")) as ChartData["grouping"] | null) ?? (kind === "column" || kind === "bar" ? "clustered" : "standard"),
    title: titled ? (textOf(titled) ?? pointsOf(at(titled, "tx")).points[0] ?? (series.length === 1 ? series[0]!.name : null)) : null,
    legend: legend ? (place === "tr" ? "r" : (place as "r" | "l" | "t" | "b")) : null,
    series,
    format: at(main, "numFmt")?.getAttribute("sourceLinked") === "0" ? at(main, "numFmt")!.getAttribute("formatCode") : format,
    axisTitles: { x: kind === "scatter" ? textOf(at(values[0], "title")) : axisTitle(["catAx", "dateAx"]), y: textOf(at(values[kind === "scatter" ? 1 : 0], "title")) },
    labels,
    min: limit("min"),
    max: limit("max"),
  };
}

const isDate = (format: string) => /[ymd]/i.test(format.replace(/\[[^\]]*\]|"[^"]*"|\\./g, "")) && !/general/i.test(format);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The usual formats: decimals, thousands, percent, a currency before or after, and dates. */
export function shownNumber(value: number, format: string | null): string {
  if (!format || /^general$/i.test(format)) return String(Number(value.toPrecision(6)));
  if (isDate(format)) {
    const date = new Date(Math.round((value - 25569) * 86_400_000));
    if (Number.isNaN(date.getTime())) return String(value);
    const [year, month, day] = [date.getUTCFullYear(), MONTHS[date.getUTCMonth()], date.getUTCDate()];
    return [/d/i.test(format) ? day : "", /m/i.test(format) ? month : "", /y/i.test(format) ? year : ""].filter(Boolean).join(" ");
  }
  const [positive = "", negative] = format.split(";");
  const used = (value < 0 && negative ? negative : positive).replace(/\[\$([^\]-]*)[^\]]*\]/g, '"$1"').replace(/\[[^\]]*\]|[_*]./g, "");
  const digits = /[#0?][#0?,]*(?:\.[#0?]+)?/.exec(used);
  if (!digits) return String(value);
  const percent = used.includes("%");
  const places = /\.([#0?]+)/.exec(digits[0])?.[1]!.length ?? 0;
  const plain = (text: string) => text.replace(/["\\]/g, "");
  const shown = (Math.abs(value) * (percent ? 100 : 1)).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places, useGrouping: digits[0].includes(",") });
  return `${value < 0 && !negative ? "-" : ""}${plain(used.slice(0, digits.index))}${shown}${plain(used.slice(digits.index + digits[0].length))}`;
}

/** Round numbers from below the least to above the most. */
function ticksOf(low: number, high: number, min: number | null | undefined, max: number | null | undefined, most: number): number[] {
  const [from, to] = [min ?? Math.min(0, low), max ?? Math.max(0, high)];
  const span = to - from || 1;
  const rough = span / Math.max(1, most);
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((times) => times * power).find((one) => one >= rough) ?? rough;
  const start = min ?? Math.floor(from / step + 1e-9) * step;
  const out: number[] = [];
  for (let i = 0; i < 60; i += 1) {
    const tick = Number((start + i * step).toPrecision(12));
    if (max != null && tick > max + step * 1e-6) break;
    out.push(tick);
    if (tick >= to - step * 1e-6) break;
  }
  return out.length > 1 ? out : [from, from + span];
}

const NAMES: Record<SeriesKind, string> = { column: "Column chart", bar: "Bar chart", line: "Line chart", area: "Area chart", pie: "Pie chart", doughnut: "Doughnut chart", scatter: "Scatter chart" };
const FONT = 11;
const cut = (text: string, width: number, size = FONT) => {
  const most = Math.max(1, Math.floor(width / (size * 0.55)));
  return text.length > most ? `${text.slice(0, Math.max(1, most - 1))}…` : text;
};
/** A series with more points than pixels is drawn with fewer. */
const MOST_POINTS = 2000;

export function Chart({ data, width, height, palette, textColor = "#595959" }: { data: ChartData; width: number; height: number; palette: readonly string[]; textColor?: string }): ReactNode {
  const name = data.kind === "other" ? "Chart" : NAMES[data.kind];
  const label = `${name}${data.title ? `: ${data.title}` : ""}`;
  const size = Math.max(8, Math.min(14, Math.min(width, height) / 22));
  const text = (x: number, y: number, words: string, { key, ...more }: { key?: string; [name: string]: unknown } = {}) => <text key={key} x={x} y={y} fontSize={size} fill={textColor} {...more}>{words}</text>;
  const frame = (children: ReactNode) => (
    <svg role="img" aria-label={label} width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ display: "block", fontFamily: "inherit" }}>{children}</svg>
  );
  const colorAt = (index: number) => palette[index % Math.max(1, palette.length)] ?? "#4472c4";
  if (data.kind === "other" || !data.series.some(({ values }) => values.some((value) => value !== null))) {
    return frame(<>
      <rect x={0.5} y={0.5} width={Math.max(0, width - 1)} height={Math.max(0, height - 1)} fill="none" stroke={textColor} strokeOpacity={0.4} strokeDasharray="4 3" />
      {text(width / 2, height / 2, data.kind === "other" ? "Chart" : `${label} (no values)`, { textAnchor: "middle" })}
    </>);
  }
  const round = data.kind === "pie" || data.kind === "doughnut";
  const box = { left: size * 0.8, top: size * 0.8, right: width - size * 0.8, bottom: height - size * 0.8 };
  const drawn: ReactNode[] = [];
  if (data.title) {
    drawn.push(text(width / 2, box.top + size * 1.3, cut(data.title, width, size * 1.35), { key: "title", textAnchor: "middle", fontSize: size * 1.35, fontWeight: 600 }));
    box.top += size * 2.3;
  }
  const first = data.series[0]!;
  const pointColor = (series: ChartSeries, i: number) => series.pointColors?.[i] ?? colorAt(i);
  if (data.legend) {
    const items = round
      ? first.values.map((_, i) => ({ words: first.categories[i] || String(i + 1), color: pointColor(first, i) }))
      : data.series.map((series, i) => ({ words: series.name, color: series.color ?? colorAt(i) }));
    const side = data.legend === "r" || data.legend === "l";
    const row = size * 1.6;
    if (side) {
      const wide = Math.min(width * 0.32, Math.max(...items.map(({ words }) => words.length)) * size * 0.56 + size * 1.8);
      const shown = items.slice(0, Math.max(1, Math.floor((box.bottom - box.top) / row)));
      const x = data.legend === "r" ? box.right - wide : box.left;
      const y = (box.top + box.bottom - shown.length * row) / 2;
      shown.forEach(({ words, color }, i) => drawn.push(<g key={`legend${i}`}><rect x={x} y={y + i * row + size * 0.35} width={size * 0.75} height={size * 0.75} fill={color} />{text(x + size * 1.2, y + i * row + size, cut(words, wide - size * 1.2, size))}</g>));
      if (data.legend === "r") box.right -= wide + size;
      else box.left += wide + size;
    } else {
      const wide = items.map(({ words }) => Math.min(width * 0.4, words.length * size * 0.56) + size * 2.2);
      const total = Math.min(box.right - box.left, wide.reduce((sum, one) => sum + one, 0));
      let x = (width - total) / 2;
      const y = data.legend === "t" ? box.top : box.bottom - row;
      items.forEach(({ words, color }, i) => {
        if (x + wide[i]! > box.right + size * 2) return;
        drawn.push(<g key={`legend${i}`}><rect x={x} y={y + size * 0.35} width={size * 0.75} height={size * 0.75} fill={color} />{text(x + size * 1.1, y + size, cut(words, width * 0.4, size))}</g>);
        x += wide[i]!;
      });
      if (data.legend === "t") box.top += row + size * 0.4;
      else box.bottom -= row + size * 0.4;
    }
  }

  if (round) {
    const rings = data.kind === "pie" ? [first] : data.series;
    const [cx, cy] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
    const radius = Math.max(1, Math.min(box.right - box.left, box.bottom - box.top) / 2);
    const inner = data.kind === "pie" ? 0 : radius * 0.5;
    const band = (radius - inner) / rings.length;
    rings.forEach((series, ring) => {
      const values = series.values.map((value) => Math.abs(value ?? 0));
      const total = values.reduce((sum, value) => sum + value, 0) || 1;
      const [r0, r1] = [inner + band * ring, inner + band * (ring + 1)];
      let from = 0;
      values.forEach((value, i) => {
        if (!value) return;
        const share = value / total;
        const [a, b] = [from * 2 * Math.PI, (from + share) * 2 * Math.PI];
        from += share;
        const on = (r: number, angle: number) => `${cx + r * Math.sin(angle)} ${cy - r * Math.cos(angle)}`;
        const large = share > 0.5 ? 1 : 0;
        const whole = share > 0.99999;
        const half = (a + b) / 2;
        const path = whole
          ? `M${on(r1, 0)}A${r1} ${r1} 0 1 1 ${on(r1, Math.PI)}A${r1} ${r1} 0 1 1 ${on(r1, 0)}Z${r0 ? `M${on(r0, 0)}A${r0} ${r0} 0 1 0 ${on(r0, Math.PI)}A${r0} ${r0} 0 1 0 ${on(r0, 0)}Z` : ""}`
          : `M${on(r1, a)}A${r1} ${r1} 0 ${large} 1 ${on(r1, b)}L${on(r0, b)}${r0 ? `A${r0} ${r0} 0 ${large} 0 ${on(r0, a)}` : ""}Z`;
        const middle = r0 ? (r0 + r1) / 2 : r1 * 0.66;
        drawn.push(
          <g key={`${ring}-${i}`}>
            <path className="bbmd-point" d={path} fill={pointColor(series, i)} stroke="#fff" strokeWidth={whole ? 0 : 1}><title>{`${series.categories[i] || i + 1}: ${shownNumber(series.values[i]!, data.format)} (${Math.round(share * 1000) / 10}%)`}</title></path>
            {data.labels && share > 0.03 ? text(cx + middle * Math.sin(half), cy - middle * Math.cos(half) + size * 0.35, data.labels === "percent" ? `${Math.round(share * 100)}%` : shownNumber(series.values[i]!, data.format), { textAnchor: "middle", fill: "#fff", fontWeight: 600, pointerEvents: "none" }) : null}
          </g>,
        );
      });
    });
    return frame(drawn);
  }

  // Columns, bars, lines, areas and points: two axes. Bars are columns lying down.
  const lying = data.kind === "bar";
  const scatter = data.kind === "scatter";
  const count = Math.max(...data.series.map(({ values }) => values.length));
  const stacked = data.grouping === "stacked" || data.grouping === "percentStacked";
  const percent = data.grouping === "percentStacked";
  const kindOf = (series: ChartSeries) => series.kind ?? (data.kind as SeriesKind);
  const stacks = (series: ChartSeries) => stacked && kindOf(series) === data.kind && !series.second;
  // Where each point starts and ends, on top of the ones below it.
  const sums = percent ? Array.from({ length: count }, (_, i) => data.series.reduce((sum, series) => sum + (stacks(series) ? Math.abs(series.values[i] ?? 0) : 0), 0) || 1) : [];
  const up = new Array<number>(count).fill(0);
  const down = new Array<number>(count).fill(0);
  const spans = data.series.map((series) => series.values.map((value, i): [number, number] | null => {
    if (value === null) return stacks(series) && kindOf(series) === "area" ? [up[i]!, up[i]!] : null;
    if (!stacks(series)) return [0, value];
    const part = percent ? value / sums[i]! : value;
    const base = part < 0 ? down : up;
    const from = base[i]!;
    base[i] = from + part;
    return [from, base[i]!];
  }));
  const extent = (second: boolean): [number, number] => {
    let [low, high] = [Infinity, -Infinity];
    spans.forEach((points, i) => {
      if (Boolean(data.series[i]!.second) !== second) return;
      for (const point of points) if (point) [low, high] = [Math.min(low, point[1]), Math.max(high, point[1])];
    });
    return low > high ? [0, 1] : [low, high];
  };
  const format = percent ? "0%" : data.format;
  const long = lying ? box.right - box.left : box.bottom - box.top;
  const most = Math.max(2, Math.min(8, Math.floor(long / (size * (lying ? 5 : 2.6)))));
  const ticks = ticksOf(...extent(false), data.min, percent ? 1 : data.max, most);
  const hasSecond = data.series.some(({ second }) => second);
  const others = hasSecond ? ticksOf(...extent(true), null, null, most) : [];
  const categories = data.series.find((series) => series.categories.length)?.categories ?? [];
  const words = Array.from({ length: count }, (_, i) => categories[i] ?? String(i + 1));
  const tickWords = ticks.map((tick) => shownNumber(tick, format));
  const widest = (list: string[]) => Math.max(...list.map(({ length }) => length), 1) * size * 0.56;
  if (data.axisTitles.y) {
    const [x, y] = lying ? [(box.left + box.right) / 2, box.bottom - size * 0.3] : [box.left + size * 0.8, (box.top + box.bottom) / 2];
    drawn.push(text(x, y, cut(data.axisTitles.y, long, size), { key: "y", textAnchor: "middle", transform: lying ? undefined : `rotate(-90 ${x} ${y})` }));
    if (lying) box.bottom -= size * 1.6;
    else box.left += size * 1.6;
  }
  if (data.axisTitles.x) {
    const [x, y] = lying ? [box.left + size * 0.8, (box.top + box.bottom) / 2] : [(box.left + box.right) / 2, box.bottom - size * 0.3];
    drawn.push(text(x, y, cut(data.axisTitles.x, lying ? height : width, size), { key: "x", textAnchor: "middle", transform: lying ? `rotate(-90 ${x} ${y})` : undefined }));
    if (lying) box.left += size * 1.6;
    else box.bottom -= size * 1.6;
  }
  const beside = lying ? Math.min((box.right - box.left) * 0.35, widest(words.slice(0, 200))) : widest(tickWords);
  box.left += beside + size * 0.6;
  box.bottom -= size * 1.7;
  if (hasSecond && !lying) box.right -= widest(others.map((tick) => shownNumber(tick, null))) + size * 0.6;
  else if (lying || scatter) box.right -= size;
  const [w, h] = [Math.max(1, box.right - box.left), Math.max(1, box.bottom - box.top)];
  const scale = (list: number[]) => (value: number) => {
    const share = Math.min(1, Math.max(0, (value - list[0]!) / (list[list.length - 1]! - list[0]!)));
    return lying ? box.left + share * w : box.bottom - share * h;
  };
  const [main, other] = [scale(ticks), scale(hasSecond ? others : ticks)];
  ticks.forEach((tick, i) => {
    const place = main(tick);
    drawn.push(
      <g key={`tick${i}`}>
        <line x1={lying ? place : box.left} x2={lying ? place : box.right} y1={lying ? box.top : place} y2={lying ? box.bottom : place} stroke={textColor} strokeOpacity={0.22} />
        {lying ? text(place, box.bottom + size * 1.3, tickWords[i]!, { textAnchor: "middle" }) : text(box.left - size * 0.5, place + size * 0.35, tickWords[i]!, { textAnchor: "end" })}
      </g>,
    );
  });
  if (!lying) others.forEach((tick, i) => drawn.push(text(box.right + size * 0.5, other(tick) + size * 0.35, shownNumber(tick, null), { key: `other${i}` })));

  // The other axis: categories, or numbers for points.
  const xs = scatter ? data.series.map((series) => (series.x?.some((x) => x !== null) ? series.x : series.values.map((_, i) => i + 1))) : [];
  const flatX = xs.flat().filter((x): x is number => x !== null);
  const xTicks = scatter ? ticksOf(flatX.reduce((a, b) => Math.min(a, b), Infinity), flatX.reduce((a, b) => Math.max(a, b), -Infinity), null, null, Math.max(2, Math.floor(w / (size * 5)))) : [];
  const slot = (lying ? h : w) / count;
  // Bars start at the first category at the bottom, as Office draws them.
  const middleOf = (i: number) => (scatter ? 0 : lying ? box.bottom - (i + 0.5) * slot : box.left + (i + 0.5) * slot);
  const xOf = (value: number) => box.left + ((value - xTicks[0]!) / (xTicks[xTicks.length - 1]! - xTicks[0]!)) * w;
  if (scatter) xTicks.forEach((tick, i) => drawn.push(text(xOf(tick), box.bottom + size * 1.3, shownNumber(tick, null), { key: `x${i}`, textAnchor: "middle" })));
  else {
    const each = lying ? Math.max(1, Math.ceil((size * 1.3) / slot)) : Math.max(1, Math.ceil(Math.min(widest(words.slice(0, 200)), size * 9) / Math.max(1, slot)));
    for (let i = 0; i < count; i += each) drawn.push(lying ? text(box.left - size * 0.5, middleOf(i) + size * 0.35, cut(words[i]!, beside, size), { key: `x${i}`, textAnchor: "end" }) : text(middleOf(i), box.bottom + size * 1.3, cut(words[i]!, Math.max(slot * each, size * 2), size), { key: `x${i}`, textAnchor: "middle" }));
  }

  const bars = data.series.filter((series) => kindOf(series) === "column" || kindOf(series) === "bar");
  const side = stacked ? 1 : Math.max(1, bars.length);
  const thick = (slot * 0.7) / side;
  // Areas lie behind the bars, and lines are on top.
  const LAYERS: Record<string, number> = { area: 0, column: 1, bar: 1, line: 2, scatter: 2 };
  data.series.map((series, index) => ({ series, index })).sort((a, b) => LAYERS[kindOf(a.series)]! - LAYERS[kindOf(b.series)]!).forEach(({ series, index }) => {
    const kind = kindOf(series);
    const color = series.color ?? colorAt(index);
    const y = series.second ? other : main;
    const points = spans[index]!;
    const tip = (i: number) => <title>{`${series.name}, ${scatter ? shownNumber(xs[index]![i]!, null) : words[i]}: ${shownNumber(series.values[i]!, data.format)}`}</title>;
    const beside = (i: number, x: number, at: number, key: string) => (data.labels ? text(x, at, data.labels === "percent" && percent ? shownNumber(points[i]![1] - points[i]![0], "0%") : shownNumber(series.values[i]!, data.format), { key, textAnchor: "middle", pointerEvents: "none" }) : null);
    if (kind === "column" || kind === "bar") {
      const row = stacked ? 0 : bars.indexOf(series);
      points.forEach((point, i) => {
        if (!point || series.values[i] === null || i % Math.ceil(count / MOST_POINTS)) return;
        const [a, b] = [y(point[0]), y(point[1])];
        const across = middleOf(i) + (lying ? -1 : 1) * ((row - (side - 1) / 2) * thick) - thick / 2;
        const [low, length] = [Math.min(a, b), Math.abs(a - b)];
        drawn.push(<rect className="bbmd-point" key={`${index}-${i}`} x={lying ? low : across} y={lying ? across : low} width={lying ? length : thick * 0.94} height={lying ? thick * 0.94 : length} fill={series.pointColors?.[i] ?? color}>{tip(i)}</rect>);
        drawn.push(lying ? beside(i, b + size * 1.4, across + thick / 2 + size * 0.35, `l${index}-${i}`) : beside(i, across + thick / 2, stacked ? (a + b) / 2 + size * 0.35 : b - size * 0.4, `l${index}-${i}`));
      });
      return;
    }
    const step = Math.ceil(points.length / MOST_POINTS);
    const place = (i: number) => (scatter ? xOf(xs[index]![i]!) : middleOf(i));
    let line = "";
    let open = false;
    const dots: ReactNode[] = [];
    for (let i = 0; i < points.length; i += step) {
      const point = points[i];
      if (!point || (scatter && xs[index]![i] == null)) {
        open = false;
        continue;
      }
      const [px, py] = [place(i), y(point[1])];
      line += `${open ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`;
      open = true;
      if (kind !== "area" && points.length / step <= 200) dots.push(<circle className="bbmd-point" key={`${index}-${i}`} cx={px} cy={py} r={size * 0.28} fill={series.pointColors?.[i] ?? color}>{tip(i)}</circle>, beside(i, px, py - size * 0.6, `l${index}-${i}`));
    }
    if (kind === "area") {
      const shown = points.map((point, i) => ({ point: point ?? ([0, 0] as [number, number]), i })).filter(({ i }) => i % step === 0);
      const edge = (from: 0 | 1) => shown.map(({ point, i }) => `${place(i).toFixed(1)} ${y(point[from]).toFixed(1)}`);
      drawn.push(<path className="bbmd-point" key={index} d={`M${[...edge(1), ...edge(0).reverse()].join("L")}Z`} fill={color} fillOpacity={stacked ? 1 : 0.8}><title>{series.name}</title></path>);
    } else {
      if (!series.noLine) drawn.push(<path className="bbmd-point" key={`line${index}`} d={line} fill="none" stroke={color} strokeWidth={Math.max(1.5, size * 0.2)} strokeLinejoin="round" strokeLinecap="round"><title>{series.name}</title></path>);
      drawn.push(...dots);
    }
  });
  const zero = main(Math.min(Math.max(0, ticks[0]!), ticks[ticks.length - 1]!));
  drawn.push(<line key="axis" x1={lying ? zero : box.left} x2={lying ? zero : box.right} y1={lying ? box.top : zero} y2={lying ? box.bottom : zero} stroke={textColor} strokeOpacity={0.6} />);
  return frame(drawn);
}
