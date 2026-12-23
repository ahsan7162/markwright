// Tiptap's checklist item names its checkbox after the item's text, and replaces that
// hidden label's text node on every keystroke in the item. Where the page has broad
// `:has()` styles, putting any node into it makes the browser work out the styles of
// everything around it again. In bb that can be the whole document: about 100 ms a key
// in a 2 MB plan. Writing into the text node that is already there doesn't do that.
import { TaskItem } from "@tiptap/extension-list";

/** Make `element.textContent = …` write into the element's one text node instead of replacing it. */
function keepTextNode(element: Element): void {
  const text = element.firstChild;
  if (!(text instanceof Text) || text.nextSibling) return;
  Object.defineProperty(element, "textContent", {
    configurable: true,
    get: () => text.data,
    set(value: string | null) {
      if (text.data !== (value ?? "")) text.data = value ?? "";
    },
  });
}

export const QuietTaskItem = TaskItem.extend({
  addNodeView() {
    const create = this.parent?.();
    if (!create) return null;
    return (props) => {
      const view = create(props);
      const label = (view.dom as HTMLElement).querySelector(":scope > label > span");
      if (label) keepTextNode(label);
      return view;
    };
  },
});
