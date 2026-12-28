// A text of a slide while it is typed. ProseMirror does the typing; each run and paragraph keeps the XML it had, and
// the tools change that XML. A paragraph nobody touched goes back into the file as the element it was.
import { baseKeymap } from "@tiptap/pm/commands";
import { keymap } from "@tiptap/pm/keymap";
import { Fragment, Schema, Slice, type Mark, type Node as PMNode } from "@tiptap/pm/model";
import { EditorState, Plugin, Selection, TextSelection, type Command, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, EditorView } from "@tiptap/pm/view";
import { useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import type { Deck } from "./deck";
import { measureText, type TextSize } from "./fit";
import { addressesToLinks, linksToAddresses } from "./links";
import type { Scene } from "./scene";
import { inlinesOf, levelOf, linkOf, paragraphLook, paragraphsOf, paragraphStyle, runStyle, signsOf, styleText, textOfInline, type BodyLook, type TextLook } from "./text";
import { setBold, setBullet, setItalic, setLevel, setUnderline, stateOf, type TextChange, type TextState } from "./text-change";
import { A, at, clean, deep, kids, make, serialize } from "./xml";

// The XML of runs and paragraphs, each only once, by its number. 0 is none.
const home = document.implementation.createDocument(A, "a:x");
const kept: Element[] = [home.createElementNS(A, "a:rPr")];
const numbers = new Map<string, number>();
function keep(el: Element | null): number {
  if (!el || (!el.attributes.length && !el.children.length && el.localName !== "br")) return 0;
  const own = home.importNode(el, true);
  const text = serialize(own);
  let number = numbers.get(text);
  if (number === undefined) numbers.set(text, (number = kept.push(own) - 1));
  return number;
}
const xml = (number: number): Element | null => (number ? (kept[number] ?? null) : null);
function changed(number: number, name: string, change: (el: Element) => void): number {
  const old = xml(number);
  const el = old ? (old.cloneNode(true) as Element) : home.createElementNS(A, `a:${name}`);
  change(el);
  return keep(el);
}

const known = (text: string | null) => (Number(text) < kept.length ? Number(text) || 0 : 0);
const simple = (attributes: Record<string, string>) => () => {
  const el = home.createElementNS(A, "a:rPr");
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  return { r: keep(el) };
};
const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: {
      content: "inline*",
      attrs: { p: { default: 0 }, end: { default: 0 } },
      parseDOM: [{ tag: "p", getAttrs: (el) => ({ p: known(el.getAttribute("data-p")), end: known(el.getAttribute("data-end")) }) }, ...["li", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "blockquote"].map((tag) => ({ tag }))],
      toDOM: ({ attrs }) => ["p", { "data-p": attrs.p, "data-end": attrs.end }, 0],
    },
    text: { group: "inline" },
    br: { group: "inline", inline: true, selectable: false, attrs: { r: { default: 0 } }, parseDOM: [{ tag: "br" }], toDOM: () => ["br"] },
    // A field, such as the number of the slide, or something Markwright doesn't know, such as a formula.
    piece: { group: "inline", inline: true, atom: true, attrs: { el: { default: 0 } }, toDOM: ({ attrs }) => ["span", { "data-piece": attrs.el }, textOfPiece(attrs.el)], parseDOM: [{ tag: "span[data-piece]", getAttrs: (el) => ({ el: known(el.getAttribute("data-piece")) }) }] },
  },
  marks: {
    run: {
      attrs: { r: { default: 0 } },
      parseDOM: [{ tag: "span[data-r]", getAttrs: (el) => ({ r: known(el.getAttribute("data-r")) }) }, { tag: "b", getAttrs: simple({ b: "1" }) }, { tag: "strong", getAttrs: simple({ b: "1" }) }, { tag: "i", getAttrs: simple({ i: "1" }) }, { tag: "em", getAttrs: simple({ i: "1" }) }, { tag: "u", getAttrs: simple({ u: "sng" }) }],
      toDOM: ({ attrs }) => ["span", { "data-r": attrs.r }, 0],
    },
  },
});
const { paragraph, br, piece } = schema.nodes as Required<typeof schema.nodes>;
const run = schema.marks.run!;
const textOfPiece = (number: number) => {
  const el = xml(number);
  return (el && (el.localName === "fld" ? textOfInline(el) : deep(el, "t").map((t) => t.textContent).join(""))) || "\u25a1";
};

/** `from`: which element each paragraph is, to put it back when it is still the same. */
function read(body: Element, scene: Scene, from: Map<PMNode, Element>): PMNode {
  const list = paragraphsOf(body).map((p) => {
    const inlines = inlinesOf(p).flatMap((el): PMNode[] => {
      const own = linksToAddresses(home.importNode(el, true), scene);
      const r = keep(at(own, "rPr"));
      if (el.localName === "r") {
        const text = textOfInline(el);
        return text ? [schema.text(text, [run.create({ r })])] : [];
      }
      return [el.localName === "br" ? br!.create({ r }) : piece!.create({ el: keep(own) })];
    });
    const node = paragraph!.create({ p: keep(at(p, "pPr")), end: keep(at(p, "endParaRPr")) }, inlines);
    from.set(node, p);
    return node;
  });
  return schema.nodes.doc!.create(null, list.length ? list : [paragraph!.create()]);
}

function build(node: PMNode, body: Element, deck: Deck, path: string): Element {
  const doc = body.ownerDocument;
  const named = (el: Element | null, name: string) => {
    if (!el) return null;
    const out = make(body, A, name);
    for (const attribute of Array.from(el.attributes)) if (attribute.prefix !== "xmlns" && attribute.name !== "xmlns") out.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value);
    out.append(...kids(el).map((child) => doc.importNode(child, true)));
    return out;
  };
  const p = make(body, A, "p");
  const add = (el: Element | null) => el && p.append(el);
  add(named(xml(node.attrs.p), "pPr"));
  node.forEach((child) => {
    if (child.type === piece) return add(xml(child.attrs.el) && doc.importNode(xml(child.attrs.el)!, true));
    const r = child.isText ? (child.marks[0]?.attrs.r ?? 0) : child.attrs.r;
    const el = make(body, A, child.isText ? "r" : "br");
    const rPr = named(xml(r), "rPr");
    if (rPr) el.append(rPr);
    if (child.isText) {
      const t = make(body, A, "t");
      t.textContent = clean(child.text!);
      el.append(t);
    }
    add(el);
  });
  add(named(xml(node.attrs.end), "endParaRPr"));
  addressesToLinks(p, deck, path);
  return p;
}

export interface TextHandle {
  apply(change: TextChange): void;
  state(): TextState;
  /** What is selected, or "". */
  selected(): string;
  focus(): void;
  /** All of the link the caret is in. */
  chooseLink(): void;
  insert(text: string): void;
  /** Around the caret or the selection, for a popup. */
  place(): { x: number; y: number };
}

interface Props {
  deck: Deck;
  scene: Scene;
  /** The element with the paragraphs. It is another one after an undo. */
  body: Element;
  look: TextLook;
  fit?: BodyLook;
  className?: string;
  style?: CSSProperties;
  label: string;
  /** Where the caret starts: a place on the screen, all of it, or the end, with what was typed already. */
  start: { x: number; y: number } | "all" | { typed: string };
  onReady(handle: TextHandle | null): void;
  /** The caret moved, or the look changed. */
  onSelection(): void;
  onType(): void;
  /** Written into the slide, in the same step. `height` and `scale` when the shape fits its text. */
  onWrite?(size: TextSize): void;
  /** While it is typed. */
  onSize?(size: TextSize): void;
  onDone(): void;
  onUndo(redo: boolean): void;
  onLink?(): void;
  /** Tab in a cell. True when it went somewhere. */
  onTab?(back: boolean): boolean;
}
/** A pause this long ends a step of undo. */
const PAUSE_MS = 500;

export function TextEdit(props: Props) {
  const mount = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const now = useRef(props);
  now.current = props;
  const written = useRef<Element | null>(null);
  const elements = useRef(new Map<PMNode, Element>());
  const pending = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  /** Puts what was typed into the XML. */
  const flush = useRef(() => {
    clearTimeout(timer.current);
    if (!pending.current || !view.current) return;
    pending.current = false;
    const { deck, scene, body } = now.current;
    const { doc } = view.current.state;
    deck.edit(() => {
      const list: Element[] = [];
      const own = new Map<PMNode, Element>();
      doc.forEach((node) => {
        const old = elements.current.get(node);
        const el = old && !list.includes(old) ? old : build(node, body, deck, scene.path);
        list.push(el);
        own.set(node, el);
      });
      for (const p of paragraphsOf(body)) p.remove();
      body.append(...list);
      elements.current = own;
      const size = measure();
      if (size) now.current.onWrite?.(size);
      deck.touch(scene.path);
    });
  });

  const measure = () => (now.current.fit && mount.current ? measureText(mount.current, now.current.fit) : null);

  useLayoutEffect(() => {
    const { deck, start } = now.current;
    const styles = new WeakMap<PMNode, string>();
    const decorations = new Plugin({
      props: {
        decorations(state) {
          return drawn.get(state.doc) ?? draw(state.doc);
        },
      },
      // Text comes in without a look, such as in an empty paragraph: it gets the one of its place.
      appendTransaction(transactions, _old, state) {
        if (!transactions.some(({ docChanged }) => docChanged)) return null;
        let tr: Transaction | null = null;
        state.doc.descendants((node, pos, parent) => {
          if (node.isText && !node.marks.length) (tr ??= state.tr).addMark(pos, pos + node.nodeSize, run.create({ r: parent!.attrs.end }));
          return !node.isText;
        });
        return tr;
      },
    });
    const drawn = new WeakMap<PMNode, DecorationSet>();
    const draw = (doc: PMNode) => {
      const { look, fit } = now.current;
      const list: { node: PMNode; pos: number }[] = [];
      doc.forEach((node, pos) => void list.push({ node, pos }));
      const signs = signsOf(list.map(({ node }) => ({ level: levelOf(xml(node.attrs.p)), bullet: paragraphLook(xml(node.attrs.p), look).bullet, empty: node.childCount === 0 })));
      const set = DecorationSet.create(doc, list.map(({ node, pos }, i) => {
        let style = styles.get(node);
        if (style === undefined) {
          const runs: (Element | null)[] = [];
          node.forEach((child) => void runs.push(child.type === piece ? at(xml(child.attrs.el), "rPr") : xml(child.isText ? (child.marks[0]?.attrs.r ?? node.attrs.end) : child.attrs.r)));
          styles.set(node, (style = styleText(paragraphStyle(xml(node.attrs.p), runs.length ? runs : [xml(node.attrs.end)], look, fit?.tighter))));
        }
        return Decoration.node(pos, pos + node.nodeSize, { style, class: "bbmd-slide-p", ...(signs[i] ? { "data-b": signs[i] } : {}) });
      }));
      drawn.set(doc, set);
      return set;
    };
    const styled = (tag: string, rPr: Element | null) => {
      const el = document.createElement(tag);
      el.className = "bbmd-slide-r";
      el.setAttribute("style", styleText(runStyle(rPr, now.current.look)));
      return el;
    };

    const inList = (state: EditorState) => paragraphLook(xml(state.selection.$from.parent.attrs.p), now.current.look).bullet !== null;
    const enter: Command = (state, dispatch) => {
      const { $from, empty } = state.selection;
      const node = $from.parent;
      if (empty && !node.childCount && inList(state)) {
        const el = xml(node.attrs.p);
        dispatch?.(state.tr.setNodeMarkup($from.before(), null, { ...node.attrs, p: changed(node.attrs.p, "pPr", (levelOf(el) ? setLevel(-1) : setBullet("none", now.current.look)).paragraph!) }));
        return true;
      }
      const tr = state.tr.deleteSelection();
      const at_ = tr.selection.$from;
      const r = lookHere(state);
      const attrs = { ...at_.parent.attrs, end: r };
      tr.split(at_.pos, 1, [{ type: paragraph!, attrs }]);
      dispatch?.(tr.setStoredMarks([run.create({ r })]).scrollIntoView());
      return true;
    };
    const tab = (back: boolean): Command => (state, dispatch) => {
      if (now.current.onTab?.(back)) return true;
      const { $from, $to } = state.selection;
      if (inList(state) || back || ($from.parentOffset === 0 && $from.parent.childCount > 0) || $from.parent !== $to.parent) apply(setLevel(back ? -1 : 1));
      else dispatch?.(state.tr.insertText("\t"));
      return true;
    };
    const unlist: Command = (state) => {
      if (!state.selection.empty || state.selection.$from.parentOffset > 0 || !inList(state)) return false;
      apply(setBullet("none", now.current.look));
      return true;
    };
    const toggle = (name: "bold" | "italic" | "underline", make_: (on: boolean) => TextChange): Command => () => {
      apply(make_(!handle.state()[name]));
      return true;
    };
    const run_ = (does: () => void): Command => () => {
      does();
      return true;
    };

    const editor = new EditorView(
      { mount: mount.current! },
      {
        state: EditorState.create({
          doc: read(now.current.body, now.current.scene, elements.current),
          plugins: [
            decorations,
            keymap({
              Enter: enter,
              "Shift-Enter": (state, dispatch) => (dispatch?.(state.tr.replaceSelectionWith(br!.create({ r: lookHere(state) }), false).scrollIntoView()), true),
              Tab: tab(false),
              "Shift-Tab": tab(true),
              Backspace: unlist,
              Escape: run_(() => now.current.onDone()),
              "Mod-b": toggle("bold", setBold),
              "Mod-i": toggle("italic", setItalic),
              "Mod-u": toggle("underline", setUnderline),
              "Mod-z": run_(() => now.current.onUndo(false)),
              "Mod-Shift-z": run_(() => now.current.onUndo(true)),
              "Mod-y": run_(() => now.current.onUndo(true)),
              "Mod-k": run_(() => now.current.onLink?.()),
            }),
            keymap(baseKeymap),
          ],
        }),
        attributes: { role: "textbox", "aria-multiline": "true", "aria-label": now.current.label, spellcheck: "true" },
        markViews: { run: (mark: Mark) => ({ dom: styled("span", xml(mark.attrs.r)) }) },
        nodeViews: {
          piece: (node) => {
            const el = xml(node.attrs.el);
            const dom = styled("span", at(el, "rPr"));
            dom.contentEditable = "false";
            dom.textContent = textOfPiece(node.attrs.el);
            return { dom };
          },
        },
        // What comes in looks like the text around it.
        transformPasted(slice, own) {
          const { $from } = own.state.selection;
          const r = lookHere(own.state);
          const like = (fragment: Fragment): Fragment => {
            const out: PMNode[] = [];
            fragment.forEach((node) => void out.push(node.isText ? (node.marks.length ? node : node.mark([run.create({ r })])) : node.type === paragraph ? paragraph!.create(node.attrs.p || node.attrs.end ? node.attrs : { ...$from.parent.attrs }, like(node.content)) : node));
            return Fragment.from(out);
          };
          return new Slice(like(slice.content), slice.openStart, slice.openEnd);
        },
        clipboardTextParser: (text, $context) => {
          const lines = clean(text).split(/\r?\n/);
          return new Slice(Fragment.from(lines.map((line) => paragraph!.create($context.parent.attrs, line ? [schema.text(line)] : []))), 1, 1);
        },
        clipboardTextSerializer: (slice) => slice.content.textBetween(0, slice.content.size, "\n", (node) => (node.type === br ? "\n" : textOfPiece(node.attrs.el))),
        dispatchTransaction(tr) {
          const state = editor.state.apply(tr);
          const { doc } = editor.state;
          editor.updateState(state);
          if (state.doc !== doc && !doc.eq(state.doc)) {
            pending.current = true;
            now.current.onType();
            const size = measure();
            if (size) now.current.onSize?.(size);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => flush.current(), PAUSE_MS);
          }
          now.current.onSelection();
        },
      },
    );
    view.current = editor;

    /** The look new text would have. */
    const lookHere = (state: EditorState): number => {
      const marks = state.storedMarks ?? state.selection.$from.marks();
      return marks.find(({ type }) => type === run)?.attrs.r ?? state.selection.$from.parent.attrs.end;
    };
    const apply = (change: TextChange) => {
      flush.current();
      const { state } = editor;
      const { from, to, empty } = state.selection;
      const tr = state.tr;
      if (change.paragraph || !empty) {
        state.doc.nodesBetween(from, to, (node, pos) => {
          if (node.type === paragraph) {
            const attrs = { ...node.attrs };
            if (change.paragraph) attrs.p = changed(attrs.p, "pPr", change.paragraph);
            if (change.run && !node.childCount) attrs.end = changed(attrs.end, "endParaRPr", change.run);
            if (attrs.p !== node.attrs.p || attrs.end !== node.attrs.end) tr.setNodeMarkup(pos, null, attrs);
          } else if (change.run && node.isText) {
            const [a, b] = [Math.max(from, pos), Math.min(to, pos + node.nodeSize)];
            if (b > a) tr.addMark(a, b, run.create({ r: changed(node.marks[0]?.attrs.r ?? 0, "rPr", change.run) }));
          } else if (change.run && node.type === br) tr.setNodeMarkup(pos, null, { r: changed(node.attrs.r, "rPr", change.run) });
          else if (change.run && node.type === piece && xml(node.attrs.el)?.localName === "fld") {
            const el = xml(node.attrs.el)!.cloneNode(true) as Element;
            let rPr = at(el, "rPr");
            if (!rPr) el.prepend((rPr = make(el, A, "rPr")));
            change.run(rPr);
            tr.setNodeMarkup(pos, null, { el: keep(el) });
          }
          return true;
        });
      }
      if (change.run && empty) {
        const r = changed(lookHere(state), "rPr", change.run);
        const node = state.selection.$from.parent;
        if (!node.childCount) tr.setNodeMarkup(state.selection.$from.before(), null, { ...node.attrs, end: r });
        tr.setStoredMarks([run.create({ r })]);
      }
      editor.dispatch(tr);
      flush.current();
    };
    const handle: TextHandle = {
      apply,
      focus: () => editor.focus(),
      selected: () => {
        const { from, to } = editor.state.selection;
        return editor.state.doc.textBetween(from, to, "\n", (node) => (node.type === br ? "\n" : textOfPiece(node.attrs.el)));
      },
      chooseLink: () => {
        const { $from, empty } = editor.state.selection;
        const to = handle.state().link;
        if (!empty || to === null) return;
        const linked = (index: number) => {
          const node = $from.parent.maybeChild(index);
          return node?.isText && linkOf(xml(node.marks[0]?.attrs.r ?? 0), now.current.scene) === to;
        };
        let [from, till] = [$from.index() - (linked($from.index()) ? 0 : 1), 0];
        till = from + 1;
        while (linked(from - 1)) from -= 1;
        while (linked(till)) till += 1;
        const at_ = (index: number) => {
          let pos = $from.start();
          for (let i = 0; i < index; i += 1) pos += $from.parent.child(i).nodeSize;
          return pos;
        };
        editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at_(Math.max(0, from)), at_(till))));
      },
      insert: (text) => {
        const { from } = editor.state.selection;
        const tr = editor.state.tr.insertText(text);
        editor.dispatch(tr.setSelection(TextSelection.create(tr.doc, from, from + text.length)));
      },
      place: () => {
        const box = editor.coordsAtPos(editor.state.selection.from);
        return { x: box.left, y: box.bottom + 4 };
      },
      state: () => {
        const { state } = editor;
        const { from, to, empty } = state.selection;
        const runs: { rPr: Element | null; level: number }[] = [];
        const paragraphs: (Element | null)[] = [];
        let level = 0;
        state.doc.nodesBetween(from, to, (node, pos) => {
          if (node.type === paragraph) {
            paragraphs.push(xml(node.attrs.p));
            level = levelOf(xml(node.attrs.p));
            if (!empty && !node.childCount) runs.push({ rPr: xml(node.attrs.end), level });
          } else if (!empty && node.isText && Math.min(to, pos + node.nodeSize) > Math.max(from, pos)) runs.push({ rPr: xml(node.marks[0]?.attrs.r ?? 0), level });
          return true;
        });
        if (!runs.length) runs.push({ rPr: xml(lookHere(state)), level });
        return stateOf(runs, paragraphs, now.current.look);
      },
    };

    editor.focus();
    if (start === "all") editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1, Math.max(1, editor.state.doc.content.size - 1))));
    else if ("typed" in start) {
      const tr = editor.state.tr.setSelection(Selection.atEnd(editor.state.doc));
      if (start.typed) tr.insertText(start.typed);
      editor.dispatch(tr);
    } else {
      const found = editor.posAtCoords({ left: start.x, top: start.y });
      editor.dispatch(editor.state.tr.setSelection(found ? TextSelection.near(editor.state.doc.resolve(found.pos)) : Selection.atEnd(editor.state.doc)));
    }
    written.current = now.current.body;
    const write_ = () => flush.current();
    deck.live = write_;
    now.current.onReady(handle);
    return () => {
      flush.current();
      if (deck.live === write_) deck.live = null;
      view.current = null;
      editor.destroy();
      now.current.onReady(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // After an undo, or a change from outside, the text is another one. The caret goes to where they differ.
  useEffect(() => {
    const editor = view.current;
    if (!editor || written.current === props.body) return;
    written.current = props.body;
    pending.current = false;
    clearTimeout(timer.current);
    elements.current = new Map();
    const old = editor.state.doc;
    const doc = read(props.body, props.scene, elements.current);
    const end = old.content.findDiffEnd(doc.content);
    const state = EditorState.create({ doc, plugins: editor.state.plugins });
    editor.updateState(state.apply(state.tr.setSelection(Selection.near(doc.resolve(Math.min(doc.content.size, Math.max(0, end?.b ?? editor.state.selection.from))), -1))));
    if (props.fit) mount.current!.style.setProperty("--fit", String(props.fit.scale));
    props.onSelection();
  }, [props]);

  return <div ref={mount} className={props.className} style={props.style} />;
}
