// How an element was written in the file, as an attribute of it. Null on one the user just
// made: it's written the way the rest of the file does it (../fidelity/style.ts).
import type { Attribute } from "@tiptap/core";

/** An attribute that isn't shown, but goes along when the element is copied. */
export const fileAttribute = (name: string, fallback: unknown = null): Attribute => ({
  default: fallback,
  parseHTML: (element: HTMLElement) => (element.hasAttribute(`data-bbmd-${name}`) ? JSON.parse(element.getAttribute(`data-bbmd-${name}`)!) : fallback),
  renderHTML: (attrs: Record<string, unknown>) => (attrs[name] === fallback ? {} : { [`data-bbmd-${name}`]: JSON.stringify(attrs[name]) }),
});

/**
 * The characters around bold, italic or strikethrough, a heading's `#` or the line below it,
 * and what a code block starts with.
 */
export const written = { written: fileAttribute("written") };
