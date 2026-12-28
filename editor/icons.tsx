// The pictures of Markwright, drawn with one pen: a 16 by 16 grid, one line, round ends. bb's own have no list,
// block or table tools. The catalog's blocks are here by their id, so a block without one shows its letters.
const circle = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
const dot = (x: number, y: number) => `M${x} ${y}h.01`;
const box = (x: number, y: number, w: number, h: number, r = 1.5) => `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`;

const PAGE = "M9 2H4.5A1.5 1.5 0 0 0 3 3.5v9A1.5 1.5 0 0 0 4.5 14h7a1.5 1.5 0 0 0 1.5-1.5V6zM9 2v4h4";
const LINK = "M6.75 9.25a2.75 2.75 0 0 0 3.9 0l2.1-2.1a2.75 2.75 0 0 0-3.9-3.9l-.6.6M9.25 6.75a2.75 2.75 0 0 0-3.9 0l-2.1 2.1a2.75 2.75 0 0 0 3.9 3.9l.6-.6";
const COPY = `${box(5.5, 5.5, 8, 8)}M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5`;
const TERMINAL = `${box(2, 2.75, 12, 10.5)}M4.75 6l2 2-2 2M8.5 10.25h3`;
const TRASH = "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 8.5h6l.5-8.5M7 7v3.5M9 7v3.5";

export const ICONS = {
  // Text
  text: "M3.5 4.5V3h9v1.5M8 3v10M6 13h4",
  bold: "M4.5 3h4a2.5 2.5 0 0 1 0 5h-4zM4.5 8h4.75a2.5 2.5 0 0 1 0 5H4.5z",
  italic: "M7 3h5M4 13h5M9.75 3l-3.5 10",
  strike: "M2.5 8h11M11.5 5.25C11.25 3.75 9.9 3 8 3 6 3 4.5 3.9 4.5 5.4c0 1.3 1 2 2.5 2.6M4.5 10.75C4.75 12.25 6.1 13 8 13c2 0 3.5-.9 3.5-2.4 0-.6-.2-1.1-.5-1.6",
  "inline-code": "M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5",
  link: LINK,
  highlight: "M9.5 2.75l3.75 3.75-5 5H5L4 10.25V7.5zM5.25 11 4 12.5M2.5 14h11",
  key: `${box(1.75, 4, 12.5, 8, 2)}${dot(4.75, 7)}${dot(8, 7)}${dot(11.25, 7)}M5.5 9.5h5`,
  sup: "M3 6l5.5 7M8.5 6 3 13M11 3.6c.2-.7.7-1.1 1.4-1.1 1.7 0 1.8 1.7.6 2.5L11 6.5h3",
  sub: "M3 3l5.5 7M8.5 3 3 10M11 10.1c.2-.7.7-1.1 1.4-1.1 1.7 0 1.8 1.7.6 2.5L11 13h3",
  quote: "M7 5H4.5A1.5 1.5 0 0 0 3 6.5v2h3.25V11L4.5 12M13.5 5H11a1.5 1.5 0 0 0-1.5 1.5v2h3.25V11L11 12",
  divider: "M2.5 8h11M5 4.5h6M5 11.5h6",
  // Lists
  bullet: `${dot(3, 4)}${dot(3, 8)}${dot(3, 12)}M6.5 4h7M6.5 8h7M6.5 12h7`,
  numbered: "M6.5 4h7M6.5 8h7M6.5 12h7M2.25 3 3.25 2.5v3.25M2.1 10.6c.2-.5.6-.7 1-.7 1.1 0 1.2 1 .5 1.6L2.1 13h1.9",
  checklist: `${box(2, 2.5, 4.5, 4.5, 1.25)}M2.25 11.25l1.5 1.5L6.5 9.75M9 4.75h5M9 11.5h5`,
  // Advanced and media
  table: `${box(2, 2.75, 12, 10.5)}M2 6.25h12M2 9.75h12M8 6.25v7`,
  footnote: "M2.5 4h6M2.5 7.5h8M2.5 11h5M12 3l1.25-.75V6",
  formula: "M12 4.75V3H4l4.25 5L4 13h8v-1.75",
  code: `${box(2, 2.5, 12, 11)}M6 6l-2 2 2 2M10 6l2 2-2 2`,
  image: `${box(2, 2.75, 12, 10.5)}${circle(5.75, 6.25, 1.1)}M2.5 12l3.25-3.25 2 2L11 7.5l3 3`,
  // Diagrams
  "mermaid-flowchart": `${box(5.5, 1.75, 5, 3.5, 1)}${box(1.75, 10.75, 5, 3.5, 1)}${box(9.25, 10.75, 5, 3.5, 1)}M8 5.25V8M4.25 10.75V8h7.5v2.75`,
  "mermaid-sequence": "M3.5 2v12M12.5 2v12M3.5 5.5h9M10.5 3.75l2 1.75-2 1.75M12.5 10.5h-9M5.5 8.75l-2 1.75 2 1.75",
  "mermaid-class": `${box(2.5, 2, 11, 12)}M2.5 5.5h11M2.5 9.75h11M5 7.65h4M5 11.9h6`,
  "mermaid-state": `${circle(3.5, 8, 1.25)}${box(7, 2.5, 7, 4, 2)}${box(7, 9.5, 7, 4, 2)}M4.75 7.5 7 5M10.5 6.5v3`,
  "mermaid-er": `${box(1.75, 5.5, 4, 5, 1)}${box(10.25, 5.5, 4, 5, 1)}M5.75 8h4.5M8 6.25v3.5`,
  "mermaid-gantt": "M2 2.5v11h12M4.5 4.5h4M6.5 7.5h5M9 10.5h4",
  "mermaid-pie": `${circle(8, 8, 6)}M8 2v6l4.25 4.25`,
  "mermaid-mindmap": `${circle(8, 8, 2)}${circle(3, 3.5, 1.25)}${circle(13, 3.5, 1.25)}${circle(3, 12.5, 1.25)}${circle(13, 12.5, 1.25)}M6.5 6.6 4 4.4M9.5 6.6 12 4.4M6.5 9.4 4 11.6M9.5 9.4l2.5 2.2`,
  // Callouts
  "callout-note": `${circle(8, 8, 6)}M8 7.5V11${dot(8, 5.1)}`,
  "callout-tip": "M5.75 10.5a4.25 4.25 0 1 1 4.5 0c-.4.3-.5.7-.5 1.25h-3.5c0-.55-.1-.95-.5-1.25zM6.5 14h3",
  "callout-important": `M3.5 2.5h9A1.5 1.5 0 0 1 14 4v6a1.5 1.5 0 0 1-1.5 1.5H9L6 14v-2.5H3.5A1.5 1.5 0 0 1 2 10V4a1.5 1.5 0 0 1 1.5-1.5zM8 4.75v2.5${dot(8, 9.3)}`,
  "callout-warning": `M6.9 2.9 1.9 11.5A1.25 1.25 0 0 0 3 13.4h10a1.25 1.25 0 0 0 1.1-1.9L9.1 2.9a1.27 1.27 0 0 0-2.2 0zM8 6.25V9${dot(8, 11.1)}`,
  "callout-caution": `M5.5 2h5L14 5.5v5L10.5 14h-5L2 10.5v-5zM8 5v3.5${dot(8, 10.9)}`,
  // Templates
  "template-readme": "M8 4.25C6.75 3.25 4.75 2.9 2.25 3v9.25c2.5-.1 4.5.25 5.75 1.25 1.25-1 3.25-1.35 5.75-1.25V3C11.25 2.9 9.25 3.25 8 4.25zM8 4.25v9.25",
  "template-meeting-notes": `${circle(5.75, 5.25, 2.25)}M1.75 13c0-2.25 1.75-3.75 4-3.75s4 1.5 4 3.75M10.5 3.25a2.25 2.25 0 0 1 0 4M11.75 9.6c1.5.5 2.5 1.75 2.5 3.4`,
  "template-adr": "M8 2v12M8 3.25h4.25l1.5 1.5-1.5 1.5H8M8 7.75H3.75l-1.5 1.5 1.5 1.5H8M6 14h4",
  "template-prd": `${box(3, 3, 10, 11)}M6 3V2h4v2H6zM5.75 7h4.5M5.75 9.5h4.5M5.75 12h2.5`,
  "template-rfc": "M2.5 13.5 13.5 2.5v11zM6.75 11h4V7zM4.75 13.5v-1.25",
  "template-changelog": `M2.5 3.5v4.25l6.1 6.1a1.25 1.25 0 0 0 1.75 0l3.5-3.5a1.25 1.25 0 0 0 0-1.75l-6.1-6.1H3.5a1 1 0 0 0-1 1z${dot(5.4, 5.4)}`,
  "template-bug-report": "M5.5 5.5a2.5 2.5 0 0 1 5 0M4.75 5.5h6.5v4a3.25 3.25 0 0 1-6.5 0zM8 7.5v5M2 5l2.75 1.75M14 5l-2.75 1.75M2 9h2.75M11.25 9H14M2.75 13 5 11.25M13.25 13 11 11.25",
  "template-runbook": TERMINAL,
  "template-pr-description": `${circle(4.25, 3.75, 1.5)}${circle(4.25, 12.25, 1.5)}${circle(11.75, 12.25, 1.5)}M4.25 5.25v5.5M11.75 10.75V6a1.75 1.75 0 0 0-1.75-1.75H7.5M9.25 2.5 7.5 4.25 9.25 6`,
  "template-postmortem": "M1.75 8.25h3l1.75-4.5 3 8.5 1.75-4h3",
  "template-weekly-status": `${box(2, 3, 12, 10.75)}M2 6.5h12M5 1.75v2.5M11 1.75v2.5M5.5 10l1.5 1.5 3-3`,
  "template-agents": `${box(2.5, 5.25, 11, 8, 2)}M8 5.25V2.75${dot(8, 2.25)}${dot(5.9, 9)}${dot(10.1, 9)}M6.5 11.25h3M1 8.5v2M15 8.5v2`,
  "template-skill": "M2.5 13.5l7-7M8.25 5.25l2.5 2.5M11 1.75v2.5M12.25 3h-2.5M13.5 8v2M14.5 9h-2M5 2.5v2M6 3.5H4",
  "template-cursor-rule": "M3 2.75l10.25 4-4.5 2-2 4.5z",
  "template-spec-requirements": `${PAGE}M5.5 9.25l1.25 1.25L9.5 7.75`,
  "template-spec-design": `${circle(8, 3.5, 1.5)}M7.25 5 3.5 14M8.75 5l3.75 9M4.75 10.5c2 1.25 4.5 1.25 6.5 0`,
  "template-spec-tasks": `${circle(8, 8, 6)}M5.25 8.25l2 2 3.5-4`,
  // A block's own menu
  "copy-link": LINK,
  duplicate: COPY,
  delete: TRASH,
  // Tables
  left: "M2.5 4h11M2.5 8h6M2.5 12h8.5",
  center: "M2.5 4h11M5 8h6M3.75 12h8.5",
  right: "M2.5 4h11M7.5 8h6M5 12h8.5",
  "row-above": `${box(2, 8.5, 12, 5)}M8 1.75v4.5M5.75 4h4.5`,
  "row-below": `${box(2, 2.5, 12, 5)}M8 9.75v4.5M5.75 12h4.5`,
  "column-left": `${box(8.5, 2, 5, 12)}M1.75 8h4.5M4 5.75v4.5`,
  "column-right": `${box(2.5, 2, 5, 12)}M9.75 8h4.5M12 5.75v4.5`,
  "sort-down": "M4.5 3v10M2.5 11l2 2 2-2M9 3.5h2.5M9 8h3.5M9 12.5h5",
  "sort-up": "M4.5 13V3M2.5 5l2-2 2 2M9 3.5h5M9 8h3.5M9 12.5h2.5",
  "delete-row": `${box(1.75, 5.5, 8, 5)}M11.75 6.5l2.75 3M14.5 6.5l-2.75 3`,
  "delete-column": `${box(5.5, 1.75, 5, 8)}M6.5 11.75l3 2.75M9.5 11.75l-3 2.75`,
  // Everywhere
  plus: "M8 3v10M3 8h10",
  minus: "M3 8h10",
  more: `${dot(3.5, 8)}${dot(8, 8)}${dot(12.5, 8)}`,
  changes: "M8 2.5v7M4.5 6h7M4.5 13h7",
  outline: `M2.5 3.5h5M5.5 8h8M5.5 12.5h8M2.5 6v5a1.5 1.5 0 0 0 1.5 1.5M2.5 8h1`,
  signs: "M6.5 2.5 5 13.5M11 2.5 9.5 13.5M3 6h10.5M2.5 10H13",
  focus: `${circle(8, 8, 2)}M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3`,
  search: `${circle(7, 7, 4.5)}M10.25 10.25l3.25 3.25`,
  undo: "M5.5 3 2.5 6l3 3M2.5 6h7a3.75 3.75 0 0 1 0 7.5H6",
  redo: "M10.5 3l3 3-3 3M13.5 6h-7a3.75 3.75 0 0 0 0 7.5H10",
  chat: "M3.5 2.5h9A1.5 1.5 0 0 1 14 4v6a1.5 1.5 0 0 1-1.5 1.5H9L6 14v-2.5H3.5A1.5 1.5 0 0 1 2 10V4a1.5 1.5 0 0 1 1.5-1.5z",
  ask: "M7 2.5 8.4 6 12 7.5 8.4 9 7 12.5 5.6 9 2 7.5 5.6 6zM12.75 10.75v3M14.25 12.25h-3",
  note: "M13.5 9.5V4A1.5 1.5 0 0 0 12 2.5H4A1.5 1.5 0 0 0 2.5 4v8A1.5 1.5 0 0 0 4 13.5h5.5zM13.5 9.5h-4v4M5.5 5.75h5M5.5 8.25h2.5",
  send: "M14 2 6.75 9.25M14 2 9.5 14l-2.75-4.75L2 6.5z",
  history: `${circle(8, 8, 6)}M8 4.75V8l2.25 1.5`,
  export: "M8 10V2.25M5 5l3-3 3 3M3 9v3a1.5 1.5 0 0 0 1.5 1.5h7A1.5 1.5 0 0 0 13 12V9",
  print: `M4.5 6V2.5h7V6M4.5 11.5H3A1 1 0 0 1 2 10.5V7a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v3.5a1 1 0 0 1-1 1h-1.5M4.5 9.5h7v4h-7z`,
  web: `${circle(8, 8, 6)}M2 8h12M8 2c2.25 2 2.25 10 0 12M8 2c-2.25 2-2.25 10 0 12`,
  word: `${PAGE}M5.5 8.5l.9 3L8 9l1.6 2.5.9-3`,
  open: "M6 3.5H4A1.5 1.5 0 0 0 2.5 5v7A1.5 1.5 0 0 0 4 13.5h7a1.5 1.5 0 0 0 1.5-1.5v-2M9 2.5h4.5V7M13.5 2.5 7.5 8.5",
  file: PAGE,
  copy: COPY,
  tick: "M3 8.5l3.25 3.25L13 5",
  close: "M4 4l8 8M12 4l-8 8",
  grip: `${dot(6, 3.5)}${dot(10, 3.5)}${dot(6, 8)}${dot(10, 8)}${dot(6, 12.5)}${dot(10, 12.5)}`,
  up: "M8 13V3M4 7l4-4 4 4",
  down: "M8 3v10M4 9l4 4 4-4",
  chevron: "M4 6l4 4 4-4",
  edit: "M10.5 3l2.5 2.5-7.25 7.25-3.25.75.75-3.25zM9 4.5 11.5 7",
  full: "M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9",
  outside: TERMINAL,
  // The editors in ../files
  json: "M6 2.5c-1.5 0-2 .6-2 1.75v2C4 7.25 3.25 8 2.25 8 3.25 8 4 8.75 4 9.75v2c0 1.15.5 1.75 2 1.75M10 2.5c1.5 0 2 .6 2 1.75v2c0 1 .75 1.75 1.75 1.75-1 0-1.75.75-1.75 1.75v2c0 1.15-.5 1.75-2 1.75",
  slides: `${box(2, 2.75, 12, 8)}M8 10.75v3M5.5 13.75h5`,
  database: "M2.75 4c0-1.1 2.35-2 5.25-2s5.25.9 5.25 2-2.35 2-5.25 2-5.25-.9-5.25-2zM2.75 4v8c0 1.1 2.35 2 5.25 2s5.25-.9 5.25-2V4M2.75 8c0 1.1 2.35 2 5.25 2s5.25-.9 5.25-2",
  wrap: "M2.5 3.5h11M2.5 8h9a2.25 2.25 0 0 1 0 4.5H8.5M10 11l-1.5 1.5L10 14M2.5 12.5h3",
  goto: "M2.5 3.5h6M2.5 12.5h6M2.5 8h11M11 5.5 13.5 8 11 10.5",
  follow: "M8 2v8M4.5 6.75 8 10.25l3.5-3.5M3 13.5h10",
  you: `${circle(8, 5.25, 2.75)}M2.75 13.5c.5-2.75 2.5-4 5.25-4s4.75 1.25 5.25 4`,
} as const;

export type IconName = keyof typeof ICONS;

export const Icon = ({ name, className = "" }: { name: IconName; className?: string }) => (
  <svg aria-hidden viewBox="0 0 16 16" className={`bbmd-icon ${className}`}>
    <path d={ICONS[name]} />
  </svg>
);

/** For what isn't React's. */
export const iconMarkup = (name: IconName) => `<svg aria-hidden="true" class="bbmd-icon" viewBox="0 0 16 16"><path d="${ICONS[name]}"/></svg>`;
