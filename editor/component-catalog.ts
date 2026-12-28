// The components the `/` menu offers in an MDX file: those the file imports, and the usual ones of its docs tool.
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { markdownNodes, type CatalogItem } from "./catalog";
import { tagsIn } from "./components";

export type DocsTool = "docusaurus" | "mintlify" | "starlight" | "nextra" | "fumadocs";

/** Its text, and the imports it needs: name → where from. "=" before the name: the default export. */
type Snippet = readonly [code: string, imports?: Record<string, string>];

const HERE = "Write here";
const around = (tag: string, inside = HERE) => `<${tag}>\n\n${inside}\n\n</${tag.split(" ")[0]}>`;
const callouts = (...names: string[]) => Object.fromEntries(names.map((name): [string, Snippet] => [name, [around(name)]]));

const STARLIGHT = "@astrojs/starlight/components";
const NEXTRA = "nextra/components";
const TOOLS: Record<DocsTool, Record<string, Snippet>> = {
  mintlify: {
    ...callouts("Note", "Tip", "Info", "Warning", "Check"),
    Steps: [around("Steps", `${around('Step title="First"')}\n\n${around('Step title="Then"')}`)],
    Tabs: [around("Tabs", `${around('Tab title="First"')}\n\n${around('Tab title="Second"')}`)],
    Card: [around('Card title="Title" href="/"')],
    CardGroup: [around("CardGroup cols={2}", `${around('Card title="First" href="/"')}\n\n${around('Card title="Second" href="/"')}`)],
    Accordion: [around('Accordion title="Title"')],
    AccordionGroup: [around("AccordionGroup", `${around('Accordion title="First"')}\n\n${around('Accordion title="Second"')}`)],
    CodeGroup: [around("CodeGroup", "```bash npm\nnpm install\n```\n\n```bash pnpm\npnpm install\n```")],
    Frame: [around('Frame caption="Caption"')],
  },
  docusaurus: {
    Tabs: [around("Tabs", `${around('TabItem value="first" label="First"')}\n\n${around('TabItem value="second" label="Second"')}`), { "=Tabs": "@theme/Tabs", "=TabItem": "@theme/TabItem" }],
    Admonition: [around('Admonition type="note"'), { "=Admonition": "@theme/Admonition" }],
  },
  starlight: {
    Aside: [around('Aside type="note"'), { Aside: STARLIGHT }],
    Steps: [around("Steps", `1. ${HERE}\n\n2. Then`), { Steps: STARLIGHT }],
    Tabs: [around("Tabs", `${around('TabItem label="First"')}\n\n${around('TabItem label="Second"')}`), { Tabs: STARLIGHT, TabItem: STARLIGHT }],
    Card: [around('Card title="Title"'), { Card: STARLIGHT }],
    CardGrid: [around("CardGrid", `${around('Card title="First"')}\n\n${around('Card title="Second"')}`), { Card: STARLIGHT, CardGrid: STARLIGHT }],
    LinkCard: ['<LinkCard title="Title" href="/" />', { LinkCard: STARLIGHT }],
    FileTree: [around("FileTree", "- src\n  - index.ts"), { FileTree: STARLIGHT }],
  },
  nextra: {
    Callout: [around('Callout type="info"'), { Callout: NEXTRA }],
    Steps: [around("Steps", `### ${HERE}\n\n### Then`), { Steps: NEXTRA }],
    Tabs: [around("Tabs items={['First', 'Second']}", `${around("Tabs.Tab")}\n\n${around("Tabs.Tab")}`), { Tabs: NEXTRA }],
    Cards: ['<Cards>\n  <Cards.Card title="First" href="/" />\n  <Cards.Card title="Second" href="/" />\n</Cards>', { Cards: NEXTRA }],
  },
  fumadocs: {
    Callout: [around('Callout type="info"')],
    Cards: ['<Cards>\n  <Card title="First" href="/" />\n  <Card title="Second" href="/" />\n</Cards>'],
    Steps: [around("Steps", `${around("Step")}\n\n${around("Step")}`), { Steps: "fumadocs-ui/components/steps", Step: "fumadocs-ui/components/steps" }],
    Tabs: [around("Tabs items={['First', 'Second']}", `${around('Tab value="First"')}\n\n${around('Tab value="Second"')}`), { Tabs: "fumadocs-ui/components/tabs", Tab: "fumadocs-ui/components/tabs" }],
    Accordions: [around("Accordions", around('Accordion title="Title"')), { Accordions: "fumadocs-ui/components/accordion", Accordion: "fumadocs-ui/components/accordion" }],
  },
};

const isImport = (node: PMNode) => node.attrs.kind === "code" && /^import\b/.test(node.attrs.raw);

/** The components that `doc` imports. */
export function importedIn(doc: PMNode): string[] {
  const code = doc.children.filter(isImport).map((node) => String(node.attrs.raw)).join("\n");
  const names = Array.from(code.matchAll(/^import\s+(?!type\b)([^"';]+?)\s+from\b/gm), ([, what]) => what!.replace(/[{}]/g, ",").split(",").map((one) => one.trim().replace(/^(?:\w+|\*)\s+as\s+/, "")));
  return [...new Set(names.flat())].filter((name) => /^[A-Z][\w$]*$/.test(name));
}

/** Imports for those of `needed` that aren't there. */
function addImports({ tr }: { tr: Editor["state"]["tr"] }, needed: Record<string, string>): true {
  const have = importedIn(tr.doc);
  const from = new Map<string, string[]>();
  for (const [name, place] of Object.entries(needed)) if (!have.includes(name.replace("=", ""))) from.set(place, [...(from.get(place) ?? []), name]);
  const lines = [...from].map(([place, names]) => `import ${names[0]!.startsWith("=") ? names[0]!.slice(1) : `{ ${names.join(", ")} }`} from '${place}'`);
  if (!lines.length) return true;
  let last: { node: PMNode; at: number } | null = null;
  tr.doc.forEach((node, at) => void (isImport(node) && (last = { node, at })));
  const { node, at } = (last ?? {}) as { node?: PMNode; at: number };
  if (node) tr.setNodeMarkup(at, undefined, { ...node.attrs, raw: `${node.attrs.raw}\n${lines.join("\n")}` });
  else tr.insert(0, tr.doc.type.schema.nodes.rawTextBlock!.create({ kind: "code", raw: lines.join("\n") }));
  return true;
}

export function componentItems(doc: PMNode, tool: DocsTool | null | undefined): CatalogItem[] {
  const usual = tool ? TOOLS[tool] : {};
  const imported = importedIn(doc);
  const pairs = new Set<string>();
  doc.descendants((node) => {
    if (node.attrs.kind === "tag") for (const tag of tagsIn(node.attrs.raw)) if (typeof tag !== "string" && tag.closes) pairs.add(tag.name);
    return !node.isTextblock;
  });
  return [...new Set([...imported, ...Object.keys(usual)])].map((name) => {
    const [code, needs = {}] = Object.hasOwn(usual, name) ? usual[name]! : [pairs.has(name) ? around(name) : `<${name} />`];
    return {
      id: `component-${name}`,
      label: name,
      glyph: "◇",
      group: "Components",
      aliases: ["component", "mdx"],
      hint: `<${name}>`,
      run: (editor) => {
        const start = editor.state.selection.$from.before(1);
        editor
          .chain()
          .focus()
          .insertContent(markdownNodes(editor, code))
          .command(({ tr }) => {
            let at = -1;
            tr.doc.nodesBetween(Math.min(start, tr.doc.content.size), tr.doc.content.size, (node, pos) => void (at < 0 && node.isText && node.text === HERE && (at = pos)));
            if (at >= 0) tr.setSelection(TextSelection.create(tr.doc, at, at + HERE.length));
            return true;
          })
          .command((props) => addImports(props, needs))
          .run();
      },
    };
  });
}
