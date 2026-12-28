import { useLayoutEffect, useRef, type ReactNode } from "react";
import { leaveCopy } from "../editor/leave";

/** A bar above the text. It slides in, and out again: React removes it at once, so what slides out is a copy. */
export function Banner(props: { tone: "warning" | "info" | "error"; children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = bar.current!;
    return () => {
      const height = `${element.offsetHeight}px`;
      leaveCopy(element, (still) => [{ height, opacity: 1 }, still ? { height, opacity: 0 } : { height: 0, paddingBlock: 0, opacity: 0 }]);
    };
  }, []);
  const tone = props.tone === "error" ? "border-destructive/40 bbmd-shake" : props.tone === "warning" ? "border-amber-500/50" : "border-border";
  return (
    <div ref={bar} role={props.tone === "info" ? "status" : "alert"} className={`bbmd-banner flex flex-wrap items-center gap-2 border-b ${tone} bg-muted/40 px-4 py-2 text-sm`}>
      {props.children}
    </div>
  );
}
