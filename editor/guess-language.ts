// The language of code that doesn't say it. highlight.js's own guess was right for 55 of 100 blocks of
// real files, so these are signs that hardly any other language has. Without one of them: no guess.
const MAX = 20_000;
const COMMANDS =
  "apt|apt-get|brew|bun|bunx|cargo|cat|cd|chmod|claude|corepack|cp|curl|deno|docker|docker-compose|echo|export \\w+=\\S*|gh|git|go (?:build|get|install|mod|run|test)|grep|kill|kubectl|ls|make|mkdir|mv|node|npm|npx|open|pip3?|pnpm|poetry|python3?|rm|sed|source|ssh|sudo|tar|terraform|touch|unset|uv|wget|yarn";

/** In this order: what comes first is the surer one. */
const SIGNS: readonly [language: string, is: (code: string, lines: string[]) => boolean][] = [
  ["bash", (code) => /^#!.*\b(?:ba|z|k)?sh\b/.test(code)],
  ["python", (code) => /^#!.*\bpython/.test(code)],
  ["javascript", (code) => /^#!.*\b(?:node|bun|deno)\b/.test(code)],
  ["diff", (code) => /^diff --git |^@@ -\d+(?:,\d+)? \+\d+|^--- .*\n\+\+\+ /m.test(code)],
  ["html", (code) => /^<(?:!doctype html|script|style)\b[^]*>$/i.test(code)],
  ["json", isJson],
  ["php", (code) => /^<\?php\b/.test(code)],
  ["html", (code) => /^<(?:!doctype html|!--|\/?[a-z][a-z\d-]*[\s/>])/i.test(code) && code.endsWith(">") && !/className=|=\{|\{[^}]*\}|^\s*(?:import|export|const) /m.test(code)],
  ["dockerfile", (code) => /^FROM \S+/m.test(code) && /^(?:RUN|COPY|CMD|ENTRYPOINT|WORKDIR|ENV|EXPOSE) /m.test(code)],
  ["bash", (_, lines) => new RegExp(`^(?:[A-Z_]+=\\S+ )*(?:${COMMANDS})(?: |$)`).test(lines[0]!) && !lines.some((line) => /[.!?]$/.test(line) && !/ \.{1,2}$|\.\.\.$|["']$/.test(line))],
  ["sql", (code) => /^(?:--.*\n\s*)*(?:SELECT\b[^]*\bFROM|INSERT INTO|UPDATE \S+\s+SET|DELETE FROM|(?:CREATE|ALTER|DROP) (?:TABLE|INDEX|UNIQUE INDEX|VIEW)|WITH \w+ AS \()\b/.test(code)],
  ["go", (code) => /^package \w+$|^type \w+ (?:struct|interface) \{|\bmap\[\w+\]\w|\bfunc\(\) |^func (?:\(\w+ \*?\w+\) )?\w+\(.*\{$|\berr != nil\b/m.test(code)],
  ["rust", (code) => /\bfn \w+.*\{|^\s*use (?:std|crate)::/m.test(code) && /\blet mut\b|->|\w!\(|::|\bimpl\b/.test(code)],
  ["csharp", (code) => /^using [\w.]+;$|^namespace [\w.]+/m.test(code)],
  ["java", (code) => /^(?:package|import(?: static)?) [\w.]+(?:\.\*)?;$|\bpublic static void main\b/m.test(code)],
  ["kotlin", (code) => /^\s*(?:(?:private|override|suspend|internal) )*fun (?:\w+\.)?\w+\(|^data class \w+/m.test(code)],
  ["python", (code) => /^\s*(?:async )?def \w+\(.*(?::|,|\()$|^from [\w.]+ import [\w*(]|^import \w+(?: as \w+)?$|^class \w+(?:\(.*\))?:$/m.test(code)],
  ["typescript", (code) => /^\s*(?:export )?(?:interface \w+.*\{|type \w+(?:<.*>)? =|declare \w+ |enum \w+ \{)|^import type |[\w)?\]]: (?:string|number|boolean|void|unknown|any|Promise<.*>)(?:\[\])?\s*(?:[;,)={|]|$)|\bas const\b/m.test(code)],
  ["javascript", (code) => /^\s*(?:export )?(?:const|let|var) [\w$]+ = .*(?:;|\{|\(|\[|=>)$|^\s*const [{[].*[}\]] = |^import .*from ["']|^import ["']|^export (?:default|const|function|async|\{)|^\s*(?:async )?function\*? ?\w*\(.*\) \{|\brequire\(["']|^\s*(?:await )?console\.\w+\(/m.test(code)],
  ["css", (code) => /^(?:\/\*[^]*?\*\/\s*)?(?:[.#:@*]|\w+(?:[\s,.:>][^{};=()]*)?\{)[^{};]*\{?\s*[^{}]*[\w-]+\s*:[^;{}]+[;}]/.test(code) && !/^(?:try|class|type|struct|do) |=>|\{ *\w+:.*\}/m.test(code) && !/^\s*[\w-]+:\s*$/m.test(code) && code.endsWith("}")],
  ["toml", (_, lines) => lines.some((line) => /^\[\[?[\w."-]+\]\]?$/.test(line)) && lines.some((line) => /^[\w."-]+ *= *["'\d[{tf]/.test(line))],
  ["shell", (_, lines) => /^[$%] \S/.test(lines[0]!)],
  ["yaml", (_, lines) => lines.filter((line) => /^\s*(?:- )?["']?[a-z_][\w./-]*["']?:(?: |$)/.test(line)).length > 1 && lines.every((line) => /^\s*(?:- |["']?[\w./$-]+["']?:(?: |$)|-$)|^---$/.test(line))],
];

function isJson(code: string): boolean {
  if (!/^[{[]/.test(code) || !/["\d]/.test(code)) return false;
  try {
    JSON.parse(code);
    return true;
  } catch {
    return false;
  }
}

/** One of LANGUAGES (./CodeBlockView.tsx). Null: it can't be told. */
export function guessLanguage(source: string): string | null {
  const code = source.trim();
  if (!code || code.length > MAX) return null;
  const lines = code.split("\n").filter((line) => line.trim() && !/^\s*#/.test(line));
  return lines.length ? (SIGNS.find(([, is]) => is(code, lines))?.[0] ?? null) : null;
}
