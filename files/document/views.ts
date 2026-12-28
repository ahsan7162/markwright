// The parts of a document that draw themselves: pictures, tables, and what is locked.
import { DOMSerializer, type Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";
import type { EditorView, NodeView } from "@tiptap/pm/view";
import { textWidth } from "./commands";
import { styleClass } from "./styles";
import type { WordFile } from "./word-file";
import { columnsOf } from "./write";

/** How much larger things are on the screen than in the document. */
const zoomOf = (element: HTMLElement) => element.getBoundingClientRect().width / (element.offsetWidth || 1) || 1;

function drag(event: PointerEvent, onMove: (dx: number, dy: number) => void, onEnd: (moved: boolean) => void) {
  event.preventDefault();
  event.stopPropagation();
  const { clientX: x, clientY: y } = event;
  let moved = false;
  const move = (now: PointerEvent) => {
    moved = true;
    onMove(now.clientX - x, now.clientY - y);
  };
  const end = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    onEnd(moved);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}

class ImageView implements NodeView {
  dom = document.createElement("span");
  private readonly image = document.createElement("img");
  constructor(private node: PMNode, private readonly view: EditorView, private readonly getPos: () => number | undefined, private readonly file: WordFile, private readonly seen: IntersectionObserver | null) {
    this.dom.append(this.image);
    this.image.draggable = false;
    for (const corner of ["nw", "ne", "sw", "se"]) {
      const handle = document.createElement("i");
      handle.dataset.corner = corner;
      handle.addEventListener("pointerdown", (event) => this.resize(event, corner));
      this.dom.append(handle);
    }
    this.draw();
    Object.assign(this.dom, { load: () => this.load() });
    if (seen) seen.observe(this.dom);
    else this.load();
  }
  private load() {
    const url = this.file.picture(this.node.attrs.path);
    if (url) this.image.src = url;
  }
  private draw() {
    const { w, h, alt, float, crop, fixed } = this.node.attrs;
    this.dom.className = `bbmd-doc-image${this.dom.classList.contains("ProseMirror-selectednode") ? " ProseMirror-selectednode" : ""}`;
    if (float) this.dom.dataset.float = float;
    if (fixed) this.dom.dataset.fixed = "";
    this.image.alt = alt || "Picture";
    this.image.style.cssText = `width:${+w}px;aspect-ratio:${+w}/${+h}${crop && /^[\d.%\s-]+$/.test(crop) ? `;object-view-box:inset(${crop})` : ""}`;
  }
  private resize(event: PointerEvent, corner: string) {
    const { w, h } = this.node.attrs as { w: number; h: number };
    const zoom = zoomOf(this.image) || 1;
    const most = (this.dom.closest("p")?.clientWidth ?? 2000) || 2000;
    let width = w;
    drag(event, (dx) => {
      width = Math.round(Math.max(16, Math.min(Math.max(most, w), w + (corner.endsWith("e") ? dx : -dx) / zoom)));
      this.image.style.width = `${width}px`;
    }, (moved) => {
      const pos = this.getPos();
      if (!moved || pos === undefined || width === w) return;
      const tr = this.view.state.tr.setNodeMarkup(pos, null, { ...this.node.attrs, w: width, h: Math.max(1, Math.round((h * width) / w)) });
      this.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
    });
  }
  update(node: PMNode) {
    if (node.type !== this.node.type) return false;
    const other = node.attrs.path !== this.node.attrs.path;
    this.node = node;
    this.draw();
    if (other) this.load();
    return true;
  }
  stopEvent = (event: Event) => event.type === "pointerdown" && (event.target as HTMLElement).localName === "i";
  ignoreMutation = () => true;
  destroy() {
    this.seen?.unobserve(this.dom);
  }
}

class TableView implements NodeView {
  dom = document.createElement("div");
  contentDOM: HTMLElement;
  private readonly table = document.createElement("table");
  private readonly columns = document.createElement("colgroup");
  constructor(private node: PMNode, private readonly file: WordFile) {
    this.dom.className = "bbmd-doc-table";
    this.contentDOM = document.createElement("tbody");
    this.table.append(this.columns, this.contentDOM);
    this.dom.append(this.table);
    this.draw();
  }
  private draw() {
    const { src, style, look, border, align, left } = this.node.attrs;
    this.table.className = `${styleClass(style)} ${look} ${this.file.lines(src)?.name ?? ""}`;
    this.table.dataset.border = border ?? "";
    const widths = columnsOf(this.node);
    this.dom.toggleAttribute("data-wide", (widths ?? []).reduce((sum, width) => sum + width, 0) > textWidth(this.file) + 24);
    this.table.style.cssText = `${widths ? `width:${widths.reduce((sum, width) => sum + width, 0)}px;table-layout:fixed;` : ""}${align === "center" ? "margin-inline:auto" : align === "right" ? "margin-left:auto" : left ? `margin-left:${+left}pt` : ""}`;
    this.columns.replaceChildren(...(widths ?? []).map((width) => {
      const column = document.createElement("col");
      column.style.width = `${width}px`;
      return column;
    }));
  }
  update(node: PMNode) {
    if (node.type !== this.node.type) return false;
    // The rest of it is in its rows.
    const same = node.attrs === this.node.attrs && node.childCount === this.node.childCount && node.firstChild!.eq(this.node.firstChild!);
    this.node = node;
    if (!same) this.draw();
    return true;
  }
  ignoreMutation = (mutation: { target: Node; type: string }) => mutation.type !== "selection" && !this.contentDOM.contains(mutation.target);
}

class LockedView implements NodeView {
  dom = document.createElement("div");
  constructor(node: PMNode, view: EditorView, file: WordFile) {
    this.dom.className = "bbmd-doc-locked";
    this.dom.contentEditable = "false";
    this.dom.dataset.label = `${node.attrs.label}: can be read here, and edited in Word`;
    const serializer = DOMSerializer.fromSchema(view.state.schema);
    for (const one of file.entry(node.attrs.src)?.body ?? []) this.dom.append(serializer.serializeNode(one));
  }
  ignoreMutation = () => true;
}

/** Within so many pixels of the line between two columns. */
const NEAR = 5;
/** The line between two columns is dragged. It works at each zoom. */
function columnLines(): Plugin {
  const cellAt = (view: EditorView, event: PointerEvent): { cell: HTMLTableCellElement; side: -1 | 0 } | null => {
    const cell = (event.target as HTMLElement).closest?.("td");
    if (!cell || !view.dom.contains(cell) || !view.editable) return null;
    const { left, right } = cell.getBoundingClientRect();
    if (right - event.clientX <= NEAR) return { cell, side: 0 };
    return event.clientX - left <= NEAR && cell.previousElementSibling ? { cell, side: -1 } : null;
  };
  return new Plugin({
    props: {
      handleDOMEvents: {
        pointermove(view, event) {
          const near = event.buttons === 0 && cellAt(view, event) !== null;
          if (near !== view.dom.classList.contains("bbmd-doc-column")) view.dom.classList.toggle("bbmd-doc-column", near);
          return false;
        },
        pointerdown(view, event) {
          const found = event.button === 0 ? cellAt(view, event) : null;
          if (!found) return false;
          const table = found.cell.closest("table")!;
          const pos = view.posAtDOM(table.tBodies[0]!, 0) - 1;
          const node = view.state.doc.nodeAt(pos);
          if (node?.type.name !== "table") return false;
          // The columns of tables without widths are as wide as they are shown.
          const zoom = zoomOf(table);
          const { left } = table.getBoundingClientRect();
          const edge = (found.side === 0 ? found.cell.getBoundingClientRect().right : found.cell.getBoundingClientRect().left) - left;
          const widths = columnsOf(node) ?? shownColumns(table, zoom);
          let [column, sum] = [0, 0];
          while (column < widths.length - 1 && (sum + widths[column]!) * zoom < edge - NEAR) sum += widths[column++]!;
          const [from, next] = [widths[column]!, widths[column + 1]];
          let by = 0;
          const columns = Array.from(table.querySelectorAll<HTMLElement>(":scope > colgroup > col"));
          drag(event, (dx) => {
            by = Math.round(Math.max(20 - from, next === undefined ? dx / zoom : Math.min(dx / zoom, next - 20)));
            if (columns.length !== widths.length) return;
            columns[column]!.style.width = `${from + by}px`;
            if (next === undefined) table.style.width = `${widths.reduce((all, width) => all + width, by)}px`;
            else columns[column + 1]!.style.width = `${next - by}px`;
          }, (moved) => {
            if (!moved || !by) return;
            widths[column] = from + by;
            if (next !== undefined) widths[column + 1] = next - by;
            setColumns(view, pos, widths);
          });
          return true;
        },
      },
    },
  });
}
function shownColumns(table: HTMLTableElement, zoom: number): number[] {
  const widths: number[] = [];
  for (const cell of Array.from(table.rows[0]?.cells ?? [])) for (let i = 0; i < cell.colSpan; i += 1) widths.push(Math.max(20, Math.round(cell.getBoundingClientRect().width / zoom / cell.colSpan)));
  return widths;
}
/** Each cell says how wide its columns are. */
function setColumns(view: EditorView, pos: number, widths: readonly number[]) {
  const { tr } = view.state;
  const table = tr.doc.nodeAt(pos)!;
  const map = TableMap.get(table);
  for (const at of new Set(map.map)) {
    const { attrs } = table.nodeAt(at)!;
    const column = map.colCount(at);
    tr.setNodeMarkup(pos + 1 + at, null, { ...attrs, colwidth: widths.slice(column, column + attrs.colspan) });
  }
  view.dispatch(tr);
}

export function views(file: WordFile): Plugin[] {
  let seen: IntersectionObserver | null = null;
  return [
    columnLines(),
    new Plugin({
      view: () => ({
        destroy: () => seen?.disconnect(),
      }),
      props: {
        nodeViews: {
          table: (node) => new TableView(node, file),
          locked: (node, view) => new LockedView(node, view, file),
          image: (node, view, getPos) => {
            // A picture is unpacked when it comes near the screen.
            if (!seen && typeof IntersectionObserver !== "undefined") {
              seen = new IntersectionObserver((entries) => {
                for (const { isIntersecting, target } of entries) {
                  if (!isIntersecting) continue;
                  seen?.unobserve(target);
                  (target as unknown as { load(): void }).load();
                }
              }, { rootMargin: "800px" });
            }
            return new ImageView(node, view, getPos, file, seen);
          },
        },
      },
    }),
  ];
}
