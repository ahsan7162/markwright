// The document on paper, or as a PDF.
import { printPage } from "../../opener/export-file";
import type { Doc } from "./commands";
import { sheetOf } from "./sheet";

/** Returns what went wrong. */
export async function print({ view, file }: Doc, scope: string): Promise<string | null> {
  const text = view.dom.cloneNode(true) as HTMLElement;
  // What only the screen has, and the pictures that were not near it yet.
  text.querySelectorAll(".bbmd-doc-mark, .bbmd-doc-image > i").forEach((element) => element.remove());
  text.querySelectorAll("[contenteditable]").forEach((element) => element.removeAttribute("contenteditable"));
  const pictures = Array.from(text.querySelectorAll<HTMLImageElement>(".bbmd-doc-image > img"));
  let index = 0;
  view.state.doc.descendants((node) => {
    if (node.type.name !== "image") return;
    const url = file.picture(node.attrs.path);
    if (url && pictures[index]) pictures[index]!.src = url;
    index += 1;
  });
  const rules = Array.from(document.styleSheets).flatMap((sheet) => {
    try {
      return Array.from(sheet.cssRules).filter((rule) => rule.cssText.includes(".bbmd-doc-")).map((rule) => rule.cssText);
    } catch {
      return []; // from another place
    }
  });
  const { page } = file;
  const holder = document.createElement("div");
  holder.className = `${scope} bbmd-doc-print`;
  holder.append(text);
  const ok = await printPage(`<!doctype html><meta charset="utf-8"><style>${rules.join("\n")}\n${sheetOf(file, `.${scope}`)}
@page{size:${page.width}pt ${page.height}pt;margin:${page.top}pt ${page.right}pt ${page.bottom}pt ${page.left}pt}
:root{color-scheme:light;--bbmd-doc-ink:#000;--border:#ccc;--muted-foreground:#666;--primary:#06c}body{margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.bbmd-doc-text > *{content-visibility:visible!important}.bbmd-doc-break{display:block!important;height:0!important;margin:0!important;break-after:page}.bbmd-doc-break:is([data-label*="same page"],[data-label^="Column"]){break-after:auto}.bbmd-doc-break::before,.bbmd-doc-edge::after{content:none!important}.bbmd-doc-edge{margin:0 0 18px!important;border:0!important}[data-brk]{break-before:page}.bbmd-doc-commented{background:none!important;box-shadow:none!important}[data-brk]{border:0!important}</style>${holder.outerHTML}`);
  return ok ? null : "This place can't print. Open the file in Word to print it.";
}
