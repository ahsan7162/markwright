// One value in full, beside the table, and the row it is in.
import { useEffect, useState } from "react";
import { experimental_copyToClipboard as copyToClipboard } from "@get-bb/plugin-sdk/app";
import { Icon } from "../../editor/icons";
import { layout } from "../json/edit";
import { isCut, shown, sizeText, textOf } from "./values";
import type { Answer, Cell } from "./contract";

/** Letters that are drawn. All of it can be copied. */
const DRAWN = 100_000;

/** JSON in lines. Null: it isn't any. */
export function prettyJson(text: string): string | null {
  if (!/^\s*[[{]/.test(text) || text.length > 1_000_000) return null;
  try {
    JSON.parse(text);
    return layout(text.trim(), { unit: "  ", eol: "\n", colon: ": ", minified: false });
  } catch {
    return null;
  }
}

function Picture({ data, type }: { data: string; type: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [size, setSize] = useState("");
  useEffect(() => {
    const made = URL.createObjectURL(new Blob([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], { type }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [data, type]);
  return url ? <figure><img src={url} alt="The picture in this value" onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => setSize(`${naturalWidth} × ${naturalHeight}`)} /><figcaption>{size}</figcaption></figure> : null;
}

/** Bytes as in other programs: their place, sixteen of them, and the letters they stand for. */
const hexLines = (hex: string) => Array.from({ length: Math.min(256, Math.ceil(hex.length / 32)) }, (_, i) => {
  const bytes = hex.slice(i * 32, i * 32 + 32).match(/../g)!;
  return `${(i * 16).toString(16).padStart(6, "0")}  ${bytes.join(" ").padEnd(47)}  ${bytes.map((byte) => (byte >= "20" && byte < "7f" ? String.fromCharCode(parseInt(byte, 16)) : ".")).join("")}`;
}).join("\n");

export interface DetailProps {
  columns: readonly { name: string; type: string }[];
  row: number;
  column: number;
  cells: readonly Cell[];
  /** Brings the whole value. */
  whole(row: number, column: number): Promise<Answer<"value">>;
  onColumn(column: number): void;
  onClose(): void;
}

export function Detail({ columns, row, column, cells, whole, onColumn, onClose }: DetailProps) {
  const cell = cells[column] ?? null;
  const [full, setFull] = useState<{ of: Cell; value: Answer<"value"> } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const cut = isCut(cell);
  const picture = cell !== null && typeof cell === "object" && "b" in cell && cell.image !== undefined;
  // A long value is only read once the user stays on it.
  useEffect(() => {
    setProblem(null);
    if (!cut && !picture) return;
    let gone = false;
    const timer = setTimeout(() => whole(row, column).then((value) => !gone && setFull({ of: cell, value }), (cause: Error) => !gone && setProblem(cause.message)), 200);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cell, row, column]);
  const got = full?.of === cell ? full.value : null;
  const value = got ? got.cell : cell;
  const isBlob = value !== null && typeof value === "object" && "b" in value;
  const text = isBlob ? hexLines(value.b) : textOf(value);
  const pretty = isBlob ? null : prettyJson(text);
  const size = value !== null && typeof value === "object" && "size" in value ? value.size : null;
  const drawn = (pretty ?? text).slice(0, DRAWN);
  return (
    <aside aria-label="The chosen value" className="bbmd-db-detail">
      <header>
        <strong title={columns[column]?.name}>{columns[column]?.name}</strong>
        <small>{[columns[column]?.type.toLowerCase(), value === null ? "null" : typeof value === "string" ? `${value.length.toLocaleString("en")} letters` : size !== null ? sizeText(size) : "", pretty ? "JSON" : ""].filter(Boolean).join(" · ")}</small>
        <button type="button" className="bbmd-tool bbmd-square" title="Copy the value" aria-label="Copy the value" onClick={() => void copyToClipboard({ text: isBlob ? value.b : textOf(value) })}><Icon name="copy" /></button>
        <button type="button" className="bbmd-tool bbmd-square" title="Close" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
      </header>
      <div className="bbmd-db-value" tabIndex={0} role="region" aria-label="Value">
        {problem ? <p className="text-destructive">{problem}</p> : null}
        {cell === null ? <em>NULL</em> : text === "" && !isBlob ? <em>Empty text</em> : got?.base64 && picture ? <Picture data={got.base64} type={(cell as { image: string }).image} /> : <pre>{drawn}</pre>}
        {cut && !got && !problem ? <p>Loading all of it…</p> : (pretty ?? text).length > DRAWN || (got && isCut(got.cell)) ? <p>Only the start is shown.</p> : null}
      </div>
      <dl aria-label={`Row ${row + 1}`}>
        {columns.slice(0, 200).map(({ name }, i) => {
          const { text: short, look } = shown(cells[i] ?? null);
          return (
            <button key={i} type="button" aria-pressed={i === column} onClick={() => onColumn(i)}>
              <dt>{name}</dt>
              <dd data-look={look}>{short}</dd>
            </button>
          );
        })}
      </dl>
    </aside>
  );
}
