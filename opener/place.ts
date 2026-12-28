// Where the user was in a file: the view, the sheet or slide, how far it was scrolled. It is kept in the browser, for
// the files opened last, and never gets into the file or makes it unsaved. Editors ask for it when they start, so it
// also stands when a change from outside makes a new editor.
import { useCallback, useState } from "react";
import type { ResolvedFile } from "./resolve-file";

const KEY = "markwright:places";
const FILES = 200;
/** Letters for one file. */
const MOST = 6000;
const LATER_MS = 400;

type Values = Record<string, unknown>;
export interface Place {
  /** What was kept under this name, when it is still such a value. */
  was<T>(name: string, fits: (value: unknown) => value is T): T | undefined;
  /** `undefined` forgets it. */
  keep(values: Values): void;
}

const files = new Map<string, Values>();
const waiting = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;

const stored = (): [string, Values][] => {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((one): one is [string, Values] => Array.isArray(one) && typeof one[0] === "string" && typeof one[1] === "object" && one[1] !== null) : [];
  } catch {
    return [];
  }
};
/** Read again each time: another window writes there, too. */
function write() {
  clearTimeout(timer);
  timer = undefined;
  const now = [...waiting].flatMap((id): [string, Values][] => (JSON.stringify(files.get(id)).length <= MOST ? [[id, files.get(id)!]] : []));
  const rest = stored().filter(([id]) => !waiting.has(id));
  waiting.clear();
  try {
    localStorage.setItem(KEY, JSON.stringify([...now.reverse(), ...rest].slice(0, FILES)));
  } catch {
    // Only not remembered.
  }
}
if (typeof window !== "undefined") window.addEventListener("pagehide", () => waiting.size && write());

export function placeIn({ hostId, absPath }: Pick<ResolvedFile, "hostId" | "absPath">): Place {
  const id = `${hostId}:${absPath}`;
  if (!files.has(id)) files.set(id, { ...stored().find(([one]) => one === id)?.[1] });
  return {
    was: (name, fits) => {
      const value = files.get(id)![name];
      return fits(value) ? value : undefined;
    },
    keep(values) {
      files.set(id, { ...files.get(id), ...values });
      waiting.add(id);
      timer ??= setTimeout(write, LATER_MS);
    },
  };
}

/** For tests. */
export function forgetPlaces() {
  clearTimeout(timer);
  timer = undefined;
  files.clear();
  waiting.clear();
}

export const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
export const isText = (value: unknown): value is string => typeof value === "string";
export const isFlag = (value: unknown): value is boolean => typeof value === "boolean";
export const areNumbers = (value: unknown): value is number[] => Array.isArray(value) && value.every(isNumber);

/** Which block of a page is at the top, and how far it is from there. Pixels alone would be wrong once the panel is wider. */
export interface Top {
  index: number;
  by: number;
}
export const isTop = (value: unknown): value is Top => typeof value === "object" && value !== null && isNumber((value as Top).index) && isNumber((value as Top).by);
export function topOf(scroller: HTMLElement, page: HTMLElement): Top | null {
  const { top } = scroller.getBoundingClientRect();
  let [low, high] = [0, page.children.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (page.children[middle]!.getBoundingClientRect().top <= top) low = middle + 1;
    else high = middle;
  }
  return low ? { index: low - 1, by: page.children[low - 1]!.getBoundingClientRect().top - top } : null;
}
export function scrollToTop(scroller: HTMLElement, page: HTMLElement, { index, by }: Top) {
  const block = page.children[index];
  if (block) scroller.scrollTop += block.getBoundingClientRect().top - scroller.getBoundingClientRect().top - by;
}

/** A state that is there again when the file is opened the next time. */
export function useKept<T>(place: Place, name: string, fits: (value: unknown) => value is T, start: T): [T, (value: T) => void] {
  const [value, setValue] = useState(() => place.was(name, fits) ?? start);
  const set = useCallback((next: T) => {
    setValue(next);
    place.keep({ [name]: next });
  }, [place, name]);
  return [value, set];
}
