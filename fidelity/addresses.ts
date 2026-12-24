// An address typed as text, `https://a.dev`, is a link in Markdown. The editor makes it one
// only at the space after it. A save before that wrote the right text, but it read back as a
// link the document didn't have, so the save was held.
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { readAddress } from "../editor/marked";

const START = /(?:https?|ftp):\/\/|www\./gi;
const START_OR_EMAIL = /(?:https?|ftp):\/\/|www\.|[a-z0-9.!#$%&'*+/=?_`{|}~-]+@/gi;

/** A piece of text, with the addresses in it as links. */
function split(node: PMNode): PMNode[] {
  const text = node.text!;
  const { link, code } = node.type.schema.marks;
  if (code!.isInSet(node.marks)) return [node];
  const cut = (from: number, to: number, marks = node.marks) => (from < to ? [node.type.schema.text(text.slice(from, to), marks)] : []);
  const own = link!.isInSet(node.marks);
  if (own) {
    // `https://a.dev.`: the period, typed at the end of a link, isn't in it.
    const address = own.attrs.written === "[" ? null : readAddress(text);
    return address && address.href === own.attrs.href && address.text !== text ? [...cut(0, address.text.length), ...cut(address.text.length, text.length, own.removeFromSet(node.marks))] : [node];
  }
  const out: PMNode[] = [];
  let from = 0;
  const start = text.includes("@") ? START_OR_EMAIL : START;
  start.lastIndex = 0;
  for (let match = start.exec(text); match; match = start.exec(text)) {
    const address = readAddress(text.slice(match.index));
    if (!address) start.lastIndex = match.index + 1;
    else {
      const to = match.index + address.text.length;
      out.push(...cut(from, match.index), ...cut(match.index, to, link!.create({ href: address.href, written: "bare" }).addToSet(node.marks)));
      start.lastIndex = from = to;
    }
  }
  return from === 0 ? [node] : [...out, ...cut(from, text.length)];
}

// Nodes never change, so what they become never does either.
const known = new WeakMap<PMNode, PMNode>();

/** The same node, with every address in its text a link, as Markdown reads it. */
export function withAddresses(node: PMNode): PMNode {
  if (node.isLeaf || node.type.spec.code) return node;
  let result = known.get(node);
  if (!result) {
    const children = node.inlineContent ? node.children.flatMap((child) => (child.isText ? split(child) : [child])) : node.children.map(withAddresses);
    result = children.length === node.childCount && children.every((child, i) => child === node.child(i)) ? node : node.copy(Fragment.fromArray(children));
    known.set(node, result);
  }
  return result;
}
