// The top of an empty page: a line that writes itself, once, and a small face that looks at who looks at it.
import { useState, type CSSProperties } from "react";
import { DOCUMENT_TEMPLATES, type DocumentTemplate } from "../templates/documents";
import { Tile } from "./menus";

let written = false;

export function Welcome() {
  const [first] = useState(() => !written);
  written = true;
  const [wink, setWink] = useState(0);
  return (
    <div className="flex items-center gap-3">
      <button type="button" aria-label="Markwright says hello" className="bbmd-face" onMouseDown={(event) => event.preventDefault()} onClick={() => setWink((times) => times + 1)}>
        <svg aria-hidden viewBox="0 0 32 32" width="32" height="32">
          <rect x="2" y="4" width="28" height="24" rx="7" />
          <circle className="bbmd-eye" cx="11.5" cy="14" r="2" />
          <circle key={wink} className={`bbmd-eye ${wink ? "bbmd-wink" : ""}`} cx="20.5" cy="14" r="2" />
          <path d="M11 20q5 4 10 0" />
        </svg>
      </button>
      <p className={`bbmd-welcome ${first ? "bbmd-writes" : ""}`}>Start writing, or press / for blocks</p>
    </div>
  );
}

const GROUPS = [...new Set(DOCUMENT_TEMPLATES.map(({ group }) => group))];

/** Below the first line of an empty page. */
export function Templates({ onChoose }: { onChoose(template: DocumentTemplate): void }) {
  const inOrder = GROUPS.map((group) => DOCUMENT_TEMPLATES.filter((template) => template.group === group));
  return (
    <div className="bbmd-templates">
      {inOrder.map((templates, at) => [
        <h3 key={GROUPS[at]}>{GROUPS[at]}</h3>,
        <div key={`${GROUPS[at]} templates`}>
          {templates.map((template) => (
            <button key={template.id} type="button" title={template.description} className="bbmd-template" style={{ "--bbmd-at": inOrder.flat().indexOf(template) } as CSSProperties} onClick={() => onChoose(template)}>
              <Tile id={`template-${template.id}`} />
              <span>
                {template.label}
                <small>{template.description}</small>
              </span>
            </button>
          ))}
        </div>,
      ])}
    </div>
  );
}
