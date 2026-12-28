// The tool that makes a site of these files, by its settings file: it says which components there are, and Docusaurus
// reads `.md` files as MDX, too.
import type { useSdk } from "@get-bb/plugin-sdk/app";
import type { DocsTool } from "../editor/component-catalog";
import { dirname, joinInside, type ResolvedFile } from "./resolve-file";

type Sdk = ReturnType<typeof useSdk>;

/** Opening a file doesn't wait longer for this. */
const WAIT_MS = 400;
const FRESH_MS = 5 * 60_000;

const TOOLS: { tool: DocsTool; query: string; name: RegExp; has?: RegExp; not?: RegExp }[] = [
  // `format: "detect"`, or "md": there `.md` files are plain Markdown.
  { tool: "docusaurus", query: "docusaurus.config", name: /^docusaurus\.config\.[cm]?[jt]s$/, not: /\bformat\s*:\s*["'](?:detect|md)["']/ },
  { tool: "mintlify", query: "docs.json", name: /^docs\.json$/, has: /mintlify|"navigation"/ },
  { tool: "mintlify", query: "mint.json", name: /^mint\.json$/ },
  { tool: "starlight", query: "astro.config", name: /^astro\.config\.[cm]?[jt]s$/, has: /starlight/ },
  { tool: "nextra", query: "next.config", name: /^next\.config\.[cm]?[jt]s$/, has: /nextra/ },
  { tool: "fumadocs", query: "source.config", name: /^source\.config\.[cm]?[jt]s$/, has: /fumadocs/ },
];

interface Found {
  tool: DocsTool;
  /** It reads `.md` as MDX. */
  allMdx: boolean;
}
const known = new Map<string, { at: number; found: Found | null }>();
const keyOf = (file: ResolvedFile) => `${file.hostId}\n${file.dir}\n${/\.mdx$/i.test(file.absPath)}`;

/** What `findTool` found. */
export const toolOf = (file: ResolvedFile | null | undefined): Found | null => (file && known.get(keyOf(file))?.found) || null;

/** Look for the tool of `file`. Never fails: without an answer the file opens by its name. */
export async function findTool(sdk: Sdk, file: ResolvedFile): Promise<void> {
  const isMdx = /\.mdx$/i.test(file.absPath);
  const last = known.get(keyOf(file));
  if (file.target.kind !== "workspace" || (!isMdx && !/\.md$/i.test(file.absPath)) || (last && Date.now() - last.at < FRESH_MS)) return;
  const root = file.rootPath.replace(/\/+$/, "");
  const look = async () => {
    const places = await Promise.all(
      TOOLS.filter(({ tool }) => isMdx || tool === "docusaurus").map(async (one) => {
        const { files } = await sdk.files.list({ hostId: file.hostId, path: file.rootPath, query: one.query, limit: 20 });
        return files.flatMap(({ path }) => {
          const at = joinInside(root, path);
          const dir = dirname(at);
          return one.name.test(at.slice(dir.length + 1)) && `${file.dir}/`.startsWith(`${dir}/`) ? [{ ...one, at, depth: dir.length }] : [];
        });
      }),
    );
    let found: Found | null = null;
    // The nearest one is that of this file.
    for (const { tool, at, has, not } of places.flat().sort((a, b) => b.depth - a.depth)) {
      const content = has || not ? (await sdk.files.read({ hostId: file.hostId, path: at, rootPath: file.rootPath })).content : "";
      if (has && !has.test(content)) continue;
      found = { tool, allMdx: tool === "docusaurus" && !not!.test(content) };
      break;
    }
    known.set(keyOf(file), { at: Date.now(), found });
  };
  await Promise.race([look().catch(() => {}), new Promise((resolve) => setTimeout(resolve, WAIT_MS))]);
}
