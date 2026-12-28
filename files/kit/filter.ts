// The tests for the rows of a table. A database does them itself, and a JSON file with `passes`.
export const TESTS = ["contains", "is", "isn't", "starts with", "<", "<=", ">", ">=", "is null", "isn't null"] as const;
export interface Filter {
  /** "": any of them. */
  column: string;
  test: (typeof TESTS)[number];
  value: string;
}
/** What can be asked of any column. The others would be true for nearly each row. */
export const ANY_TESTS: readonly Filter["test"][] = ["contains", "is", "starts with"];
/** One that was only just added has no text yet, and isn't one so far. */
export const isSet = ({ test, value }: Filter) => value !== "" || (test !== "contains" && test !== "starts with");
export const needsValue = ({ test }: Filter) => test !== "is null" && test !== "isn't null";

/** Null: there is no value. Numbers are compared as numbers when both are. */
export function passes({ test, value }: Filter, text: string | null): boolean {
  if (test === "is null") return text === null;
  if (test === "isn't null") return text !== null;
  if (text === null) return test === "isn't";
  if (test === "contains") return text.toLowerCase().includes(value.toLowerCase());
  if (test === "starts with") return text.toLowerCase().startsWith(value.toLowerCase());
  const numbers = text.trim() !== "" && value.trim() !== "" && !Number.isNaN(Number(text)) && !Number.isNaN(Number(value));
  const [a, b] = numbers ? [Number(text), Number(value)] : [text, value];
  switch (test) {
    case "is":
      return a === b;
    case "isn't":
      return a !== b;
    case "<":
      return a < b;
    case "<=":
      return a <= b;
    case ">":
      return a > b;
    default:
      return a >= b;
  }
}
