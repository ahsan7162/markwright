// The picture before the name of a column, for what it holds.
import type { IconName } from "../../editor/icons";

/** From the type a database gives it. SQLite takes any word for one, so this looks for parts of it, in SQLite's own order. */
export function iconOfType(type: string): IconName | undefined {
  if (/bool/i.test(type)) return "boolean";
  if (/date|time/i.test(type)) return "date";
  if (/json/i.test(type)) return "json";
  if (/int/i.test(type)) return "number";
  if (/char|clob|text|uuid|enum/i.test(type)) return "letters";
  if (/blob|binary/i.test(type)) return "bytes";
  return /real|floa|doub|num|dec|money/i.test(type) ? "number" : undefined;
}
/** A key or a link says more than its type. */
export const iconOfColumn = ({ type, key, link }: { type: string; key: unknown; link?: unknown }): IconName | undefined => (key ? "primary-key" : link ? "link" : iconOfType(type));
