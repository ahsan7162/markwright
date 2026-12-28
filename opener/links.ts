// The files a link can lead to, and whether they are there.
import type { useSdk } from "@get-bb/plugin-sdk/app";
import type { LinkIdea, Links } from "../editor/broken-links";
import { hasName, headingsIn, nameIn, type Heading } from "../editor/headings";
import { isMissing } from "./document-session";
import { joinInside, MARKDOWN_FILE, type ResolvedFile } from "./resolve-file";

type Sdk = ReturnType<typeof useSdk>;

const MOST = 8;
/** Each file is a read. */
const MAX_LINKS = 100;
/** So long an answer counts. */
const FRESH_MS = 30_000;

const isAddress = (href: string) => /^(?:[a-z][a-z\d+.-]*:|\/\/|www\.)/i.test(href);
/** As a link can hold it. */
const encoded = (path: string) => path.replace(/[\s()<>[\]#?%\\:"]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);

/** The way from the folder `from` to the file `to`, both from the same top folder. */
export function wayTo(from: string, to: string): string {
  const [here, there] = [from.split("/").filter(Boolean), to.split("/").filter(Boolean)];
  let same = 0;
  while (same < here.length && same < there.length - 1 && here[same] === there[same]) same += 1;
  return [...here.slice(same).map(() => ".."), ...there.slice(same)].join("/");
}

export function linksOf(sdk: Sdk, file: ResolvedFile): Links {
  const root = file.rootPath.replace(/\/+$/, "");
  const isHost = file.target.kind === "host";

  /** Null: nobody can tell from here. A site may have its own idea of `/`, and what is above the project may be a web page (`../../issues`). */
  function pathOf(href: string): string | null {
    let path = href.split(/[?#]/)[0]!;
    if (!path || isAddress(href) || /[{}<>$]/.test(path) || (isHost && path.startsWith("/"))) return null;
    try {
      path = decodeURIComponent(path);
      return joinInside(isHost ? "/" : root, path.startsWith("/") ? path : `${isHost ? file.dir : file.dir.slice(root.length)}/${path}`);
    } catch {
      return null;
    }
  }

  const known = new Map<string, { at: number; found: Promise<Heading[] | boolean> }>();
  /** Its headings when it is Markdown, else whether it is there. */
  function lookAt(path: string): Promise<Heading[] | boolean> {
    const last = known.get(path);
    if (last && Date.now() - last.at < FRESH_MS) return last.found;
    const found = sdk.files.read({ hostId: file.hostId, path }).then(
      ({ content }) => (MARKDOWN_FILE.test(path) ? headingsIn(content) : true),
      (cause: unknown) => !isMissing(cause), // a folder, or closed to bb: something is there
    );
    known.set(path, { at: Date.now(), found });
    return found;
  }

  async function leadsNowhere(href: string): Promise<boolean> {
    const path = pathOf(href);
    if (!path) return false;
    const found = await lookAt(path);
    // On a site, `guide` and `guide.html` are made from guide.md.
    if (found === false) return !/(?:\/[^./]+|\.html?)$/.test(path) || (await lookAt(path.replace(/\.html?$/, "") + ".md")) === false;
    const name = nameIn(href);
    return Array.isArray(found) && name !== null && !hasName(found, name);
  }

  return {
    async suggest(typed) {
      if (isAddress(typed)) return [];
      const at = typed.indexOf("#");
      if (at >= 0) {
        const path = pathOf(typed);
        const found = path && (await lookAt(path));
        const part = typed.slice(at + 1).toLowerCase();
        if (!Array.isArray(found)) return [];
        return found.filter(({ id, text }) => text && (id.includes(part) || text.toLowerCase().includes(part))).slice(0, MOST).map(({ id, text }) => ({ href: `${typed.slice(0, at)}#${id}`, label: text, hint: `#${id}` }));
      }
      const query = typed.replace(/^(?:\.{0,2}\/)+/, "");
      if (!query) return [];
      const { files } = await sdk.files.list({ hostId: file.hostId, path: file.rootPath, query, limit: MOST + 1 });
      const own = file.absPath.slice(root.length + 1);
      return files.filter(({ path }) => path !== own).slice(0, MOST).map(({ path, name }): LinkIdea => ({ href: encoded(wayTo(file.dir.slice(root.length), path)), label: name, hint: path.slice(0, -name.length - 1) }));
    },
    async missing(hrefs) {
      const files = hrefs.filter((href) => pathOf(href) !== null).slice(0, MAX_LINKS);
      const nowhere = await Promise.all(files.map(leadsNowhere));
      return new Set(files.filter((_, i) => nowhere[i]));
    },
  };
}
