// Code grammars load on first use. Each test file gets its own modules, so nothing is loaded
// when this file starts; the tests below run in order and build on what is loaded so far.
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { type Decoration, EditorView } from "@tiptap/pm/view";
import { createLowlight } from "lowlight";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GRAMMARS, codeHighlightKey, codeHighlightPlugin, grammarsSettled, highlightAll, lowlight } from "../editor/code-highlight";
import { sharedCodec } from "../fidelity/document";

const { schema } = sharedCodec();
const code = (text: string, language: string | null) => schema.nodes.codeBlock!.create({ language }, schema.text(text));
const para = (text: string) => schema.nodes.paragraph!.create(null, schema.text(text));
const doc = (...content: PMNode[]) => schema.nodes.doc!.create(null, content);
const stateOf = (document: PMNode) => EditorState.create({ doc: document, plugins: [codeHighlightPlugin()] });
const highlight = (state: EditorState) => codeHighlightKey.getState(state)!;
const classOf = (d: Decoration) => (d as unknown as { type: { attrs: { class: string } } }).type.attrs.class;
const classes = (state: EditorState) => highlight(state).decorations.find().map(classOf);
const spans = (decorations: readonly Decoration[]) => decorations.map((d) => `${d.from}-${d.to} ${classOf(d)}`).sort();
const matchesFullHighlight = (state: EditorState) => expect(spans(highlight(state).decorations.find())).toEqual(spans(highlightAll(state.doc)));
const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0));

const views: EditorView[] = [];
const mount = (state: EditorState) => {
  const view = new EditorView(document.createElement("div"), { state });
  views.push(view);
  return view;
};

afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
  vi.restoreAllMocks();
});

describe("code grammars", () => {
  it("loads none for a file without code blocks", async () => {
    stateOf(doc(para("Just words."), para("No code here.")));
    await grammarsSettled();
    expect(lowlight.listLanguages()).toEqual([]);
  });

  it("loads only the grammars a file's code blocks name, by name or alias", async () => {
    const state = stateOf(doc(para("Two blocks."), code("const a: number = 1;", "TS"), code("def f():\n    return 1", "py")));
    // Plain until the grammars arrive.
    expect(highlight(state).waiting).toBe(true);
    expect(classes(state)).toEqual([]);
    await grammarsSettled();
    expect(lowlight.listLanguages().sort()).toEqual(["python", "typescript"]);
  });

  it("colours the waiting blocks of an open editor when their grammar arrives", async () => {
    const view = mount(stateOf(doc(code("fn main() { let x = 5; }", "rust"))));
    expect(highlight(view.state).waiting).toBe(true);
    expect(view.dom.querySelector(".hljs-keyword")).toBeNull();
    await grammarsSettled();
    await nextTick();
    expect(highlight(view.state).waiting).toBe(false);
    expect(classes(view.state).length).toBeGreaterThan(0);
    matchesFullHighlight(view.state);
    expect(view.dom.querySelector(".hljs-keyword")?.textContent).toBe("fn");
  });

  it("colours an editor whose grammar arrived before its view did", async () => {
    // A state can be built (and ask for its grammar) before the view that shows it.
    const state = stateOf(doc(code("package main\nfunc main() {}", "go")));
    expect(highlight(state).waiting).toBe(true);
    await grammarsSettled();
    const view = mount(state);
    await nextTick();
    expect(highlight(view.state).waiting).toBe(false);
    expect(classes(view.state)).toContain("hljs-keyword");
  });

  it("does not wait for a grammar it already has", () => {
    const view = mount(stateOf(doc(code("let y = 2;", "rs"))));
    expect(highlight(view.state).waiting).toBe(false);
    expect(classes(view.state)).toContain("hljs-keyword");
  });

  it("leaves a block plain when its grammar fails to load", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(GRAMMARS.sql!, "load").mockRejectedValue(new Error("offline"));
    const view = mount(stateOf(doc(code("SELECT * FROM t;", "sql"))));
    await grammarsSettled();
    await nextTick();
    expect(highlight(view.state).waiting).toBe(false);
    expect(classes(view.state)).toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
    // Typing in it later does not ask again.
    view.dispatch(view.state.tr.insertText(" ", 1));
    expect(highlight(view.state).waiting).toBe(false);
  });

  it("loads every grammar to guess the language of an unlabelled block", async () => {
    const view = mount(stateOf(doc(code("<div class=\"a\">\n  <p>Hi</p>\n</div>", null), code("x = 1", "brainfuck"))));
    expect(highlight(view.state).waiting).toBe(true);
    await grammarsSettled();
    await nextTick();
    // Everything but the grammar that failed above.
    expect(lowlight.listLanguages().sort()).toEqual(Object.keys(GRAMMARS).filter((name) => name !== "sql").sort());
    expect(highlight(view.state).waiting).toBe(false);
    expect(classes(view.state).length).toBeGreaterThan(0);
    matchesFullHighlight(view.state);
  });

  it("knows every alias of each grammar before loading it", async () => {
    // Register each grammar in a fresh lowlight and catch the aliases it declares.
    const probe = createLowlight();
    for (const [name, grammar] of Object.entries(GRAMMARS)) {
      const { default: define } = await grammar.load();
      let own: string[] = [];
      probe.register(name, (hljs) => {
        const language = define(hljs);
        own = (language.aliases ?? []).map((alias) => alias.toLowerCase());
        return language;
      });
      expect(probe.registered(name)).toBe(true);
      for (const alias of own) expect(grammar.aliases, `${name}: ${alias}`).toContain(alias);
    }
  });
});
