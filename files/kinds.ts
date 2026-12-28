// The kinds of files Markwright opens besides Markdown. Each can be turned off in the settings, and its code is
// only loaded when a file of that kind is opened. The server reads this list, too, so no editor is imported here.
export const KINDS = [
  { id: "text", setting: "openText", label: "Text files", files: ".txt, .text and .log", extensions: ["txt", "text", "log"] },
  { id: "json", setting: "openJson", label: "JSON", files: ".json, .jsonc, .geojson, .jsonl and .ndjson", extensions: ["json", "jsonc", "geojson", "jsonl", "ndjson"] },
  { id: "sheet", setting: "openSheets", label: "Sheets", files: ".xlsx, .xlsm, .csv and .tsv", extensions: ["xlsx", "xlsm", "csv", "tsv"] },
  { id: "document", setting: "openDocuments", label: "Word documents", files: ".docx and .docm", extensions: ["docx", "docm"] },
  { id: "slides", setting: "openSlides", label: "Presentations", files: ".pptx and .pptm", extensions: ["pptx", "pptm"] },
  { id: "database", setting: "openDatabases", label: "SQLite databases", files: ".sqlite, .sqlite3, .db and .db3, to look at", extensions: ["sqlite", "sqlite3", "db", "db3"] },
] as const;

export type Kind = (typeof KINDS)[number];
export type KindId = Kind["id"];

export const extensionOf = (path: string) => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
export const kindOf = (path: string): Kind | null => KINDS.find(({ extensions }) => (extensions as readonly string[]).includes(extensionOf(path))) ?? null;

/** Files that aren't text: they are read and written as base64. */
export const isBinary = (path: string) => /\.(xls|doc|ppt)[xm]$/i.test(path);
