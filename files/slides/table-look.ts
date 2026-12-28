// What a table's style gives its cells. The styles PowerPoint has built in are not in the file: only their number is.
import { parseXml } from "../office/package";
import { colorOf, css, fillIn, fillOfStyle, lineOf, NONE, type Fill, type Rgba, type Scene } from "./scene";
import { A, at, flag, kids } from "./xml";

export interface CellLook {
  fill: Fill;
  color: Rgba | null;
  bold: boolean | undefined;
  italic: boolean | undefined;
  /** For CSS, or null: left, top, right, bottom. */
  borders: (string | null)[];
}

const line = (side: string, width: number, color: string) => `<a:${side}><a:ln w="${width}"><a:solidFill><a:schemeClr val="${color}"/></a:solidFill></a:ln></a:${side}>`;
const text = (color: string, bold = false) => `<a:tcTxStyle${bold ? ' b="on"' : ""}><a:schemeClr val="${color}"/></a:tcTxStyle>`;
const SIDES = ["left", "right", "top", "bottom", "insideH", "insideV"];
/** "Medium Style 2", which new tables have, in one of the theme's colours. */
const medium = (color: string) => {
  const solid = (tint = "") => `<a:fill><a:solidFill><a:schemeClr val="${color}">${tint}</a:schemeClr></a:solidFill></a:fill>`;
  const strong = (border = "") => `${text("lt1", true)}<a:tcStyle><a:tcBdr>${border}</a:tcBdr>${solid()}</a:tcStyle>`;
  const band = `<a:tcStyle><a:tcBdr/>${solid('<a:tint val="40000"/>')}</a:tcStyle>`;
  return `<a:wholeTbl>${text("dk1")}<a:tcStyle><a:tcBdr>${SIDES.map((side) => line(side, 12700, "lt1")).join("")}</a:tcBdr>${solid('<a:tint val="20000"/>')}</a:tcStyle></a:wholeTbl><a:band1H>${band}</a:band1H><a:band1V>${band}</a:band1V><a:lastCol>${strong()}</a:lastCol><a:firstCol>${strong()}</a:firstCol><a:lastRow>${strong(line("top", 38100, "lt1"))}</a:lastRow><a:firstRow>${strong(line("bottom", 38100, "lt1"))}</a:firstRow>`;
};
const MEDIUM: Record<string, string> = { "{073A0DAA-6AF3-43AB-8588-CEC1D06C72B9}": "dk1", "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}": "accent1", "{21E4AEA4-8DFA-4A89-87EB-49C32662AFE0}": "accent2", "{F5AB1C69-6EDB-4FF4-983F-18BD219EF322}": "accent3", "{00A15C55-8517-42AA-B614-E9B94910E393}": "accent4", "{7DF18680-E054-41AD-8BC1-D1AEF772440D}": "accent5", "{93296810-A885-4BE3-A3E7-6D5BEEA58F35}": "accent6" };
const PLAIN = "{2D5ABB26-0587-4C30-8999-92F81FD0307C}";
const GRID = "{5940675A-B579-460E-94D1-54222C63F5DA}";
/** To choose from. */
export const TABLE_STYLES: readonly (readonly [id: string, label: string])[] = [...Object.entries(MEDIUM).map(([id, color]): [string, string] => [id, color === "dk1" ? "Dark" : `Accent ${color.slice(-1)}`]), [GRID, "Grid"], [PLAIN, "Plain"]];

const built = new Map<string, Element>();
function builtIn(id: string): Element {
  let el = built.get(id);
  if (!el) {
    const inside = id === PLAIN ? "" : id === GRID ? `<a:wholeTbl>${text("tx1")}<a:tcStyle><a:tcBdr>${SIDES.map((side) => line(side, 12700, "tx1")).join("")}</a:tcBdr></a:tcStyle></a:wholeTbl>` : medium(MEDIUM[id] ?? "accent1");
    built.set(id, (el = parseXml(`<a:tblStyle xmlns:a="${A}">${inside}</a:tblStyle>`).documentElement));
  }
  return el;
}
function styleOf(table: Element, scene: Scene): Element {
  const id = at(table, "tblPr", "tableStyleId")?.textContent?.trim().toUpperCase() ?? PLAIN;
  const own = at(at(table, "tblPr"), "tableStyle");
  if (own) return own;
  const list = scene.deck.linked(scene.deck.presentation, "tableStyles");
  const known = list ? kids(scene.deck.xml(list).documentElement).find((el) => el.getAttribute("styleId")?.toUpperCase() === id) : null;
  return known ?? builtIn(id);
}

/** For the cell at `row` and `column` of a table with so many `rows` and `columns`. */
export function cellLooks(table: Element, scene: Scene, rows: number, columns: number): (cell: Element, row: number, column: number, down: number, across: number) => CellLook {
  const style = styleOf(table, scene);
  const tblPr = at(table, "tblPr");
  const [firstRow, lastRow, firstCol, lastCol, bandRow, bandCol] = ["firstRow", "lastRow", "firstCol", "lastCol", "bandRow", "bandCol"].map((name) => flag(tblPr, name));
  const css1 = (ln: Element | null) => {
    if (!ln) return undefined;
    if (at(ln, "noFill")) return null;
    const read = lineOf([ln], null, scene);
    return read && read.fill.kind === "solid" ? `${Math.max(0.75, read.width)}px ${read.dash === "solid" ? "solid" : read.dash.includes("ot") && !read.dash.includes("ash") ? "dotted" : "dashed"} ${css(read.fill.color)}` : undefined;
  };
  return (cell, row, column, down, across) => {
    // The first one that says something counts.
    const parts: (Element | null)[] = [
      firstRow && row === 0 ? at(style, "firstRow") : null,
      lastRow && row + down === rows ? at(style, "lastRow") : null,
      firstCol && column === 0 ? at(style, "firstCol") : null,
      lastCol && column + across === columns ? at(style, "lastCol") : null,
      bandRow && !(firstRow && row === 0) ? at(style, (row - (firstRow ? 1 : 0)) % 2 ? "band2H" : "band1H") : null,
      bandCol && !(firstCol && column === 0) ? at(style, (column - (firstCol ? 1 : 0)) % 2 ? "band2V" : "band1V") : null,
      at(style, "wholeTbl"),
    ];
    const tcPr = at(cell, "tcPr");
    let fill: Fill | null = fillIn(tcPr, scene);
    let color: Rgba | null = null;
    let bold: boolean | undefined;
    let italic: boolean | undefined;
    const borders: (string | null | undefined)[] = ["lnL", "lnT", "lnR", "lnB"].map((name) => css1(at(tcPr, name)));
    for (const part of parts) {
      if (!part) continue;
      const cellStyle = at(part, "tcStyle");
      fill ??= fillIn(at(cellStyle, "fill"), scene) ?? fillOfStyle(at(cellStyle, "fillRef"), scene);
      const words = at(part, "tcTxStyle");
      color ??= colorOf(kids(words).find(({ localName }) => localName.endsWith("Clr")) ?? at(words, "fontRef"), scene);
      if (bold === undefined && words?.hasAttribute("b")) bold = words.getAttribute("b") === "on";
      if (italic === undefined && words?.hasAttribute("i")) italic = words.getAttribute("i") === "on";
      const whole = part.localName === "wholeTbl";
      const edge = (outer: boolean, side: string, inner: string) => at(cellStyle, "tcBdr", outer || !whole ? side : inner, "ln");
      const own = [edge(column === 0, "left", "insideV"), edge(row === 0, "top", "insideH"), edge(column + across === columns, "right", "insideV"), edge(row + down === rows, "bottom", "insideH")];
      own.forEach((ln, i) => void (borders[i] === undefined && ln && (borders[i] = css1(ln))));
    }
    return { fill: fill ?? NONE, color, bold, italic, borders: borders.map((one) => one ?? null) };
  };
}
