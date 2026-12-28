// The names of the buttons in a toolbar, with their shortcut, and which button a shortcut was.
import { experimental_ShortcutHint as ShortcutHint } from "@get-bb/plugin-sdk/app";
import { isMacOS } from "@tiptap/core";
import { useEffect, useRef, useState, type RefObject } from "react";

/** "Bold (⌘B)" → the words, and the keys. */
export function wordsAndKeys(title: string): [words: string, keys: string | null] {
  const match = /^(.*) \(([⌘⇧⌥].*)\)$/.exec(title);
  return match ? [match[1]!, match[2]!] : [title, null];
}
const here = (keys: string) => (isMacOS() ? keys : keys.replace("⌘", "Ctrl+").replace("⇧", "Shift+").replace("⌥", "Alt+"));
const spoken = (keys: string) => [...keys].map((key) => ({ "⌘": isMacOS() ? "Meta" : "Control", "⇧": "Shift", "⌥": "Alt" })[key] ?? key).join("+");

const REST_MS = 350;

/** Goes into the toolbar `bar`. `dom`: where the user types. `up`: above the buttons, for a bar at the bottom. */
export function Tips({ bar, dom, up = false }: { bar: RefObject<HTMLElement | null>; dom: HTMLElement; up?: boolean }) {
  const [tip, setTip] = useState<{ words: string; keys: string | null; x: number; y: number }>({ words: "", keys: null, x: 0, y: 0 });
  // Hidden, not removed: on a long page, every element added or removed makes bb restyle the whole page.
  const [shown, setShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const root = bar.current!;
    let on: Element | null = null;
    const hide = () => {
      clearTimeout(timer.current);
      on = null;
      setShown(false);
    };
    const over = (event: Event) => {
      const button = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-tip]:not([data-open] *)") : null;
      if (button === on) return;
      const soon = on !== null; // from one to the next, there is no wait
      clearTimeout(timer.current);
      on = button;
      if (!button) return setShown(false);
      // By touch, or with a click, nobody asks for its name.
      if (event.type === "focusin" && !button.matches(":focus-visible")) return;
      const show = () => {
        const [box, own] = [root.getBoundingClientRect(), button.getBoundingClientRect()];
        const [words, keys] = wordsAndKeys(button.dataset.tip!);
        setTip({ words, keys, x: Math.min(own.left - box.left, Math.max(0, box.width - 260)), y: up ? own.top - box.top - 6 : own.bottom - box.top + 6 });
        setShown(true);
      };
      if (soon) show();
      else timer.current = setTimeout(show, REST_MS);
    };
    const pressed = (event: KeyboardEvent) => {
      if (!(isMacOS() ? event.metaKey : event.ctrlKey)) return; // on a Mac, Ctrl moves the caret
      const keys = `⌘${event.shiftKey ? "⇧" : ""}${event.altKey ? "⌥" : ""}${event.key.toUpperCase()}`;
      const button = Array.from(root.querySelectorAll<HTMLElement>("[data-tip]")).find(({ dataset }) => wordsAndKeys(dataset.tip!)[1] === keys);
      button?.animate?.([{ backgroundColor: "color-mix(in srgb, var(--primary) 35%, transparent)" }, {}], { duration: 600, easing: "ease-out" });
    };
    root.addEventListener("pointerover", over);
    root.addEventListener("focusin", over);
    for (const type of ["pointerleave", "pointerdown", "focusout"]) root.addEventListener(type, hide);
    dom.addEventListener("keydown", pressed);
    return () => {
      hide();
      root.removeEventListener("pointerover", over);
      root.removeEventListener("focusin", over);
      for (const type of ["pointerleave", "pointerdown", "focusout"]) root.removeEventListener(type, hide);
      dom.removeEventListener("keydown", pressed);
    };
  }, [bar, dom, up]);
  return (
    // The button has its name for who can't see this.
    <div aria-hidden hidden={!shown} className="bbmd-tip" style={{ left: tip.x, top: tip.y, transform: up ? "translateY(-100%)" : undefined }}>
      {tip.words}
      {tip.keys ? <ShortcutHint shortcut={{ label: here(tip.keys), ariaKeyshortcuts: spoken(tip.keys) }} /> : null}
    </div>
  );
}
