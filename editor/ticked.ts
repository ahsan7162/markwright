// What a box answers when the user ticks it: a line sweeps across its text, and the last open box of a list
// throws confetti. Both are drawn over the page, which stays as it is, and are gone in under a second.
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** editor.css strikes the text through when this is at its end. */
const SWEEP_MS = 260;
export function sweep(box: Element) {
  const text = box.closest("li")?.querySelector(":scope > div > p");
  const app = box.closest(".bbmd-app");
  if (!text || !app || calm()) return;
  const lines: DOMRect[] = [];
  const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(walker.currentNode);
    lines.push(...Array.from(range.getClientRects()));
  }
  const all = lines.reduce((sum, { width }) => sum + width, 0);
  let before = 0;
  for (const { left, top, width, height } of all ? lines : []) {
    const line = document.createElement("i");
    line.setAttribute("aria-hidden", "true");
    line.style.cssText = `position:fixed;left:${left}px;top:${top + height * 0.55}px;width:${width}px;height:1px;z-index:50;pointer-events:none;background:var(--muted-foreground);transform-origin:0 0`;
    app.append(line);
    line.animate?.([{ transform: "scaleX(0)" }, { transform: "none" }], { delay: (before / all) * SWEEP_MS, duration: (width / all) * SWEEP_MS, fill: "both" });
    setTimeout(() => line.remove(), SWEEP_MS + 40);
    before += width;
  }
}

const COLORS = ["var(--primary)", "#3fb950", "#d29922", "#388bfd", "#db61a2"];
const PIECES = 26;
const LASTS_MS = 900;
/** What was celebrated since bb was opened: once is enough. */
const seen = new Set<string>();

/** The list that `box` is in, when every box of it is ticked now. The outermost one: what is nested belongs to it. */
export function finishedList(box: Element): HTMLElement | null {
  let list: HTMLElement | null = null;
  for (let at = box.closest<HTMLElement>('ul[data-type="taskList"]'); at; at = at.parentElement?.closest<HTMLElement>('ul[data-type="taskList"]') ?? null) list = at;
  const items = Array.from(list?.querySelectorAll<HTMLElement>("li[data-checked]") ?? []);
  return items.length > 1 && items.every(({ dataset }) => dataset.checked === "true") ? list : null;
}

export function celebrate(box: Element) {
  const list = finishedList(box);
  const key = list?.textContent ?? "";
  if (!list || seen.has(key) || calm()) return;
  seen.add(key);
  const { left, top, width, height } = box.getBoundingClientRect();
  const sky = document.createElement("div");
  sky.setAttribute("aria-hidden", "true");
  sky.className = "bbmd-confetti";
  sky.style.cssText = `position:fixed;left:${left + width / 2}px;top:${top + height / 2}px;z-index:50;pointer-events:none`;
  for (let i = 0; i < PIECES; i += 1) {
    const piece = document.createElement("i");
    piece.style.cssText = `position:absolute;width:6px;height:${i % 3 ? 4 : 9}px;border-radius:1px;background:${COLORS[i % COLORS.length]}`;
    sky.append(piece);
    const angle = (i / PIECES) * 2 * Math.PI + Math.random();
    const far = 40 + Math.random() * 60;
    const [x, y] = [Math.cos(angle) * far, Math.sin(angle) * far - 30];
    piece.animate?.(
      [{ transform: "none", opacity: 1 }, { transform: `translate(${x}px, ${y}px) rotate(${angle * 200}deg)`, opacity: 1, offset: 0.5 }, { transform: `translate(${x * 1.2}px, ${y + 70}px) rotate(${angle * 400}deg)`, opacity: 0 }],
      { duration: LASTS_MS - Math.random() * 200, easing: "cubic-bezier(0.2, 0.7, 0.4, 1)", fill: "forwards" },
    );
  }
  (box.closest(".bbmd-app") ?? document.body).append(sky);
  setTimeout(() => sky.remove(), LASTS_MS);
}
