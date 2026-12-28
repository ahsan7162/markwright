// Plain text and logs.
import { useRef, useState } from "react";
import { Tool } from "../../editor/Tool";
import type { Part, Syntax } from "../../opener/source-lines";
import type { EditorProps } from "../editor";
import { extensionOf } from "../kinds";
import { SourcePane } from "../kit/SourcePane";

const plain: Syntax = { stateAfter: () => "", partsOf: (line) => (line ? [[line, ""]] : []) };

const LOG = /(\b(?:ERROR|FATAL|CRITICAL|SEVERE|Exception|Traceback)\b|\b(?:WARN|WARNING)\b|\b(?:INFO|NOTICE)\b|\b(?:DEBUG|TRACE|VERBOSE)\b|^\s*\[?\d{4}-\d\d-\d\d[T ][\d:.,]+(?:Z|[+-]\d\d:?\d\d)?\]?|\b\d\d:\d\d:\d\d(?:[.,]\d+)?\b|https?:\/\/[^\s"'<>)]+|"(?:[^"\\]|\\.)*")/g;
const kindOfWord = (word: string): Part[1] =>
  /^(?:ERROR|FATAL|CRITICAL|SEVERE|Exception|Traceback)$/.test(word) ? "error" : /^WARN/.test(word) ? "code" : /^(?:INFO|NOTICE)$/.test(word) ? "link" : /^(?:DEBUG|TRACE|VERBOSE)$/.test(word) ? "meta" : /^http/.test(word) ? "link" : word[0] === '"' ? "tag" : "sign";
/** Levels, times, addresses and what is in quotes. */
export const log: Syntax = {
  stateAfter: () => "",
  partsOf: (line) => line.split(LOG).flatMap((part, i): Part[] => (part ? [[part, i % 2 ? kindOfWord(part) : ""]] : [])),
};

export function Editor(props: EditorProps) {
  const isLog = extensionOf(props.file.absPath) === "log";
  const [follow, setFollow] = useState(false);
  const area = useRef<HTMLTextAreaElement | null>(null);
  return (
    <SourcePane
      text={props.text}
      label="Text"
      syntax={isLog ? log : plain}
      writer={props.writer}
      onDirty={props.onDirty}
      onChat={props.onChat}
      area={area}
      follow={follow}
      tools={isLog ? <Tool icon="follow" title="Follow: stay at the end as lines come in" active={follow} run={() => setFollow(!follow)} /> : null}
    />
  );
}
