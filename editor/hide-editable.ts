// Keep React from reading the whole document before every update.
//
// Before each commit, in any React root on the page, React checks whether the focused
// element's `contentEditable` property is "true". If it is, React walks every DOM node
// inside it to work out the caret's text offset, in case the commit moves the focus
// (react-dom's getSelectionInformation). bb draws plugins inside its own React app, so
// with the caret in a 1 MB document every bb update anywhere cost about 9 ms, and every
// keystroke paid it again.
//
// So the editor's root answers "inherit" there instead of "true". Nothing else changes:
//   - the browser edits by the `contenteditable` attribute, which stays "true";
//   - ProseMirror reads this property only on nodes inside the root, to find "false";
//   - React still gives the focus back if a commit takes it, and only skips restoring
//     the caret offset, which ProseMirror restores itself when it gets the focus.

/** Hide that `root` is editable from code that reads the property. Returns the undo. */
export function hideEditable(root: HTMLElement): () => void {
  const real = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "contentEditable");
  if (!real?.get || !real.set) return () => {}; // jsdom has no such property
  const { get, set } = real;
  Object.defineProperty(root, "contentEditable", {
    configurable: true,
    enumerable: true,
    get(this: HTMLElement) {
      const value: unknown = get.call(this);
      return value === "true" ? "inherit" : value;
    },
    set(this: HTMLElement, value: string) {
      set.call(this, value);
    },
  });
  return () => {
    Reflect.deleteProperty(root, "contentEditable");
  };
}
