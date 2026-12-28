// The rows of a table as the user scrolls: only those near what is on screen are asked for and kept.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Answer, Ask, Asks, Cell, View } from "./contract";

export type AskFor = <Name extends keyof Asks>(what: Name, more: Asks[Name][0]) => Promise<Answer<Name>>;
export type AskOf<Name extends keyof Asks> = Extract<Ask, { do: Name }>;

const PART = 200;
const MOST = 6000;

export interface Shown {
  /** The view these rows are of. It can be the one before while the next one loads. */
  view: View;
  columns: string[];
  rows: Map<number, Cell[]>;
  /** So many there are, as far as it is known. */
  count: number;
  /** It is all of them. */
  done: boolean;
}

/** `version`: another one reads the same rows again, and keeps them on screen until then. */
export function useViewRows(ask: AskFor, view: View | null, version: number) {
  const key = view && JSON.stringify(view);
  const [shown, setShown] = useState<Shown | null>(null);
  const [state, setState] = useState<{ busy: boolean; problem: string | null }>({ busy: true, problem: null });
  const now = useRef<Shown | null>(null);
  /** An answer to an earlier question is thrown away. */
  const turn = useRef(0);
  const wanted = useRef<[number, number]>([0, 60]);
  const loading = useRef(false);
  const counting = useRef(false);
  /** Counting took too long, so it isn't tried again. */
  const slow = useRef(false);

  const put = (next: Shown) => setShown((now.current = next));
  const failed = (mine: number) => (cause: Error) => {
    if (mine === turn.current) setState({ busy: false, problem: cause.message });
  };

  const count = useCallback(async (more: boolean) => {
    const mine = turn.current;
    const { current: old } = now;
    if (counting.current || !old || slow.current) return;
    counting.current = true;
    try {
      const answer = await ask("count", { view: old.view, more });
      if (mine === turn.current) put({ ...now.current!, count: Math.max(answer.count, answer.done ? 0 : now.current!.count), done: answer.done });
    } catch {
      // The rows can still be read as far as the user goes.
      if (mine === turn.current) slow.current = true;
    } finally {
      if (mine === turn.current) counting.current = false;
    }
  }, [ask]);

  const load = useCallback(async () => {
    if (loading.current || !now.current) return;
    const mine = turn.current;
    for (;;) {
      const { current: old } = now;
      const [first, last] = wanted.current;
      let from = first;
      while (from < last && old!.rows.has(from)) from += 1;
      if (from >= last || (old!.done && from >= old!.count)) return;
      // The way the user goes is likely to go on.
      const start = from === first && !old!.rows.has(from - 1) ? Math.max(0, from - 60) : from;
      loading.current = true;
      try {
        const { rows } = await ask("rows", { view: old!.view, from: start, count: PART });
        if (mine !== turn.current) return;
        const next = now.current!;
        rows.forEach((cells, i) => next.rows.set(start + i, cells));
        if (next.rows.size > MOST) for (const row of next.rows.keys()) if (row < wanted.current[0] - MOST / 4 || row > wanted.current[1] + MOST / 4) next.rows.delete(row);
        const end = start + rows.length;
        put({ ...next, ...(rows.length ? { count: next.done ? next.count : Math.max(next.count, end) } : { count: start, done: true }) });
        if (!rows.length) return;
      } catch (cause) {
        return failed(mine)(cause as Error);
      } finally {
        if (mine === turn.current) loading.current = false;
      }
    }
  }, [ask]);

  useEffect(() => {
    if (!view) return;
    const mine = (turn.current += 1);
    loading.current = counting.current = slow.current = false;
    const again = now.current !== null && JSON.stringify(now.current.view) === key;
    /** In another order, there are as many. */
    const counted = now.current !== null && now.current.view.table === view.table && JSON.stringify(now.current.view.filters) === JSON.stringify(view.filters);
    const from = again ? Math.max(0, wanted.current[0] - 60) : 0;
    if (!again) wanted.current = [0, 60];
    setState({ busy: true, problem: null });
    ask("rows", { view, from, count: PART }).then(({ columns, rows }) => {
      if (mine !== turn.current) return;
      put({ view, columns, rows: new Map(rows.map((cells, i) => [from + i, cells])), count: Math.max(from + rows.length, counted ? now.current!.count : 0), done: counted && !again && now.current!.done });
      setState({ busy: false, problem: null });
      void (now.current!.done ? Promise.resolve() : count(false)).then(() => (mine === turn.current ? load() : undefined));
    }, failed(mine));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, key, version]);
  useEffect(() => () => void (turn.current += 1), []);

  const onVisible = useCallback((first: number, last: number) => {
    const { current: rows } = now;
    const nearEnd = rows !== null && !rows.done && last >= rows.count - 20;
    wanted.current = [first, nearEnd ? last + 50 : last];
    void load();
    if (nearEnd) void count(true);
  }, [load, count]);
  return { shown, ...state, onVisible };
}
