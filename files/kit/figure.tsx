// A number in the bar below an editor, such as the sum of what is chosen. A press copies it.
import { useEffect, useState } from "react";
import { experimental_copyToClipboard as copyToClipboard } from "@get-bb/plugin-sdk/app";
import { Icon } from "../../editor/icons";

export function Figure({ name, value, wide }: { name: string; value: string; /** Left out where there is little room. */ wide?: boolean }) {
  const [copied, setCopied] = useState(0);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(0), 1200);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button type="button" tabIndex={-1} className={`bbmd-figure ${wide ? "bbmd-wide" : ""}`} title={`Copy ${value}`} data-copied={copied ? "" : undefined} onMouseDown={(event) => event.preventDefault()} onClick={() => void copyToClipboard({ text: value }).then((done) => done && setCopied((old) => old + 1))}>
      <span>{name}: </span><b>{value}</b>
      {copied ? <Icon key={copied} name="tick" className="bbmd-popped" /> : null}
    </button>
  );
}
