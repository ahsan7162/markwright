// Images that are pasted or dropped. The opener saves them next to the file (../opener/images.ts). Until that
// is done, a note stands where they go; only then they come into the text, so it never has a link to nothing.
import { Extension, type Editor } from "@tiptap/core";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, Selection, TextSelection } from "@tiptap/pm/state";
import { dropPoint } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { blockStep } from "./blocks";

export interface SavedImage {
  src: string;
  alt: string;
}
/** Saves the files, and gives those it could to `insert`. False: there is no place for them any more. Tells the user what failed. */
export type SaveImages = (files: File[], insert: (images: SavedImage[]) => boolean) => Promise<void>;

/** The files to add, when they are what was copied or dragged. Excel and Word also give a picture of the text: then it's the text. */
export function filesIn(data: DataTransfer | null): File[] {
  const files = Array.from(data?.files ?? []);
  if (!data || !files.length) return [];
  const html = data.getData("text/html");
  // An image from a web page comes as `<img>`, too.
  if (html) return new DOMParser().parseFromString(html, "text/html").body.textContent!.trim() ? [] : files;
  // Finder adds the names of the files.
  const names = new Set(files.map(({ name }) => name.normalize()));
  const lines = data.getData("text/plain").split(/[\r\n]+/).filter((line) => line.trim());
  return lines.every((line) => names.has(line.trim().split("/").at(-1)!.normalize())) ? files : [];
}

interface Place {
  id: object;
  from: number;
  to: number;
}
const pluginKey = new PluginKey<Place[]>("bbmdSavingImages");

export const SavingImages = Extension.create({
  name: "bbmdSavingImages",
  addProseMirrorPlugins: () => [
    new Plugin<Place[]>({
      key: pluginKey,
      state: {
        init: () => [],
        apply(tr, places) {
          const action = tr.getMeta(pluginKey) as { add: Place } | { over: object } | undefined;
          // What is typed right there comes after the image.
          const moved = tr.docChanged && places.length ? places.map(({ id, from, to }) => ({ id, from: tr.mapping.map(from, from < to ? 1 : -1), to: tr.mapping.map(to, -1) })) : places;
          if (!action) return moved;
          return "add" in action ? [...moved, action.add] : moved.filter(({ id }) => id !== action.over);
        },
      },
      props: {
        decorations(state) {
          const places = pluginKey.getState(state)!;
          if (!places.length) return null;
          const note = () => Object.assign(document.createElement("span"), { className: "bbmd-saving-image", textContent: "Saving image…" });
          return DecorationSet.create(state.doc, places.map(({ to }) => Decoration.widget(to, note, { side: 1, key: "saving" })));
        },
      },
    }),
  ],
});

/** Where an image dropped at `pos` goes: into the text there, or else as a paragraph of its own. Code can't hold one. */
function placeFor(doc: PMNode, pos: number): number {
  const $pos = doc.resolve(pos);
  if ($pos.parent.isTextblock) return $pos.parent.type.spec.code ? $pos.after() : pos;
  return dropPoint(doc, pos, new Slice(Fragment.from(doc.type.schema.nodes.paragraph!.create()), 0, 0)) ?? pos;
}

/** Save the files, and put them at `pos`, or in place of what is selected. */
export async function addImages(editor: Editor, files: File[], save: SaveImages, pos?: number) {
  const { doc, selection } = editor.state;
  const replaced = pos === undefined && selection instanceof TextSelection && !selection.empty && !selection.$from.parent.type.spec.code;
  const at = replaced ? selection.from : placeFor(doc, pos ?? (selection instanceof TextSelection ? selection : Selection.near(selection.$to)).from);
  const id = {};
  editor.view.dispatch(editor.state.tr.setMeta(pluginKey, { add: { id, from: at, to: replaced ? selection.to : at } }));
  try {
    await save(files, (images) => {
      const place = editor.isDestroyed ? undefined : pluginKey.getState(editor.state)?.find((other) => other.id === id);
      if (!place) return false;
      const { schema, tr } = editor.state;
      const nodes = images.flatMap((image, i) => [...(i ? [schema.text(" ")] : []), schema.nodes.image!.create(image)]);
      const isText = tr.doc.resolve(place.from).parent.isTextblock;
      tr.replaceRange(place.from, place.to, new Slice(Fragment.from(isText ? nodes : schema.nodes.paragraph!.create(null, nodes)), 0, 0));
      if (!tr.docChanged) return false;
      editor.view.dispatch(blockStep(tr.setMeta(pluginKey, { over: id })));
      return true;
    });
  } finally {
    if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(pluginKey, { over: id }));
  }
}
