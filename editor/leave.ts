// React removes an element at once, so what goes out softly is a copy of it.

/** Call it just before `element` is removed. `out`: its last picture. */
export function leaveCopy(element: HTMLElement, out: (still: boolean) => Keyframe[], ms = 120) {
  if (!element.parentElement?.isConnected || !element.offsetHeight || !element.animate) return;
  const copy = element.cloneNode(true) as HTMLElement;
  for (const one of [copy, ...Array.from(copy.querySelectorAll("[id]"))]) one.removeAttribute("id");
  copy.removeAttribute("role"); // it was read out already
  copy.inert = true;
  if (copy instanceof HTMLDialogElement) {
    copy.removeAttribute("open");
    copy.popover = "manual";
  }
  copy.style.animation = "none"; // or it would come in again
  copy.style.overflow = "hidden";
  element.before(copy);
  if (copy.popover) copy.showPopover?.(); // where the menus and dialogs are
  copy.scrollTop = element.scrollTop;
  const away = () => copy.remove();
  copy.animate(out(matchMedia("(prefers-reduced-motion: reduce)").matches), { duration: ms, easing: "ease-out" }).finished.then(away, away);
}
