// The ways out of the document: as formatted text to paste, and as a web page, for Word or on paper.
import { experimental_copyToClipboard as copyToClipboard, experimental_saveFile as saveFile, type useSdk } from "@get-bb/plugin-sdk/app";
import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "../editor/icons";
import { embedImages, pageOf, printPage, toHtml, wordFile } from "./export-file";
import { Panel } from "./Panel";
import type { ResolvedFile } from "./resolve-file";

type Way = "copy" | "html" | "word" | "print";
const WAYS: [Way, IconName, string, string][] = [
  ["copy", "copy", "Copy as rich text", "For an email or a cloud document. Only the selection, if there is one"],
  ["html", "web", "Save as HTML", "One file, with the images of this project in it"],
  ["word", "word", "Save for Word", "Word opens it. Save it as .docx there"],
  ["print", "print", "Print or save as PDF", "Choose “Save as PDF” in the print window"],
];

export function ExportBar(props: { sdk: ReturnType<typeof useSdk>; file: ResolvedFile; mdx: boolean; text(): string; selected(): string | null; onClose(): void }) {
  const [busy, setBusy] = useState<Way | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  /** What went well, for a moment. */
  const [did, setDid] = useState<Way | null>(null);
  useEffect(() => {
    if (!did) return;
    const timer = setTimeout(() => setDid(null), 1600);
    return () => clearTimeout(timer);
  }, [did]);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => void (shown.current = false);
  }, []);
  const run = async (way: Way) => {
    if (busy) return;
    setBusy(way);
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
    setBusy(null);
    setSaid(done.trim() || null);
    if (/^(Copied|Saved)/.test(done)) setDid(way);
  };
  return (
    <Panel
      label="Export"
      icon="export"
      onClose={props.onClose}
      body={
        <div className="bbmd-ways">
          {WAYS.map(([way, icon, label, text]) => (
            <button key={way} type="button" aria-label={label} title={text} disabled={busy !== null} data-busy={busy === way || undefined} className="bbmd-template" onClick={() => void run(way)}>
              <span aria-hidden className="bbmd-tile">
                <Icon key={String(did === way)} name={did === way ? "tick" : icon} className={did === way ? "bbmd-popped" : ""} />
              </span>
              <span>
                {label}
                <small>{text}</small>
              </span>
            </button>
          ))}
        </div>
      }
    >
      <strong>Export</strong>
      <span role="status" className="bbmd-panel-text">{busy ? "Working…" : said}</span>
    </Panel>
  );
}
