// What is worth knowing about a file that steers agents: CLAUDE.md, AGENTS.md, SKILL.md or a Cursor rule.
// It only reads. Anything wrong is a warning, never a change to the file.
import { importsIn } from "../editor/imports";
import { createMarked } from "../editor/marked";
import { splitFile } from "../fidelity/text";
import { joinInside, type ResolvedFile } from "./resolve-file";

export type AgentFile = "claude" | "agents" | "skill" | "cursor";

/** Exactly these names, as agents look for them: docs/agents.md is a document about agents. */
export function agentFileAt(path: string): AgentFile | null {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (name === "CLAUDE.md" || name === "CLAUDE.local.md") return "claude";
  if (name === "AGENTS.md") return "agents";
  if (name === "SKILL.md") return "skill";
  return /\.mdc$/i.test(name) ? "cursor" : null;
}

/**
 * The top-level fields of front matter, each on one line.
 * shortcut: it reads lines, not YAML, as `globs: *.ts` in a Cursor rule isn't YAML. Those that can be edited are read in editor/front-matter.ts.
 */
export function fieldsOf(frontMatter: string): Map<string, string> {
  const fields = new Map<string, string>();
  const blocks = new Set<string>(); // of text, after `>` or `|`: `#` starts no comment there
  let last: string | null = null;
  for (const line of frontMatter.trimEnd().split("\n").slice(1, -1)) {
    const field = /^([\w-]+):(?:\s+(.*))?$/.exec(line);
    if (field) {
      last = field[1]!;
      const block = /^[>|][-+\d]*\s*(?:#.*)?$/.test(field[2] ?? "");
      if (block) blocks.add(last);
      fields.set(last, block ? "" : (field[2] ?? "").trim());
    } else if (last && !line.startsWith("#")) fields.set(last, `${fields.get(last)} ${line.trim()}`.trim());
  }
  for (const [name, value] of fields) {
    if (blocks.has(name)) continue;
    const quoted = /^(["'])(.*)\1\s*(?:#.*)?$/.exec(value);
    fields.set(name, quoted ? quoted[2]!.trim() : value.replace(/(?:^|\s+)#.*$/, ""));
  }
  return fields;
}

/** Anthropic's advice for CLAUDE.md (code.claude.com/docs/en/memory). */
const MAX_CLAUDE_LINES = 200;
/** agentskills.io/specification */
const MAX_NAME = 64;
const MAX_DESCRIPTION = 1024;

export interface AgentFacts {
  title: string;
  /** Fields to show. Null: the file doesn't have it. */
  fields: { name: string; value: string | null }[];
  notes: string[];
  warnings: string[];
}

/** `folder`: the name of the folder it is in, null when that name says nothing. */
export function factsOf(kind: AgentFile, text: string, folder: string | null): AgentFacts {
  const fields = fieldsOf(splitFile(text).frontMatter);
  const show = (...names: string[]) => names.map((name) => ({ name, value: fields.get(name) || null }));
  const lines = text.replace(/\n$/, "").split("\n").length;
  const length = `${lines} ${lines === 1 ? "line" : "lines"}`;

  if (kind === "claude") {
    const long = lines > MAX_CLAUDE_LINES;
    return {
      title: "Instructions for Claude Code",
      fields: [],
      notes: long ? [] : [`${length}. Anthropic advises fewer than ${MAX_CLAUDE_LINES}.`],
      warnings: long ? [`${length}. Anthropic advises fewer than ${MAX_CLAUDE_LINES}: a long file takes up context, and Claude follows it less closely.`] : [],
    };
  }
  if (kind === "agents") return { title: "Instructions for agents", fields: [], notes: [`${length}. This file needs no fields.`], warnings: [] };
  if (kind === "cursor") {
    const applies =
      fields.get("alwaysApply") === "true" ? "always" : fields.get("globs") ? "when files that match globs are in use" : fields.get("description") ? "when the agent finds that description fits the task" : "only when you mention it in the chat";
    return { title: "Cursor rule", fields: show("description", "globs", "alwaysApply"), notes: [`Cursor applies it ${applies}.`], warnings: [] };
  }

  const [name, description] = [fields.get("name"), fields.get("description")];
  const warnings: string[] = [];
  for (const field of ["name", "description"]) if (!fields.get(field)) warnings.push(`It has no ${field}. The Agent Skills standard requires one.`);
  if (name && (name.length > MAX_NAME || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name))) warnings.push(`The name can only have lowercase letters, digits and single hyphens between them, and at most ${MAX_NAME} characters.`);
  else if (name && folder && name !== folder) warnings.push(`The name isn't that of its folder, “${folder}”. The Agent Skills standard wants them to be the same.`);
  if (description && description.length > MAX_DESCRIPTION) warnings.push(`The description has ${description.length.toLocaleString("en")} characters. The Agent Skills standard allows ${MAX_DESCRIPTION.toLocaleString("en")}.`);
  return { title: "Skill", fields: show("name", "description"), notes: [], warnings };
}

const markdown = createMarked();

/** The files that `text` imports with `@path`, as written. Code and comments don't count, as for Claude Code. */
export function importsOf(text: string): string[] {
  const found = new Set<string>();
  markdown.walkTokens(new markdown.Lexer().lex(splitFile(text).body), (token) => {
    if (token.type === "text" && !("tokens" in token && token.tokens)) for (const { path } of importsIn(token.raw)) found.add(path);
  });
  return [...found];
}

/** The file an import of `file` means. Null: nobody can tell from here. */
export function importedFile(file: ResolvedFile, written: string): { absPath: string; target: ResolvedFile["target"] } | null {
  let path = written.replaceAll("\\ ", " ");
  if (path.startsWith("~/")) {
    const home = /^(?:\/(?:Users|home)\/[^/]+|\/root)(?=\/)/.exec(file.absPath)?.[0];
    if (!home) return null;
    path = home + path.slice(1);
  }
  try {
    const absPath = joinInside("/", path.startsWith("/") ? path : `${file.dir}/${path}`);
    const root = `${file.rootPath.replace(/\/+$/, "")}/`;
    const inside = file.target.kind !== "host" && absPath.startsWith(root);
    return { absPath, target: inside ? { ...file.target, path: absPath.slice(root.length) } : { kind: "host", hostId: file.hostId, path: absPath } };
  } catch {
    return null; // above the top folder
  }
}
