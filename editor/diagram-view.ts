// A diagram over the whole window: drag to move it, pinch or ⌘-scroll to zoom. It is drawn a second time, in a
// dialog outside the document, because two pictures can't share the names inside one.
import type { Editor } from "@tiptap/core";
import { ReactRenderer } from "@tiptap/react";
import { MermaidPreview } from "./CodeBlockView";
import { iconMarkup } from "./icons";

const [MIN, MAX] = [0.1, 16];
const ROOM = 48;

export interface Spot {
  x: number;
  y: number;
  scale: number;
}

/** Zoom by `by`, with what is at (x, y) staying there. */
export function zoomAt(spot: Spot, by: number, x: number, y: number): Spot {
  const scale = Math.min(MAX, Math.max(MIN, spot.scale * by));
  const real = scale / spot.scale;
  return { scale, x: x - (x - spot.x) * real, y: y - (y - spot.y) * real };
}

/** All of it in the middle, as large as there is room for. */
export function fit(box: { width: number; height: number }, room: { width: number; height: number }): Spot {
  if (!box.width || !box.height) return { x: 0, y: 0, scale: 1 };
  const scale = Math.min(MAX, Math.max(MIN, Math.min((room.width - ROOM) / box.width, (room.height - ROOM) / box.height)));
  return { scale, x: (room.width - box.width * scale) / 2, y: (room.height - box.height * scale) / 2 };
}

export function openDiagram(editor: Editor, source: string, home: Element) {
  const dialog = document.createElement("dialog");
  dialog.className = "bbmd-full";
  dialog.setAttribute("aria-label", "Diagram");
  const stage = document.createElement("div");
  stage.className = "bbmd-full-stage";
  const picture = new ReactRenderer(MermaidPreview, { editor, props: { source } });
  const drawing = picture.element;
  stage.append(drawing);
  const bar = document.createElement("div");
  bar.className = "bbmd-full-bar";
  dialog.append(stage, bar);

  let spot: Spot = { x: 0, y: 0, scale: 1 };
  let touched = false;
  const show = (next: Spot) => {
    spot = next;
    drawing.style.transform = `translate(${spot.x}px, ${spot.y}px) scale(${spot.scale})`;
  };
  const all = () => {
    touched = false;
    show(fit({ width: drawing.offsetWidth, height: drawing.offsetHeight }, { width: stage.clientWidth, height: stage.clientHeight }));
  };
  const zoom = (by: number, x = stage.clientWidth / 2, y = stage.clientHeight / 2) => {
    touched = true;
    show(zoomAt(spot, by, x, y));
  };
  const button = (shown: string, title: string, run: () => void) => {
    const made = document.createElement("button");
    made.type = "button";
    made.className = "bbmd-tool";
    made.innerHTML = shown;
    made.title = title;
    made.setAttribute("aria-label", title);
    made.addEventListener("click", run);
    bar.append(made);
  };
  button(iconMarkup("minus"), "Zoom out (−)", () => zoom(1 / 1.4));
  button(iconMarkup("plus"), "Zoom in (+)", () => zoom(1.4));
  button("Fit", "Show all of it (0)", all);
  button(iconMarkup("close"), "Close (Esc)", () => dialog.close());

  dialog.addEventListener("keydown", (event) => {
    event.stopPropagation();
    const pan = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[event.key];
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "+" || event.key === "=") zoom(1.4);
    else if (event.key === "-") zoom(1 / 1.4);
    else if (event.key === "0") all();
    else if (pan) {
      touched = true;
      show({ ...spot, x: spot.x + pan[0]!, y: spot.y + pan[1]! });
    } else return;
    event.preventDefault();
  });
  stage.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const { left, top } = stage.getBoundingClientRect();
      // To the page, a pinch is a scroll with Ctrl.
      if (event.ctrlKey || event.metaKey) zoom(Math.exp(-event.deltaY / 150), event.clientX - left, event.clientY - top);
      else {
        touched = true;
        show({ ...spot, x: spot.x - event.deltaX, y: spot.y - event.deltaY });
      }
    },
    { passive: false },
  );
  stage.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    stage.setPointerCapture(event.pointerId);
    const from = { x: event.clientX - spot.x, y: event.clientY - spot.y };
    const move = (now: PointerEvent) => {
      touched = true;
      show({ ...spot, x: now.clientX - from.x, y: now.clientY - from.y });
    };
    stage.addEventListener("pointermove", move);
    stage.addEventListener("lostpointercapture", () => stage.removeEventListener("pointermove", move), { once: true });
  });

  // It is drawn a moment later, and the window can change.
  const sizes = new ResizeObserver(() => touched || all());
  sizes.observe(drawing);
  sizes.observe(stage);
  dialog.addEventListener("close", () => {
    sizes.disconnect();
    editor.off("destroy", close);
    picture.destroy();
    dialog.remove();
  });
  const close = () => dialog.close();
  editor.on("destroy", close);
  home.append(dialog);
  dialog.showModal();
}
