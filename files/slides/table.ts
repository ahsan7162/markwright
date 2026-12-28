// Rows and columns of tables. A cell can go over others, which are in the file, too, marked as covered.
import { colorXml, type Scene } from "./scene";
import { A, all, at, FILL_NAMES, flag, kids, make, need, num, part, put, strip, write } from "./xml";

export interface Cells {
  top: number;
  left: number;
  bottom: number;
  right: number;
}
export const tableOf = (el: Element) => at(el, "graphic", "graphicData", "tbl");
export const rowsOf = (table: Element | null) => all(table, "tr");
export const cellsOf = (row: Element) => all(row, "tc");
export const columnsOf = (table: Element | null) => all(at(table, "tblGrid"), "gridCol");
export const cellAt = (table: Element | null, row: number, column: number): Element | null => {
  const tr = rowsOf(table)[row];
  return (tr && cellsOf(tr)[column]) ?? null;
};
/** Covered by the cell beside or above it. */
export const isCovered = (cell: Element) => flag(cell, "hMerge") || flag(cell, "vMerge");
const span = (cell: Element | undefined, name: "gridSpan" | "rowSpan") => (cell ? num(cell, name, 1) : 1);

/** A new cell that looks like `like`, without its text. */
function emptyLike(like: Element): Element {
  const cell = like.cloneNode(true) as Element;
  for (const name of ["gridSpan", "rowSpan", "hMerge", "vMerge"]) cell.removeAttribute(name);
  const body = need(cell, A, "txBody");
  const [first] = all(body, "p");
  const runs = at(first, "r", "rPr") ?? at(first, "endParaRPr");
  strip(body, "p");
  const p = make(body, A, "p");
  const pPr = at(first, "pPr");
  if (pPr) p.append(pPr);
  if (runs) {
    const end = make(body, A, "endParaRPr");
    for (const { name, value } of Array.from(runs.attributes)) if (!name.includes(":")) end.setAttribute(name, value);
    end.append(...kids(runs).filter(({ localName }) => !localName.startsWith("hlink")).map((el) => el.cloneNode(true) as Element));
    p.append(end);
  }
  body.append(p);
  strip(cell, "extLst");
  return cell;
}
const newId = (el: Element) => {
  for (const id of Array.from(el.getElementsByTagNameNS("*", "rowId")).concat(Array.from(el.getElementsByTagNameNS("*", "colId")))) id.setAttribute("val", String(Math.floor(Math.random() * 4294967295)));
};
/** The frame says how large the table is, too. */
function measure(frame: Element) {
  const table = tableOf(frame);
  const ext = at(frame, "xfrm", "ext");
  if (ext) write(ext, { cx: columnsOf(table).reduce((sum, col) => sum + num(col, "w"), 0), cy: rowsOf(table).reduce((sum, row) => sum + num(row, "h"), 0) });
}

export function addRow(frame: Element, at_: number, below: boolean) {
  const table = tableOf(frame);
  const row = rowsOf(table)[at_];
  if (!row) return;
  const next = row.cloneNode(true) as Element;
  const other = below ? rowsOf(table)[at_ + 1] : row;
  strip(next, "tc");
  const cells = cellsOf(row).map(emptyLike);
  for (const cell of cells.reverse()) next.prepend(cell);
  newId(next);
  // Through a cell that goes over both rows, it gets one row larger.
  cellsOf(row).forEach((_, column) => {
    if (!other || !flag(cellAt(table, rowsOf(table).indexOf(other), column), "vMerge")) return;
    let top = rowsOf(table).indexOf(other);
    while (top > 0 && flag(cellAt(table, top, column), "vMerge")) top -= 1;
    const owner = cellAt(table, top, column)!;
    const own = cellsOf(next)[column]!;
    own.setAttribute("vMerge", "1");
    if (flag(owner, "hMerge")) own.setAttribute("hMerge", "1");
    else {
      write(owner, { rowSpan: span(owner, "rowSpan") + 1 });
      if (span(owner, "gridSpan") > 1) write(own, { gridSpan: span(owner, "gridSpan") });
    }
  });
  if (below) row.after(next);
  else row.before(next);
  measure(frame);
}
export function addColumn(frame: Element, at_: number, right: boolean) {
  const table = tableOf(frame);
  const col = columnsOf(table)[at_];
  if (!col) return;
  const next = col.cloneNode(true) as Element;
  newId(next);
  if (right) col.after(next);
  else col.before(next);
  for (const row of rowsOf(table)) {
    const cells = cellsOf(row);
    const cell = cells[at_];
    if (!cell) continue;
    const own = emptyLike(cell);
    let left = right ? at_ + 1 : at_;
    if (flag(cells[left], "hMerge")) {
      while (left > 0 && flag(cells[left], "hMerge")) left -= 1;
      write(cells[left]!, { gridSpan: span(cells[left], "gridSpan") + 1 });
      own.setAttribute("hMerge", "1");
      if (flag(cells[left], "vMerge")) own.setAttribute("vMerge", "1");
      else if (span(cells[left], "rowSpan") > 1) write(own, { rowSpan: span(cells[left], "rowSpan") });
    }
    if (right) cell.after(own);
    else cell.before(own);
  }
  measure(frame);
}
/** False when nothing would be left. */
export function removeRows(frame: Element, from: number, to: number): boolean {
  const table = tableOf(frame);
  const rows = rowsOf(table);
  if (to - from + 1 >= rows.length) return false;
  columnsOf(table).forEach((_, column) => {
    for (let row = 0; row < rows.length; row += 1) {
      const cell = cellAt(table, row, column);
      const size = span(cell ?? undefined, "rowSpan");
      if (!cell || size < 2 || flag(cell, "vMerge")) continue;
      const [first, last] = [row, row + size - 1];
      const gone = Math.max(0, Math.min(last, to) - Math.max(first, from) + 1);
      if (!gone) continue;
      const left = size - gone;
      // The rest goes on without its first row.
      const heir = first >= from && first <= to && left ? cellAt(table, to + 1, column) : cell;
      if (!heir) continue;
      if (heir !== cell) {
        const body = at(cell, "txBody");
        heir.removeAttribute("vMerge");
        if (body) {
          strip(heir, "txBody");
          put(heir, body.cloneNode(true) as Element);
        }
        if (span(cell, "gridSpan") > 1) write(heir, { gridSpan: span(cell, "gridSpan") });
      }
      write(heir, { rowSpan: left > 1 ? left : null });
    }
  });
  for (const row of rows.slice(from, to + 1)) row.remove();
  measure(frame);
  return true;
}
export function removeColumns(frame: Element, from: number, to: number): boolean {
  const table = tableOf(frame);
  const columns = columnsOf(table);
  if (to - from + 1 >= columns.length) return false;
  for (const row of rowsOf(table)) {
    const cells = cellsOf(row);
    cells.forEach((cell, first) => {
      const size = span(cell, "gridSpan");
      if (size < 2 || flag(cell, "hMerge")) return;
      const gone = Math.max(0, Math.min(first + size - 1, to) - Math.max(first, from) + 1);
      if (!gone) return;
      const left = size - gone;
      const heir = first >= from && first <= to && left ? cells[to + 1] : cell;
      if (!heir) return;
      if (heir !== cell) {
        const body = at(cell, "txBody");
        heir.removeAttribute("hMerge");
        if (body) {
          strip(heir, "txBody");
          put(heir, body.cloneNode(true) as Element);
        }
        if (span(cell, "rowSpan") > 1) write(heir, { rowSpan: span(cell, "rowSpan") });
      }
      write(heir, { gridSpan: left > 1 ? left : null });
    });
    for (const cell of cells.slice(from, to + 1)) cell.remove();
  }
  for (const col of columns.slice(from, to + 1)) col.remove();
  measure(frame);
  return true;
}
/** One cell over all of these. Their texts come together in it. */
export function mergeCells(frame: Element, { top, left, bottom, right }: Cells) {
  const table = tableOf(frame);
  const owner = cellAt(table, top, left);
  if (!owner) return;
  const body = need(owner, A, "txBody");
  for (let row = top; row <= bottom; row += 1) for (let column = left; column <= right; column += 1) {
    const cell = cellAt(table, row, column);
    if (!cell || cell === owner) continue;
    const texts = all(at(cell, "txBody"), "p");
    const full = texts.some((p) => kids(p).some(({ localName }) => localName === "r" || localName === "fld"));
    if (full) {
      if (all(body, "p").length === 1 && !at(at(body, "p"), "r")) strip(body, "p");
      body.append(...texts);
      at(cell, "txBody")!.append(make(cell, A, "p"));
    }
    write(cell, { hMerge: column > left ? 1 : null, vMerge: row > top ? 1 : null, gridSpan: column === left && right > left ? right - left + 1 : null, rowSpan: row === top && bottom > top ? bottom - top + 1 : null });
  }
  write(owner, { gridSpan: right > left ? right - left + 1 : null, rowSpan: bottom > top ? bottom - top + 1 : null });
}
export function splitCell(frame: Element, row: number, column: number) {
  const table = tableOf(frame);
  const owner = cellAt(table, row, column);
  if (!owner) return;
  const [down, across] = [span(owner, "rowSpan"), span(owner, "gridSpan")];
  for (let y = row; y < row + down; y += 1) for (let x = column; x < column + across; x += 1) {
    const cell = cellAt(table, y, x);
    if (cell) write(cell, { gridSpan: null, rowSpan: null, hMerge: null, vMerge: null });
  }
}
/** With all of the merged cells that are partly in it. */
export function whole(table: Element | null, cells: Cells): Cells {
  let { top, left, bottom, right } = cells;
  for (let again = true; again; ) {
    again = false;
    rowsOf(table).forEach((row, y) => cellsOf(row).forEach((cell, x) => {
      if (isCovered(cell)) return;
      const [low, far] = [y + span(cell, "rowSpan") - 1, x + span(cell, "gridSpan") - 1];
      if (y > bottom || low < top || x > right || far < left || (y >= top && low <= bottom && x >= left && far <= right)) return;
      [top, left, bottom, right, again] = [Math.min(top, y), Math.min(left, x), Math.max(bottom, low), Math.max(right, far), true];
    }));
  }
  return { top, left, bottom, right };
}
export function cellsIn(table: Element | null, { top, left, bottom, right }: Cells): Element[] {
  return rowsOf(table).slice(top, bottom + 1).flatMap((row) => cellsOf(row).slice(left, right + 1));
}
/** Null: that of the table's style again. */
export function fillCells(cells: readonly Element[], color: string | null, scene: Scene) {
  for (const cell of cells) {
    const tcPr = need(cell, A, "tcPr");
    strip(tcPr, ...FILL_NAMES);
    if (color) put(tcPr, part(tcPr, `<a:solidFill>${colorXml(color, scene)}</a:solidFill>`));
  }
}
export function tableXml(rows: number, columns: number, box: { x: number; y: number; w: number }): string {
  const [width, height] = [Math.round((box.w * 9525) / columns), 370840];
  const cell = `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></a:txBody><a:tcPr/></a:tc>`;
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="ID" name="Table ID"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${Math.round(box.x * 9525)}" y="${Math.round(box.y * 9525)}"/><a:ext cx="${width * columns}" cy="${height * rows}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr><a:tblGrid>${`<a:gridCol w="${width}"/>`.repeat(columns)}</a:tblGrid>${`<a:tr h="${height}">${cell.repeat(columns)}</a:tr>`.repeat(rows)}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}
