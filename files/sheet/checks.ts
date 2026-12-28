// Whether a cell can have a value, from the choices and limits set for it.
import type { Calc } from "./calc";
import { scalarText } from "./csv";
import { compare } from "./formula";
import type { Book, Scalar, Sheet, Validation } from "./model";
import { has, moveFormula } from "./refs";

export const validationAt = (sheet: Sheet, row: number, col: number): Validation | undefined => (sheet.validations.length ? sheet.validations.find(({ ranges }) => ranges.some((range) => has(range, row, col))) : undefined);

const own = (validation: Validation, formula: string, row: number, col: number) => {
  const from = { row: Math.min(...validation.ranges.map(({ r1 }) => r1)), col: Math.min(...validation.ranges.map(({ c1 }) => c1)) };
  return moveFormula(formula, row - from.row, col - from.col);
};
export function choicesFor(calc: Calc, book: Book, sheet: Sheet, validation: Validation, row: number, col: number): string[] {
  const words = /^"(.*)"$/s.exec(validation.formula1);
  if (words) return words[1]!.replaceAll('""', '"').split(",").map((word) => word.trim());
  return [...new Set(calc.list(book, sheet.id, row, col, own(validation, validation.formula1, row, col)).map(scalarText))];
}
export function allows(calc: Calc, book: Book, sheet: Sheet, validation: Validation, row: number, col: number, value: Scalar): boolean {
  if (value === null || value === "") return true;
  const { type, operator } = validation;
  if (type === "any" || type === "none") return true;
  if (type === "list") return choicesFor(calc, book, sheet, validation, row, col).includes(scalarText(value));
  const work = (formula: string) => calc.value(book, sheet.id, row, col, own(validation, formula, row, col));
  if (type === "custom") {
    const result = work(validation.formula1);
    return result === true || (typeof result === "number" && result !== 0);
  }
  const checked = type === "textLength" ? scalarText(value).length : value;
  if (typeof checked !== "number" || (type === "whole" && !Number.isInteger(checked))) return false;
  const by = compare(checked, work(validation.formula1));
  switch (operator) {
    case "between": return by >= 0 && compare(checked, work(validation.formula2)) <= 0;
    case "notBetween": return by < 0 || compare(checked, work(validation.formula2)) > 0;
    case "equal": return by === 0;
    case "notEqual": return by !== 0;
    case "greaterThan": return by > 0;
    case "greaterThanOrEqual": return by >= 0;
    case "lessThan": return by < 0;
    default: return by <= 0;
  }
}
