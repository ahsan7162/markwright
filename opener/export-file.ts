// The document for other programs: as formatted text on the clipboard, as a web page, for Word, and on paper.
import type { useSdk } from "@get-bb/plugin-sdk/app";
import { Marked, type Tokens } from "marked";
import { CALLOUT_MARKER } from "../editor/callouts";
import { cleanHtml } from "../editor/html";
import { definitionLabel, FOOTNOTE } from "../editor/marked";
import { HIGHLIGHT } from "../editor/small-marks";
import { splitFile } from "../fidelity/text";
import { joinRelative, type ResolvedFile } from "./resolve-file";

/** Lines of code in an MDX file. Only its build knows what they do. */
const MDX_CODE = /^(?:import|export)\s[^\n]*(?:\n(?!\s*\n)[^\n]*)*(?:\n|$)/;

/** What `markdown` looks like, without what only Markwright shows: a diagram stays its source, and so does a formula. */
export function toHtml(markdown: string, mdx = false): HTMLElement {
  const notes = new Map<string, string>();
  const used: string[] = [];
  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: { checkbox: ({ checked }) => (checked ? "☑ " : "☐ ") },
    extensions: [
      {
        name: "note",
        level: "block",
        tokenizer(src) {
          const raw = (mdx && MDX_CODE.exec(src)?.[0]) || FOOTNOTE.exec(src)?.[0];
          if (!raw) return undefined;
          const label = definitionLabel(raw);
          if (label) notes.set(label, raw.replace(/^[^\]]*\]:[ \t]*/, "").replace(/\n(?: {4}|\t)/g, "\n").trim());
          return { type: "note", raw };
        },
        renderer: () => "",
      },
      {
        name: "noteNumber",
        level: "inline",
        start: (src) => src.indexOf("[^"),
        tokenizer(src) {
          const raw = /^\[\^[^[\]\\\s]+\]/.exec(src)?.[0];
          return raw ? { type: "noteNumber", raw, label: raw.slice(1, -1).toLowerCase() } : undefined;
        },
        renderer({ raw, label }: Tokens.Generic) {
          if (!notes.has(label)) return raw;
          if (!used.includes(label)) used.push(label);
          return `<sup>${used.indexOf(label) + 1}</sup>`;
        },
      },
      {
        name: "highlight",
        level: "inline",
        start: (src) => src.indexOf("=="),
        tokenizer(src) {
          const match = HIGHLIGHT.exec(src);
          return match ? { type: "highlight", raw: match[0], tokens: this.lexer.inlineTokens(match[1]!) } : undefined;
        },
        renderer({ tokens }: Tokens.Generic) {
          return `<mark>${this.parser.parseInline(tokens!)}</mark>`;
        },
      },
    ],
  });
  let html = marked.parse(splitFile(markdown).body) as string;
  if (used.length) {
    // A footnote can have others in it.
    let list = "";
    for (let i = 0; i < used.length; i += 1) list += `<li>${marked.parseInline(notes.get(used[i]!)!) as string}</li>`;
    html += `<hr><ol>${list}</ol>`;
  }
  const body = cleanHtml(html);
  body.querySelectorAll("blockquote > p:first-child").forEach((first) => {
    const text = first.firstChild;
    const match = text?.nodeType === Node.TEXT_NODE ? CALLOUT_MARKER.exec(text.textContent!) : null;
    if (!match) return;
    text!.textContent = text!.textContent!.slice(match[0].length).replace(/^\s+/, "");
    const name = document.createElement("strong");
    name.textContent = match[1]![0]!.toUpperCase() + match[1]!.slice(1).toLowerCase();
    first.prepend(name, document.createElement("br"));
  });
  return body;
}

type Sdk = ReturnType<typeof useSdk>;
/** Together, as the page is made in memory. */
const MAX_IMAGES = 30 * 1024 * 1024;
const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml" };

/** Put the project's own images into the page, so that it can be moved and sent. The number of those that aren't in it. */
export async function embedImages(body: HTMLElement, sdk: Sdk, file: ResolvedFile): Promise<number> {
  let [left, size] = [0, 0];
  for (const image of Array.from(body.querySelectorAll("img"))) {
    const src = image.getAttribute("src") ?? "";
    if (!src || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src)) continue;
    let path = src.split(/[?#]/)[0]!;
    try {
      path = decodeURIComponent(path);
    } catch {
      // as it is
    }
    const folder = file.dir === file.rootPath ? "" : file.dir.slice(file.rootPath.length + 1);
    const inProject = path.startsWith("/") ? null : joinRelative(folder, path);
    const type = TYPES[/\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? ""];
    const read = inProject && type ? await sdk.files.read({ hostId: file.hostId, path: `${file.rootPath}/${inProject}`, rootPath: file.rootPath }).catch(() => null) : null;
    if (!read || (size += read.sizeBytes) > MAX_IMAGES) {
      left += 1;
      continue;
    }
    image.setAttribute("src", read.contentEncoding === "base64" ? `data:${type};base64,${read.content}` : `data:${type};charset=utf-8,${encodeURIComponent(read.content)}`);
  }
  return left;
}

const STYLE = `body{max-width:46rem;margin:2rem auto;padding:0 1rem;font:16px/1.6 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif;color:#1f2328}
h1,h2{border-bottom:1px solid #d1d9e0;padding-bottom:.2em}img{max-width:100%}table{border-collapse:collapse}th,td{border:1px solid #d1d9e0;padding:4px 10px}
pre{background:#f6f8fa;padding:12px;white-space:pre-wrap;overflow-wrap:anywhere}code{font-family:Menlo,Consolas,monospace;font-size:.9em}blockquote{margin-left:0;padding-left:1em;border-left:4px solid #d1d9e0;color:#59636e}
@media print{body{max-width:none;margin:0;padding:0}h1,h2,h3{break-after:avoid}pre,table,img,blockquote{break-inside:avoid}}`;

const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");

export const pageOf = (body: HTMLElement, title: string) =>
  `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width">\n<title>${escaped(title)}</title>\n<style>${STYLE}</style>\n</head>\n<body>\n${body.innerHTML}\n</body>\n</html>\n`;

/** Word reads a web page with its images in one file (MHTML), and saves it as its own format after that. */
export function wordFile(body: HTMLElement, title: string): string {
  const copy = body.cloneNode(true) as HTMLElement;
  const parts: string[] = [];
  copy.querySelectorAll("img").forEach((image) => {
    const match = /^data:([^;,]+);base64,(.*)$/s.exec(image.getAttribute("src") ?? "");
    if (!match) return;
    const place = `file:///markwright/image-${parts.length + 1}.${match[1]!.split("/")[1]!.split("+")[0]}`;
    parts.push(`Content-Location: ${place}\r\nContent-Transfer-Encoding: base64\r\nContent-Type: ${match[1]}\r\n\r\n${match[2]!.replace(/.{76}/g, "$&\r\n")}\r\n`);
    image.setAttribute("src", place);
  });
  const bytes = new TextEncoder().encode(pageOf(copy, title));
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const page = `Content-Location: file:///markwright/document.htm\r\nContent-Transfer-Encoding: base64\r\nContent-Type: text/html; charset="utf-8"\r\n\r\n${btoa(text).replace(/.{76}/g, "$&\r\n")}\r\n`;
  const line = "----=_markwright";
  return `MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary="${line}"; type="text/html"\r\n\r\n${[page, ...parts].map((part) => `--${line}\r\n${part}\r\n`).join("")}--${line}--\r\n`;
}

/** Opens the print window, where every system can also save a PDF. False: this place can't print. */
export function printPage(page: string): Promise<boolean> {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-same-origin allow-modals"); // no scripts
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
    frame.onload = () => {
      const target = frame.contentWindow;
      // Without the event, it stays until the next one.
      target?.addEventListener("afterprint", () => setTimeout(() => frame.remove(), 1000));
      try {
        target!.focus();
        target!.print();
        resolve(true);
      } catch {
        frame.remove();
        resolve(false);
      }
    };
    frame.srcdoc = page;
    document.querySelectorAll("iframe[data-markwright-print]").forEach((old) => old.remove());
    frame.dataset.markwrightPrint = "";
    document.body.append(frame);
  });
}
