// A file that is too large to open whole: choose a section of it, and edit only that.
import { useEffect, useMemo, useRef, useState, type ComponentProps, type MutableRefObject } from "react";
import { RichEditor } from "../editor/RichEditor";
import { openDocument, sharedCodec } from "../fidelity/document";
import type { Writer } from "./document-session";
import { Excerpt, fileSections, fits, type FileSection } from "./file-sections";

/** More than this, and typing a word of its heading is quicker. */
const MOST = 200;
const sizeOf = ({ from, to }: FileSection) => (to - from < 1024 ? "under 1 KB" : to - from < 1024 * 1024 ? `${Math.round((to - from) / 1024)} KB` : `${((to - from) / 1024 / 1024).toFixed(1)} MB`);

export interface ChosenSection {
  mountId: number;
  title: string;
  excerpt: Excerpt;
  opened: Extract<ReturnType<typeof openDocument>, { ok: true }>;
}

export function SectionList(props: { text: string; mdx: boolean; mountId: number; onChoose(chosen: ChosenSection): void }) {
  const { text, mdx } = props;
  const { sections, labels } = useMemo(() => fileSections(text, mdx), [text, mdx]);
  const [query, setQuery] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const found = sections.filter(({ title }) => title.toLowerCase().includes(query.trim().toLowerCase()));
  const top = Math.min(...sections.map(({ level }) => level || 6));
  if (!sections.length) return null;
  const choose = (section: FileSection) => {
    const excerpt = new Excerpt(text, section, mdx);
    const opened = openDocument(excerpt.text, sharedCodec(mdx), { outside: labels });
    if (opened.ok) props.onChoose({ mountId: props.mountId, title: section.title, excerpt, opened });
    else setProblem(`“${section.title}” can't be opened by itself. Edit it in the source.`);
  };
  return (
    <section aria-label="Sections of this file" className="border-b border-border px-4 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span>Edit one section:</span>
        <input
          type="search"
          aria-label="Find a section"
          placeholder={`Find in ${sections.length} headings`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="min-w-40 flex-1 rounded border border-border bg-transparent px-2 py-0.5 text-sm outline-none focus:border-ring"
        />
      </div>
      {problem ? <p role="alert" className="pt-1 text-xs text-destructive">{problem}</p> : null}
      <div className="mt-1 max-h-[35vh] overflow-y-auto">
        {found.slice(0, MOST).map((section) => (
          <button
            key={section.from}
            type="button"
            disabled={!fits(section)}
            title={fits(section) ? "Edit this section" : "Over 4 MB, too. Choose a part of it."}
            onClick={() => choose(section)}
            style={{ paddingLeft: 8 + Math.max(0, section.level - top) * 14 }}
            className="flex w-full items-baseline gap-2 rounded py-0.5 pr-2 text-left hover:bg-state-hover disabled:opacity-50"
          >
            <span className="min-w-0 flex-1 truncate">{section.title}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{sizeOf(section)}</span>
          </button>
        ))}
        {found.length > MOST ? <p className="px-2 py-1 text-xs text-muted-foreground">And {found.length - MOST} more. Type a word of the heading to find it.</p> : null}
        {found.length === 0 ? <p className="px-2 py-1 text-xs text-muted-foreground">No heading has that.</p> : null}
      </div>
    </section>
  );
}

/** The editor for a section. For the session it is one for the whole file. */
export function SectionEditor(props: { chosen: ChosenSection; writer: MutableRefObject<Writer | null> } & Omit<ComponentProps<typeof RichEditor>, "text" | "opened" | "writer">) {
  const { chosen, writer, ...rest } = props;
  const { excerpt } = chosen;
  const inner = useRef<Writer | null>(null);
  useEffect(() => {
    const own = () => inner.current!;
    writer.current = {
      getText: () => excerpt.whole(own().getText()),
      textForSave: async () => {
        const result = await own().textForSave!();
        return { ...result, text: excerpt.whole(result.text) };
      },
      undo: () => own().undo?.(),
      selected: () => own().selected?.() ?? null,
      command: (command) => own().command?.(command),
      applyExternal: (text, how) => {
        const now = excerpt.moveTo(text);
        return now !== null && own().applyExternal(now, how);
      },
      merge: (base, theirs) => {
        const [from, to] = [excerpt.textIn(base), excerpt.textIn(theirs)];
        const result = from === null || to === null ? "can't" : from === to ? "merged" : (own().merge?.(from, to) ?? "can't");
        // While the user is asked, the rest is still that of `base`.
        if (result === "merged") excerpt.moveTo(theirs);
        return result;
      },
      saved: (text) => {
        const now = excerpt.moveTo(text);
        if (now !== null) own().saved(now);
      },
    };
    return () => {
      writer.current = null;
    };
  }, [excerpt, writer]);
  return <RichEditor {...rest} text={excerpt.text} opened={chosen.opened} writer={inner} />;
}
