// The values of a database as text: in the grid, and in each format they can be copied and saved in.
import type { GridCell } from "../kit/Grid";
import { toTsv } from "../kit/Grid";
import type { Cell } from "./contract";

export const sizeText = (bytes: number) => (bytes < 1000 ? `${bytes} ${bytes === 1 ? "byte" : "bytes"}` : bytes < 1e6 ? `${(bytes / 1000).toFixed(1)} KB` : bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(1)} GB`);
export const plural = (count: number, one: string) => `${count.toLocaleString("en")} ${count === 1 ? one : `${one}s`}`;

/** Its text. Null has none. */
export const textOf = (cell: Cell): string => (cell === null ? "" : typeof cell === "object" ? ("n" in cell ? cell.n : "t" in cell ? cell.t : cell.b) : String(cell));

export function shown(cell: Cell): GridCell {
  if (cell === null) return { text: "NULL", look: "nothing" };
  if (typeof cell === "string") return { text: cell.slice(0, 300).replace(/[\r\n\t]+/g, " ") };
  if (typeof cell === "number") return { text: String(cell), look: "number" };
  if ("n" in cell) return { text: cell.n, look: "number" };
  if ("t" in cell) return { text: `${cell.t.slice(0, 300).replace(/[\r\n\t]+/g, " ")}… (${sizeText(cell.size)})` };
  return { text: cell.image ? `Picture, ${sizeText(cell.size)}` : cell.size ? `${cell.b.slice(0, 24)}${cell.size > 12 ? "…" : ""} (${sizeText(cell.size)})` : "Blob, empty", look: "blob" };
}

/** It isn't all there. */
export const isCut = (cell: Cell) => cell !== null && typeof cell === "object" && ("t" in cell || ("b" in cell && cell.size * 2 > cell.b.length));

export const FORMATS = ["Table", "CSV", "JSON", "INSERT"] as const;
export type Format = (typeof FORMATS)[number];

const csv = (text: string) => (/[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
const jsonOf = (cell: Cell): string => (cell === null ? "null" : typeof cell === "number" || (typeof cell === "object" && "n" in cell && !cell.n.includes("Inf")) ? textOf(cell) : JSON.stringify(textOf(cell)));
const sqlOf = (cell: Cell): string => {
  if (cell === null) return "NULL";
  if (typeof cell === "number") return String(cell);
  if (typeof cell === "object" && "n" in cell) return cell.n.replace("Infinity", "9e999");
  if (typeof cell === "object" && "b" in cell) return `X'${cell.b}'`;
  return `'${textOf(cell).replace(/'/g, "''")}'`;
};

/** What goes before the rows, a row, what is between two, and what goes after. A file is written in parts with it. */
export function writerOf(format: Format, columns: readonly string[], table: string) {
  const keys = columns.map((name) => JSON.stringify(name));
  const into = `INSERT INTO ${quote(table)} (${columns.map(quote).join(", ")}) VALUES `;
  return {
    start: format === "CSV" ? `${columns.map(csv).join(",")}\n` : format === "JSON" ? "[\n" : "",
    row: (cells: readonly Cell[]) =>
      format === "CSV" ? cells.map((cell) => csv(textOf(cell))).join(",") : format === "JSON" ? `  {${cells.map((cell, i) => `${keys[i]}: ${jsonOf(cell)}`).join(", ")}}` : format === "INSERT" ? `${into}(${cells.map(sqlOf).join(", ")});` : toTsv([cells.map(textOf)]),
    between: format === "JSON" ? ",\n" : "\n",
    end: format === "JSON" ? "\n]\n" : "",
  };
}
export function write(format: Format, columns: readonly string[], rows: readonly (readonly Cell[])[], table: string): string {
  const { start, row, between, end } = writerOf(format, columns, table);
  return start + rows.map(row).join(between) + end;
}
