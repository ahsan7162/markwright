// Links in a text. While it is edited, a run has the address itself; in the file it is a relationship of the slide.
import { NS, REL } from "../office/package";
import type { Deck } from "./deck";
import { LINK_ATTRIBUTE, linkOf } from "./text";
import type { Scene } from "./scene";
import { deep, rid } from "./xml";

export function linksToAddresses(el: Element, scene: Scene): Element {
  for (const link of deep(el, "hlinkClick")) {
    const to = linkOf(link.parentElement, scene);
    if (!to || !rid(link)) continue;
    link.removeAttributeNS(NS.r, "id");
    link.setAttribute(LINK_ATTRIBUTE, to);
  }
  return el;
}
export function addressesToLinks(el: Element, deck: Deck, path: string) {
  const links = [...deep(el, "hlinkClick"), ...deep(el, "hlinkMouseOver")];
  if (!links.length) return;
  for (const link of links) {
    const to = link.getAttribute(LINK_ATTRIBUTE);
    if (to === null) {
      // From another slide, it means nothing here.
      const id = rid(link);
      if (id && !deck.relOf(path, id)) link.remove();
      continue;
    }
    link.removeAttribute(LINK_ATTRIBUTE);
    const [target, external, type] = to.startsWith("#") ? [to.slice(1), false, `${REL}/slide`] : [to, true, `${REL}/hyperlink`];
    if (!external && !deck.has(target)) {
      link.remove();
      continue;
    }
    const known = deck.rels(path).find((rel) => rel.target === target && rel.external === external && rel.type === type);
    link.setAttributeNS(NS.r, "r:id", known?.id ?? deck.addRel(path, type, target, external));
  }
}
/** What a user typed as a link, or null when it isn't one that may be opened. */
export function addressOf(text: string): string | null {
  const typed = text.trim();
  if (/^(https?:\/\/|mailto:)\S+$/i.test(typed)) return typed;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(typed)) return `mailto:${typed}`;
  return /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(typed) ? `https://${typed}` : null;
}
export const canOpen = (link: string | null) => link !== null && /^(https?:|mailto:)/i.test(link);
