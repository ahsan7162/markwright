// Asks MDX's own reader whether a file would still build. It only reads: nothing in the file runs. Loaded only for an
// MDX file, as it brings a JavaScript parser along.
import { parse, postprocess, preprocess } from "micromark";
import { mdxjs } from "micromark-extension-mdxjs";
import type {} from "micromark-extension-mdx-jsx"; // its token types
import { readTag } from "../editor/mdx";
import { splitFile } from "./text";

const at = (line: number) => `line ${line}`;

/** What is wrong with the MDX in `text`, in words for the user. Null: nothing. */
export function mdxProblem(text: string): string | null {
  const { frontMatter, body } = splitFile(text);
  const above = frontMatter.split("\n").length - 1;
  let events;
  try {
    events = postprocess(parse({ extensions: [mdxjs()] }).document().write(preprocess()(body, undefined, true)));
  } catch (error) {
    const { reason, line, place } = error as { reason?: string; line?: number; place?: { line?: number; start?: { line: number } } };
    const where = line ?? place?.line ?? place?.start?.line;
    const what = (reason ?? String(error)).split(/, expected| \(note/)[0]!;
    return `${what}${where ? `, ${at(where + above)}` : ""}`;
  }
  // That reader takes each tag by itself.
  const open: { name: string; line: number }[] = [];
  for (const [side, token, context] of events) {
    if (side !== "enter" || (token.type !== "mdxJsxFlowTag" && token.type !== "mdxJsxTextTag")) continue;
    const tag = readTag(context.sliceSerialize(token));
    if (!tag || tag.alone) continue;
    const line = token.start.line + above;
    if (!tag.closes) open.push({ name: tag.name, line });
    else if (open.at(-1)?.name === tag.name) open.pop();
    else return `</${tag.name}> closes nothing, ${at(line)}`;
  }
  const left = open.pop();
  return left ? `<${left.name}> is never closed, ${at(left.line)}` : null;
}
