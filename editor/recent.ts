// The blocks the user added last, in any file.
const KEY = "markwright:recent-blocks";
const MOST = 5;

/** Their ids, the last one first. */
export function recentBlocks(): string[] {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown[]).filter((id) => typeof id === "string");
  } catch {
    return []; // not a list
  }
}

export function keepRecent(id: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify([id, ...recentBlocks().filter((other) => other !== id)].slice(0, MOST)));
  } catch {
    // Only not remembered.
  }
}
