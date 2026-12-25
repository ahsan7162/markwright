// `bb markwright check`: will this file open for visual editing, and what in it can't be edited there?
// It opens the file just as the editor does, so the two can't disagree.
import { cliCommand, type BbPluginApi } from "@get-bb/plugin-sdk";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Editable, GateReason } from "../fidelity/document";
import { HOST_OPTION, hostOf, markdownPath, readText } from "./files";

const MAX_LINES = 20;

const FIXES: Partial<Record<GateReason, string>> = {
  "too-large": "Split it into smaller files.",
  mdx: "Put the code in a code block, or write the tag without {…}.",
};

/** What a node that is kept as its source is called. Undefined: the node is edited like any other. */
function keptAs({ type, attrs }: PMNode): string | undefined {
  if (type.name.startsWith("rawHtml")) return "raw HTML";
  if (!type.name.startsWith("rawText") || attrs.kind === "entity") return undefined;
  if (attrs.kind === "footnote" || String(attrs.raw).startsWith("[^")) return "footnotes";
  if (attrs.kind === "math") return "math blocks";
  if (attrs.kind === "source") return "blocks the editor can't write back exactly";
  return "links by name ([text][name] and [name]: url; write [text](url) instead)";
}

/** The parts of the document the user can't edit visually, each with the lines it is on. */
export function keptParts({ frontMatter, baseline }: Editable): Map<string, number[]> {
  const parts = new Map<string, number[]>();
  const add = (name: string, line: number) => {
    const lines = parts.get(name);
    if (!lines) parts.set(name, [line]);
    else if (lines.at(-1) !== line) lines.push(line);
  };
  const newlines = (text: string) => text.split("\n").length - 1;
  if (frontMatter) add("front matter", 1);
  let line = 1 + newlines(frontMatter) + newlines(baseline.lead);
  for (const { raw, trail, nodes } of baseline.segments) {
    let at = 0;
    let here = line; // the line `at` is on
    const look = (node: PMNode) => {
      const name = keptAs(node);
      if (!name) return;
      // In a list or a quote its other lines have something before them in the file.
      const start = String(node.attrs.raw).trim().split("\n")[0]!;
      const found = raw.indexOf(start, at);
      if (found >= 0) {
        here += newlines(raw.slice(at, found));
        at = found + start.length;
      }
      add(name, here);
    };
    for (const node of nodes) {
      look(node);
      node.descendants(look);
    }
    line += newlines(raw) + newlines(trail);
  }
  return parts;
}

export function registerCheck(bb: BbPluginApi) {
  return cliCommand({
    summary: "Say if a Markdown file will open for visual editing in Markwright, and why not",
    description:
      "Also lists what the user can see there but not edit visually, such as raw HTML, with its lines. It reads the file as saved, and changes nothing.\n" +
      "The exit code is 0 if the file opens for editing, and 1 if it doesn't.",
    positionals: [{ name: "file", description: "The .md, .markdown or .mdc file", required: true }],
    options: { host: HOST_OPTION },
    run: async ({ positionals, options }, { cwd, threadId }) => {
      const path = markdownPath(positionals.file, cwd);
      const text = await readText(bb, options.host ?? (await hostOf(bb, threadId)), path);
      if (text === null) return { exitCode: 1, stdout: `${path} doesn't open in Markwright: it isn't UTF-8 text.\n` };
      // Loaded here, not at the top: it is the whole editor, and bb would load it at every start.
      const { GATE_MESSAGES, mdxCode, openDocument } = await import("../fidelity/document");
      const opened = openDocument(text);
      if (!opened.ok) {
        const code = opened.reason === "mdx" ? `, at: ${mdxCode(text)}` : "";
        const lines = [`${path} opens read-only, because ${GATE_MESSAGES[opened.reason]}${code}`, FIXES[opened.reason], "Without a change, the user can edit it only as source."];
        return { exitCode: 1, stdout: `${lines.filter(Boolean).join("\n")}\n` };
      }
      const parts = [...keptParts(opened)].map(([name, lines]) => {
        const more = lines.length > MAX_LINES ? ` and ${lines.length - MAX_LINES} more` : "";
        return `- ${name}: line${lines.length > 1 ? "s" : ""} ${lines.slice(0, MAX_LINES).join(", ")}${more}\n`;
      });
      const rest = parts.length ? "These parts show as source, and a save keeps them as they are. Fine to leave, unless the user has to edit them:\n" : "";
      return { exitCode: 0, stdout: `${path} opens for visual editing.\n${rest}${parts.join("")}` };
    },
  });
}
