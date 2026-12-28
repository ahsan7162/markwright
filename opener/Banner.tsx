import type { ReactNode } from "react";
import { Icon } from "../editor/icons";
import { useFoldAway } from "./Panel";

/** A bar above the text. It slides in, and out again. */
export function Banner(props: { tone: "warning" | "info" | "error"; children: ReactNode }) {
  return (
    <div ref={useFoldAway()} role={props.tone === "info" ? "status" : "alert"} className={`bbmd-banner bbmd-banner-${props.tone} ${props.tone === "error" ? "bbmd-shake" : ""}`}>
      <Icon name={props.tone === "info" ? "callout-note" : "callout-warning"} />
      <div>{props.children}</div>
    </div>
  );
}
