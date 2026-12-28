// The styles of a document as rules for its own text on the page.
import { labelCss } from "./numbering";
import { merged, PARA } from "./props";
import { paraCss, runCss, styleClass, tableBorders, tableCss } from "./styles";
import type { WordFile } from "./word-file";

export function sheetOf(file: WordFile, scope: string): string {
  const { styles, numbering } = file;
  const out: string[] = [`${scope}{tab-size:${file.tab}pt}`];
  const xml = [file.main.text, ...file.entries.flatMap(({ part }) => (part === file.main ? [] : part.text)).filter((text, i, all) => all.indexOf(text) === i)].join("");
  const add = (id: string | null) => {
    const { run, para, tight } = styles.look(id);
    const list = numbering.of(id, null, null);
    const level = list && numbering.level(list.num, list.lvl);
    const chain = styles.chain(id ?? styles.normal?.id ?? null);
    const name = `${scope} p.${styleClass(id)}`;
    // The level of a list says where it stands, unless the style does.
    const own = level && chain.some((style) => style.para.left !== null) ? merged(PARA, ...chain.map((style) => style.para)) : null;
    const place = level ? { ...para, left: own?.left ?? level.left, first: own?.first ?? level.first } : para;
    out.push(`${name}{${runCss(run)};${paraCss(place)}${level ? `;--hang:${Math.max(0, -place.first!)}pt` : ""}}`);
    if (level) out.push(labelCss(name, level));
    if (tight) out.push(`${name} + p.${styleClass(id)}{padding-top:0;margin-top:-${Number(para.after)}pt}`);
  };
  add(null);
  out.push(`${scope} .bbmd-doc-notes{${runCss({ font: styles.look(null).run.font })}}`);
  const tables = new Set<string>();
  for (const [, id] of xml.matchAll(/<w:tblStyle\s[^>]*w:val="([^"]*)"/g)) tables.add(id!);
  for (const style of styles.all.values()) {
    if (style.type === "paragraph") add(style.id);
    else if (style.type === "character") {
      const css = runCss(styles.char(style.id));
      if (css) out.push(`${scope} span.${styleClass(style.id)}{${css}}`);
    } else if (style.type === "table" && style.element.getAttribute("w:default") === "1") tables.add(style.id);
  }
  tables.forEach((id) => out.push(tableCss(styles, id, scope)));
  file.entries.forEach((_, src) => {
    const lines = file.lines(src);
    if (lines?.first === src) out.push(tableBorders(lines.element, styles.theme, `${scope} table.${lines.name}`));
  });
  // Its own list wins over the one of the style.
  const lists = new Set(Array.from(xml.matchAll(/<w:numId\s[^>]*w:val="(\d+)"/g), ([, id]) => id!));
  for (const id of numbering.made()) lists.add(id);
  out.push(numbering.css(scope, lists), `${scope} p.n-none{padding-left:0;text-indent:0}`);
  return out.filter(Boolean).join("\n");
}
