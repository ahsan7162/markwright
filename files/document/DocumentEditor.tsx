// A Word document to edit, on its page.
import { isFlag, isNumber, isTop, scrollToTop, topOf, useKept, type Top } from "../../opener/place";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { NodeSelection, Selection } from "@tiptap/pm/state";
import { redo, undo } from "@tiptap/pm/history";
import { endFind, find, foundIn, goToMatch, replaceAll, replaceMatch } from "../../editor/find";
import type { EditorProps } from "../editor";
import { FindReplace } from "../kit/bar";
import { useMoreTools } from "../kit/finder";
import { Menu, type At, type Entry } from "../kit/popup";
import { findPlace, overview, placeOf, structureKey, structureOf, wordsIn, type Heading } from "./structure";
import { isSafe, linkRange, setRun, shownAt, type Doc, type Shown } from "./commands";
import { CommentForm, LinkForm, LinkView, NoteForm, AltForm } from "./forms";
import type { Ask } from "./keys";
import { itemsFor, menuAt } from "./menu";
import { openEditor, type Opened } from "./open";
import { textOf } from "./paste";
import type { ParaProps, RunProps } from "./props";
import { sheetOf } from "./sheet";
import { Comments, Outline } from "./Side";
import { Toolbar } from "./Toolbar";
import { WordFile } from "./word-file";
import { writeDocument } from "./write";

export { toText } from "./text";

/** What stands open over the text. */
export type Open = { kind: "link" | "comment" | "note" | "alt"; at: At } | { kind: "note-at"; at: At; pos: number } | { kind: "link-view"; at: Element } | { kind: "menu"; at: At; items: Entry[] };
export type Side = "outline" | "comments" | null;
export interface Copied {
  run: RunProps | null;
  para: ParaProps;
}

const isSide = (value: unknown): value is Side => value === null || value === "outline" || value === "comments";
const isZoom = (value: unknown): value is number | null => value === null || isNumber(value);
const SOON_MS = 250;
const EDGE = 16;
const PX = 96 / 72;

export function Editor(props: EditorProps) {
  /** What another program wrote shows here, at the place that was looked at. */
  const [shown, setShown] = useState({ text: props.text, top: null as Top | null, key: 0 });
  const [given, setGiven] = useState(props.text);
  if (given !== props.text) {
    setGiven(props.text);
    setShown({ text: props.text, top: null, key: shown.key + 1 });
  }
  return <DocumentPage key={shown.key} {...props} text={shown.text} top={shown.top} onText={(text, top) => setShown(({ key }) => ({ text, top, key: key + 1 }))} />;
}

function DocumentPage(props: EditorProps & { top: Top | null; onText(text: string, top: Top | null): void }) {
  const { text, writer } = props;
  const file = useMemo(() => new WordFile(text), [text]);
  const scope = `bbmd-doc-${useId().replace(/[^\w-]/g, "")}`;
  const navigate = useBbNavigate();
  const place = useRef<HTMLDivElement>(null);
  const desk = useRef<HTMLDivElement>(null);
  const style = useRef<HTMLStyleElement>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [about, setAbout] = useState<{ headings: Heading[]; words: number; letters: number }>({ headings: [], words: 0, letters: 0 });
  const [chosen, setChosen] = useState(0);
  const [side, setSide] = useKept<Side>(props.place, "side", isSide, null);
  const [open, setOpen] = useState<Open | null>(null);
  const [finding, setFinding] = useState({ open: false, focus: 0 });
  const [found, setFound] = useState({ total: 0, at: 0 });
  const [zoom, setZoom] = useKept<number | null>(props.place, "zoom", isZoom, null);
  const [white, setWhite] = useKept(props.place, "white", isFlag, false);
  const [width, setWidth] = useState(0);
  const [painting, setPainting] = useState<{ copied: Copied; stays: boolean } | null>(null);
  const [version, setVersion] = useState(0);
  const now = useRef({ props, painting, setPainting });
  now.current = { props, painting, setPainting };

  const caret = useCallback((doc: Doc): At => {
    const { from, to } = doc.view.state.selection;
    const [start, end] = [doc.view.coordsAtPos(from), doc.view.coordsAtPos(to, -1)];
    return { x: Math.min(start.left, end.left), y: end.bottom + 6 };
  }, []);
  const ask = useCallback((what: Ask, doc: Doc) => {
    if (what === "find") setFinding(({ focus }) => ({ open: true, focus: focus + 1 }));
    else if (what === "print") void import("./print").then(({ print }) => print(doc, `${scope}`)).then((problem) => problem && now.current.props.onNotice(problem));
    else if (what !== "comment" || !doc.view.state.selection.empty) setOpen({ kind: what, at: caret(doc) });
  }, [caret, scope]);

  useLayoutEffect(() => {
    let doc: Opened;
    const cache = new WeakMap();
    let saved: { doc: unknown; text: string } | null = null;
    const link = (target: EventTarget | null) => (target as Element | null)?.closest?.<HTMLElement>("a.bbmd-doc-link") ?? null;
    doc = openEditor(file, place.current!, {
      ask: (what) => ask(what, doc),
      problem: (problem) => now.current.props.onNotice(problem),
      props: {
        handleClick(view, pos, event) {
          const at = link(event.target);
          if (!at) return false;
          const mark = view.state.doc.nodeAt(pos)?.marks.find(({ type }) => type.name === "link") ?? linkRange(view.state)?.mark;
          if ((event.metaKey || event.ctrlKey) && mark && isSafe(mark.attrs.href)) navigate.openUrl(mark.attrs.href);
          else if (mark) setTimeout(() => setOpen({ kind: "link-view", at }));
          return false;
        },
        handleClickOn(view, pos, node, nodePos, event) {
          if (node.type.name === "check") {
            view.dispatch(view.state.tr.setNodeMarkup(nodePos, null, { ...node.attrs, on: !node.attrs.on }, node.marks));
            return true;
          }
          if (node.type.name === "note") {
            setOpen({ kind: "note-at", at: event.target as Element, pos: nodePos });
            return true;
          }
          const comment = (event.target as Element).closest?.<HTMLElement>("[data-comment]")?.dataset.comment;
          if (comment && structureOf(view.state).active !== comment) {
            setTimeout(() => {
              view.dispatch(view.state.tr.setMeta(structureKey, comment));
              setSide("comments");
            });
          }
          return false;
        },
        handleKeyDown(view, event) {
          const { selection } = view.state;
          if (event.key === " " && selection instanceof NodeSelection && selection.node.type.name === "check") {
            view.dispatch(view.state.tr.setNodeMarkup(selection.from, null, { ...selection.node.attrs, on: !selection.node.attrs.on }, selection.node.marks));
            return true;
          }
          if (event.key === "Escape" && now.current.painting) {
            now.current.setPainting(null);
            return true;
          }
          return false;
        },
        handleDOMEvents: {
          // What is typed into deleted text isn't deleted.
          beforeinput(view) {
            const { state } = view;
            const { del } = state.schema.marks;
            const marks = state.storedMarks ?? state.selection.$from.marks();
            if (del!.isInSet(marks)) view.dispatch(state.tr.setStoredMarks(marks.filter(({ type }) => type !== del)));
            return false;
          },
          mouseup() {
            setTimeout(() => {
              const paint = now.current.painting;
              if (!paint || doc.view.isDestroyed || doc.view.state.selection.empty) return;
              brush(doc, paint.copied);
              if (!paint.stays) now.current.setPainting(null);
            });
            return false;
          },
        },
      },
    });
    const { editor, first } = doc;
    // Now that all of it was read.
    style.current!.textContent = sheetOf(file, `.${scope}`);
    let frame = 0;
    let last = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lists = file.numbering.made().length;
    const look = () => {
      frame = 0;
      const next = shownAt(file, doc.view.state);
      const name = JSON.stringify({ ...next, link: next.link?.attrs });
      if (name !== last) {
        last = name;
        setShown(next);
      }
      const { total, now: at } = foundIn(doc.view.state);
      setFound((old) => (old.total === total && old.at === at ? old : { total, at }));
      const { from, to, empty, ranges } = doc.view.state.selection;
      setChosen(empty ? 0 : to - from > 200_000 ? -1 : ranges.reduce((sum, { $from, $to }) => sum + wordsIn(doc.view.state.doc.textBetween($from.pos, $to.pos, " ")), 0));
    };
    const count = () => {
      setAbout(overview(file, doc.view.state.doc));
      setVersion((one) => one + 1);
    };
    editor.on("transaction", ({ transaction }) => {
      frame ||= requestAnimationFrame(look);
      if (!transaction.docChanged) return void (transaction.getMeta(structureKey) !== undefined && setVersion((one) => one + 1));
      // A new list has rules of its own.
      if (file.numbering.made().length !== lists) {
        lists = file.numbering.made().length;
        style.current!.textContent = sheetOf(file, `.${scope}`);
      }
      clearTimeout(timer);
      timer = setTimeout(count, SOON_MS);
      now.current.props.onDirty();
    });
    const getText = () => {
      const { doc: content } = doc.view.state;
      if (saved?.doc !== content) saved = { doc: content, text: writeDocument(file, content, first, cache) };
      return saved.text;
    };
    writer.current = {
      getText,
      saved: () => {},
      undo: () => void undo(doc.view.state, doc.view.dispatch),
      command: (command) => void (command === "find" && ask("find", doc)),
      goTo: (where) => {
        const at = findPlace(doc.view.state.doc, where);
        if (at === null) return false;
        doc.view.dispatch(doc.view.state.tr.setSelection(Selection.near(doc.view.state.doc.resolve(at + 1))));
        const node = doc.view.nodeDOM(at);
        if (node instanceof Element) void node.scrollIntoView({ block: "center" });
        return true;
      },
      applyExternal(theirs) {
        try {
          new WordFile(theirs);
        } catch {
          return false;
        }
        const old = writer.current;
        writer.current = { ...old!, getText: () => theirs };
        now.current.props.onText(theirs, desk.current && topOf(desk.current, doc.view.dom));
        return true;
      },
    };
    setOpened(doc);
    look();
    count();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      editor.destroy();
      file.close();
      setOpened(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  useLayoutEffect(() => {
    const element = desk.current!;
    setWidth(element.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(() => setWidth(element.clientWidth));
    seen.observe(element);
    return () => seen.disconnect();
  }, []);

  // The paper has its size only now.
  const sized = width > 0;
  useLayoutEffect(() => {
    if (!sized || !opened) return;
    const [scroller, page2] = [desk.current!, opened.view.dom];
    const top = props.top ?? props.place.was("top", isTop);
    if (top) scrollToTop(scroller, page2, top);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => void (timer ??= setTimeout(() => {
      timer = undefined;
      props.place.keep({ top: topOf(scroller, page2) ?? undefined });
    }, 300));
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      scroller.removeEventListener("scroll", onScroll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sized, opened]);

  const { page } = file;
  const whole = page.width * PX;
  // A narrow panel gets the text as large as it can be: the margins give way first.
  const room = Math.max(240, width - 2 * EDGE);
  const margin = zoom === null && whole > room ? Math.max(28, Math.min(page.left * PX, page.left * PX - (whole - room) / 2)) : null;
  const paper = margin === null ? whole : whole - (page.left + page.right) * PX + 2 * margin;
  const scale = zoom ?? Math.min(1, room / paper);

  const chat = (asks: boolean) => {
    if (!opened) return;
    const { state } = opened.view;
    const { from, to } = state.selection;
    props.onChat(placeOf(file, state.doc, from, to), textOf(state.selection.content().content).trim(), asks);
  };
  const go = (pos: number) => {
    if (!opened) return;
    const { view } = opened;
    const node = view.nodeDOM(pos) ?? view.domAtPos(pos).node;
    (node instanceof Element ? node : node.parentElement)?.scrollIntoView({ block: "center" });
  };
  const close = () => {
    setOpen(null);
    opened?.view.focus();
  };

  useMoreTools(() => (opened ? itemsFor(opened, { ask: (what) => setOpen({ kind: what, at: caret(opened) }), alt: () => setOpen({ kind: "alt", at: caret(opened) }), chat }) : []));
  return (
    <div className="bbmd-doc">
      {opened && shown ? (
        <Toolbar doc={opened} shown={shown} version={version} zoom={zoom} scale={scale} onZoom={setZoom} white={white} onWhite={setWhite} side={side} onSide={setSide} painting={painting} onPaint={setPainting} onAsk={(what, at) => (what === "find" || what === "print" ? ask(what, opened) : setOpen({ kind: what, at: at ?? caret(opened) }))} onAlt={() => setOpen({ kind: "alt", at: caret(opened) })} onChat={chat} onNotice={props.onNotice} />
      ) : <div className="bbmd-doc-bar-room" />}
      <FindReplace
        open={finding.open}
        focus={finding.focus}
        found={found}
        onFind={(query) => opened && find(opened.view, query.text ? query : null)}
        onGo={(by) => opened && goToMatch(opened.view, by)}
        onReplace={(words) => opened && replaceMatch(opened.view, words)}
        onReplaceAll={(words) => opened && replaceAll(opened.view, words)}
        onClose={() => {
          setFinding(({ focus }) => ({ open: false, focus }));
          if (opened) endFind(opened.view);
        }}
      />
      <div className="bbmd-doc-main">
        <div ref={desk} className="bbmd-doc-desk" onClick={(event) => {
          const at = (event.target as Element).closest<HTMLElement>("[data-note]");
          const note = at && opened ? structureOf(opened.view.state).notes[Number(at.dataset.note)] : null;
          if (note) setOpen({ kind: "note-at", at: at!, pos: note.pos });
        }} onContextMenu={(event) => {
          if (!opened || !(event.target as Element).closest(".bbmd-doc-text")) return;
          event.preventDefault();
          setOpen({ kind: "menu", at: { x: event.clientX, y: event.clientY }, items: menuAt(opened, event.nativeEvent, { ask: (what) => setOpen({ kind: what, at: { x: event.clientX, y: event.clientY } }), alt: () => setOpen({ kind: "alt", at: { x: event.clientX, y: event.clientY } }), chat }) });
        }}>
          <style ref={style} />
          <div className="bbmd-doc-paper" data-white={white || undefined} data-painting={painting ? "" : undefined} style={{ width: paper, zoom: scale, minHeight: page.height * PX, paddingLeft: margin ?? page.left * PX, paddingRight: margin ?? page.right * PX, paddingTop: page.top * PX, paddingBottom: page.bottom * PX }}>
            <div ref={place} className={scope} />
          </div>
        </div>
        {opened && side === "outline" ? <Outline doc={opened} headings={about.headings} desk={desk} onClose={() => setSide(null)} onGo={go} /> : null}
        {opened && side === "comments" ? <Comments doc={opened} version={version} onClose={() => setSide(null)} onGo={go} /> : null}
      </div>
      <div className="bbmd-status-bar">
        <span>{chosen ? `${chosen < 0 ? "Many" : chosen.toLocaleString()} of ${about.words.toLocaleString()} words` : `${about.words.toLocaleString()} ${about.words === 1 ? "word" : "words"}`}</span>
        <span>{about.letters.toLocaleString()} characters</span>
        {file.tracks ? <span title="This file asks for changes to be marked. What you edit here isn't marked.">Edits here aren't tracked</span> : null}
        <span className="ml-auto">{Math.round(scale * 100)}%</span>
      </div>
      {open && opened ? (
        open.kind === "menu" ? <Menu at={open.at} items={open.items} label="Document" onClose={() => setOpen((one) => (one === open ? null : one))} />
          : open.kind === "link" ? <LinkForm doc={opened} at={open.at} onClose={close} />
          : open.kind === "link-view" ? <LinkView doc={opened} at={open.at} onClose={() => setOpen(null)} onOpen={(href) => navigate.openUrl(href)} onEdit={() => setOpen({ kind: "link", at: open.at })} />
          : open.kind === "comment" ? <CommentForm doc={opened} at={open.at} onClose={close} onDone={() => setSide("comments")} />
          : open.kind === "alt" ? <AltForm doc={opened} at={open.at} onClose={close} />
          : <NoteForm doc={opened} at={open.at} pos={open.kind === "note-at" ? open.pos : null} onClose={close} />
      ) : null}
    </div>
  );
}

/** Gives the text the formatting that was copied. */
function brush(doc: Doc, { run, para }: Copied) {
  setRun(doc, run ?? { ...PARA_RUN });
  const { view } = doc;
  const { from, to } = view.state.selection;
  const { tr } = view.state;
  view.state.doc.nodesBetween(from, to, (node, pos) => {
    // A part of a paragraph only takes the look of the text.
    if (node.type.name === "paragraph" && from <= pos + 1 && to >= pos + node.nodeSize - 1) tr.setNodeMarkup(pos, null, { ...node.attrs, ...para, mark: node.attrs.mark, was: node.attrs.was, brk: node.attrs.brk });
  });
  if (tr.docChanged) view.dispatch(tr);
}
const PARA_RUN = { font: null, size: null, b: null, i: null, u: null, strike: null, v: null, color: null, hl: null, caps: null, small: null, style: null } satisfies Partial<RunProps>;
