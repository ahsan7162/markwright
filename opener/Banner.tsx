import { useLayoutEffect, useRef, type ReactNode } from "react";

/** A bar above the text. It slides in, and out again: React removes it at once, so what slides out is a copy. */
export function Banner(props: { tone: "warning" | "info" | "error"; children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = bar.current!;
    return () => {
      const { parentElement, offsetHeight } = element;
      if (!parentElement?.isConnected || !offsetHeight || !element.animate) return;
      const copy = element.cloneNode(true) as HTMLElement;
      copy.removeAttribute("role"); // it was read out already
      copy.inert = true;
      copy.classList.remove("bbmd-banner", "bbmd-shake");
      copy.style.overflow = "hidden";
      element.before(copy);
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      copy.animate([{ height: `${offsetHeight}px`, opacity: 1 }, { height: still ? `${offsetHeight}px` : 0, paddingBlock: still ? undefined : 0, opacity: 0 }], { duration: 120, easing: "ease-out" }).finished.then(
        () => copy.remove(),
        () => copy.remove(),
      );
    };
  }, []);
  const tone = props.tone === "error" ? "border-destructive/40 bbmd-shake" : props.tone === "warning" ? "border-amber-500/50" : "border-border";
  return (
    <div ref={bar} role={props.tone === "info" ? "status" : "alert"} className={`bbmd-banner flex flex-wrap items-center gap-2 border-b ${tone} bg-muted/40 px-4 py-2 text-sm`}>
      {props.children}
    </div>
  );
}
