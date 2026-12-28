import { expect, it } from "vitest";
import { statsOf } from "../files/kit/stats";

const of = (values: unknown[]) => statsOf(values.map((value) => ({ value, text: String(value ?? "") })));

it("counts what is there, and what is there most", () => {
  const stats = of(["a", "b", "a", null, "", "c", "a"]);
  expect(stats).toMatchObject({ rows: 7, empty: 2, different: 3, numbers: null });
  expect(stats.top[0]).toEqual({ text: "a", count: 3 });
});

it("puts each number into one bar, also at the ends", () => {
  for (const values of [[1, 2, 3, 4, 100], [0.1, 0.2, 0.3, 0.7], [-5, 0, 5], [1e9, 1e9 + 1, 1e9 + 7], [0.001, 1000], Array.from({ length: 997 }, (_, i) => Math.sin(i) * 13)]) {
    const { numbers } = of(values);
    expect(numbers!.bars.reduce((sum, { count }) => sum + count, 0)).toBe(values.length);
    expect(numbers!.bars.length).toBeLessThan(15);
    const last = numbers!.bars.length - 1;
    // What a click on the bar filters.
    numbers!.bars.forEach(({ from, to, count }, i) => expect(values.filter((one) => one >= from && (i === last ? one <= to : one < to)).length).toBe(count));
  }
});

it("has the middle and the average, and no bars for one value", () => {
  expect(of([1, 2, 3, 10]).numbers).toMatchObject({ sum: 16, mean: 4, median: 2.5, min: 1, max: 10 });
  expect(of([5, 5]).numbers).toMatchObject({ median: 5, bars: [] });
  expect(of([]).numbers).toBeNull();
});
