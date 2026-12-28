// The ways out of the document: as formatted text to paste, and as a web page, for Word or on paper.
import { experimental_copyToClipboard as copyToClipboard, experimental_saveFile as saveFile, type useSdk } from "@get-bb/plugin-sdk/app";
import { useEffect, useRef, useState } from "react";
import { embedImages, pageOf, printPage, toHtml, wordFile } from "./export-file";
import type { ResolvedFile } from "./resolve-file";

type Way = "copy" | "html" | "word" | "print";
const WAYS: [Way, string, string][] = [
  ["copy", "Copy as rich text", "For an email or a document in the cloud. Only what is selected, when something is"],
  ["html", "Save as HTML", "One file, with the images of this project in it"],
  ["word", "Save for Word", "Word opens it. Save it as .docx there"],
  ["print", "Print or save as PDF", "Choose “Save as PDF” in the print window"],
];

export function ExportBar(props: { sdk: ReturnType<typeof useSdk>; file: ResolvedFile; mdx: boolean; text(): string; selected(): string | null; onClose(): void }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => void (shown.current = false);
  }, []);
  const run = async (way: Way) => {
    if (busy) return;
    setBusy(true);
    setSaid(null);
    let done = "";
    try {
      const part = way === "copy" ? props.selected() : null;
      const markdown = part ?? props.text();
      const body = toHtml(markdown, props.mdx);
      const left = await embedImages(body, props.sdk, props.file);
      const name = props.file.absPath.split("/").pop()!.replace(/\.[^.]+$/, "");
      if (way === "copy") done = (await copyToClipboard({ text: markdown, html: body.innerHTML })) ? `Copied ${part === null ? "the whole document" : "what is selected"}.` : "Couldn't copy.";
      else if (way === "print") done = (await printPage(pageOf(body, name))) ? "" : "Printing isn't possible here. Save it as HTML, and print that in your browser.";
      else {
        const blob = way === "html" ? new Blob([pageOf(body, name)], { type: "text/html" }) : new Blob([wordFile(body, name)], { type: "application/msword" });
        done = (await saveFile({ fileName: `${name}.${way === "html" ? "html" : "doc"}`, blob })) === "started" ? "Saved to your downloads." : "Couldn't save the file.";
      }
      if (left) done += ` ${left} ${left === 1 ? "image isn't" : "images aren't"} in it.`;
    } catch (cause) {
      done = `That didn't work: ${cause instanceof Error ? cause.message : String(cause)}`;
    }
    if (!shown.current) return;
    setBusy(false);
    setSaid(done.trim() || null);
  };
  return (
    <div role="region" aria-label="Export" className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-xs">
      {WAYS.map(([way, label, title]) => (
        <button key={way} type="button" disabled={busy} title={title} className="rounded border border-border px-2 py-0.5 hover:bg-state-hover disabled:opacity-50" onClick={() => void run(way)}>
          {label}
        </button>
      ))}
      <span role="status" className="min-w-0 flex-1 text-muted-foreground">{said?.startsWith("Copied") && !busy ? <svg aria-hidden className="bbmd-tick" viewBox="0 0 12 12"><path d="M2.5 6.5 5 9l4.5-5.5" /></svg> : null}{busy ? "Working…" : said}</span>
      <button type="button" className="rounded px-2 py-0.5 hover:bg-state-hover" onClick={props.onClose}>
        Close
      </button>
    </div>
  );
}
