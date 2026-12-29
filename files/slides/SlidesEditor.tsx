// Presentations: PowerPoint files. The XML of the slides is what is edited, so all that isn't shown here stays in the file.
import { isFlag, isNumber, useKept } from "../../opener/place";
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Icon } from "../../editor/icons";
import type { EditorProps } from "../editor";
import { insteadOf, ruleOf, type Query } from "../../editor/query";
import { FindReplace } from "../kit/bar";
import { useMoreTools } from "../kit/finder";
import { later } from "../kit/later";
import { Drop, Menu, Popup, type At, type Entry } from "../kit/popup";
import { Canvas, ZOOMS } from "./Canvas";
import { findAll, rangeOf, replaceIn, type Found } from "./find";
import { addressOf, canOpen } from "./links";
import { Notes } from "./Notes";
import { Strip } from "./Strip";
import { linkOf, paragraphsOf } from "./text";
import { setAlign, setBold, setBullet, setItalic, setLink, setStrike, setUnderline, NO_LOOK, setSize } from "./text-change";
import { arrangeItems, chooseFiles, tableItems, Tools } from "./Tools";
import { useSlides, type Slides } from "./use-slides";
import { sceneOf } from "./scene";
import { nodesOf, nvOf, shownOf } from "./shapes";

export { toText } from "./lines";
const Show = later(() => import("./Show").then((all) => all.Show));

const NARROW = 640;
const cm = (emu: number) => String(Math.round(emu / 36000) / 10);
const marksOf = () => (typeof Highlight === "undefined" ? undefined : (CSS.highlights as unknown as Map<string, Highlight>));

const isZoom = (value: unknown): value is number | "fit" => value === "fit" || isNumber(value);

export function Editor(props: EditorProps) {
  const s = useSlides(props);
  const { deck, slide, slides } = s;
  const { openUrl } = useBbNavigate();
  const root = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [strip, setStrip] = useKept(props.place, "strip", isFlag, true);
  const [notes, setNotes] = useState(() => props.place.was("notes", isFlag) ?? true);
  const [zoom, setZoom] = useKept(props.place, "zoom", isZoom, "fit");
  const [scale, setScale] = useState(1);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; slides: boolean } | null>(null);
  const [linking, setLinking] = useState<At | null>(null);
  const [showing, setShowing] = useState<string | null>(null);
  const [finding, setFinding] = useState({ open: false, focus: 0 });

  useLayoutEffect(() => {
    const element = root.current!;
    const measure = () => setNarrow(element.clientWidth > 0 && element.clientWidth < NARROW);
    measure();
    // Little height is for the slide.
    if (element.clientHeight && element.clientHeight < 520 && props.place.was("notes", isFlag) === undefined) setNotes(false);
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(measure);
    seen.observe(element);
    return () => seen.disconnect();
  }, []);

  const now = useRef(s);
  now.current = s;
  const { writer } = props;
  const find = useCallback(() => setFinding(({ focus }) => ({ open: true, focus: focus + 1 })), []);
  useLayoutEffect(() => {
    const quietly = (does: () => void): boolean => {
      now.current.quiet.current = true;
      try {
        does();
        return true;
      } catch {
        return false;
      } finally {
        now.current.quiet.current = false;
      }
    };
    writer.current = {
      getText: () => deck.getText(),
      applyExternal: (text) => quietly(() => deck.take(text)),
      merge: (base, theirs) => {
        let merged = false;
        return quietly(() => (merged = deck.merge(base, theirs))) && merged ? "merged" : "can't";
      },
      undo: () => now.current.undo(),
      command: (command) => command === "find" && find(),
      goTo: (where) => {
        const slide = deck.slides()[Number(/^slide (\d+)/.exec(where)?.[1]) - 1];
        if (!slide) return false;
        const ids = new Set([...where.matchAll(/\(id (\d+)\)/g)].map(([, id]) => id));
        now.current.goTo(slide.id, nodesOf(sceneOf(deck, slide.path)).filter((node) => ids.has(nvOf(shownOf(node))?.getAttribute("id") ?? "")).map(({ key }) => key));
        return true;
      },
      saved: () => {},
    };
    return () => void (writer.current = null);
  }, [deck, find, writer]);

  const openLink = useCallback((to: string) => {
    if (to.startsWith("#")) {
      const next = deck.slides().find(({ path }) => path === to.slice(1));
      if (next) now.current.goTo(next.id);
    } else if (canOpen(to)) openUrl(to);
    else props.onNotice(`Markwright doesn't open this kind of link: ${to}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deck, openUrl]);

  const stage = () => root.current!.querySelector<HTMLElement>(".bbmd-slide-stage")!;
  const askLink = () => {
    s.handle?.chooseLink();
    const chosen = root.current!.querySelector(".bbmd-slide-frame");
    setLinking(s.handle?.place() ?? (chosen ? { x: chosen.getBoundingClientRect().left, y: chosen.getBoundingClientRect().bottom + 6 } : null));
  };
  const present = (from?: string) => {
    deck.live?.();
    const id = from ?? slide?.id;
    if (id) setShowing(id);
  };

  const byKey = (event: React.KeyboardEvent) => {
    if (event.defaultPrevented || (event.target as Element).closest("input, textarea, select, .bbmd-popup")) return;
    const key = event.key.toLowerCase();
    const { shiftKey } = event;
    if (!event.metaKey && !event.ctrlKey) return;
    const text = s.textState();
    const run = (): unknown => {
      // With Option, the key itself is another letter.
      if (event.altKey) return event.code === "KeyC" ? (s.copyLook(), true) : event.code === "KeyV" ? (s.pasteLook(), true) : false;
      if (key === "m" && event.ctrlKey && !event.metaKey) return s.addSlide(), true;
      if (key === "z") return shiftKey ? s.redo() : s.undo(), true;
      if (key === "y") return s.redo(), true;
      if (key === "f") return find(), true;
      if (key === "enter") return present(shiftKey ? slides[0]?.id : undefined), true;
      if (!text) return false;
      if (key === "b") return s.changeText(() => setBold(!text.bold)), true;
      if (key === "i") return s.changeText(() => setItalic(!text.italic)), true;
      if (key === "u") return s.changeText(() => setUnderline(!text.underline)), true;
      if (key === "x" && shiftKey) return s.changeText(() => setStrike(!text.strike)), true;
      const side = shiftKey && ({ l: "left", e: "center", r: "right", j: "justify" } as const)[key];
      if (side) return s.changeText(() => setAlign(side)), true;
      if (key === "\\") return s.changeText(() => NO_LOOK), true;
      if (shiftKey && event.code === "Digit8") return s.changeText((look) => setBullet(text.bullet === "char" ? "none" : "char", look)), true;
      if (shiftKey && event.code === "Digit7") return s.changeText((look) => setBullet(text.bullet === "auto" ? "none" : "auto", look)), true;
      if (shiftKey && (event.code === "Period" || event.code === "Comma") && text.size) return s.changeText(() => setSize(Math.max(1, text.size! + (event.code === "Period" ? 2 : -2)))), true;
      return false;
    };
    if (!run()) return;
    event.preventDefault();
    event.stopPropagation();
  };

  useMoreTools(() => [...(s.selected.length ? shapeItems(s, { stage, askLink, openLink }) : []), ...slideItems(s, present, false)]);
  const strips = strip ? <Strip s={s} flat={narrow} onMenu={(at) => setMenu({ at, slides: true })} /> : null;
  return (
    <div ref={root} className="bbmd-slide-app" data-narrow={narrow || undefined} onKeyDown={byKey}>
      <Tools s={s} onLink={askLink} onFind={find} onShow={() => present()} />
      <Find s={s} open={finding.open} focus={finding.focus} root={root} onClose={() => { setFinding({ ...finding, open: false }); stage().focus(); }} onNotice={props.onNotice} />
      <div className="bbmd-slide-body">
        {narrow ? null : strips}
        <div className="bbmd-slide-main">
          <Canvas s={s} zoom={zoom} onZoom={setZoom} onScale={setScale} onMenu={(at) => setMenu({ at, slides: false })} openLink={openLink} onLink={askLink}>
            {slide ? null : <div className="bbmd-slide-none"><p>There are no slides.</p><button type="button" className="bbmd-tool" onClick={() => s.addSlide()}><Icon name="plus" />Add a slide</button></div>}
          </Canvas>
          {notes ? <Notes s={s} /> : null}
        </div>
        {narrow ? strips : null}
      </div>
      <div className="bbmd-status-bar">
        <button type="button" aria-pressed={strip} data-tip="Show or hide the small slides" onClick={() => setStrip(!strip)}><Icon name="slides" /> {slide ? `Slide ${s.index + 1} of ${slides.length}` : "No slides"}</button>
        <button type="button" aria-pressed={notes} onClick={() => { setNotes(!notes); props.place.keep({ notes: !notes }); }}><Icon name="notes" /> Notes</button>
        {slide && deck.isHidden(slide.path) ? <span>Hidden</span> : null}
        <span className="bbmd-slide-size">{cm(deck.size().width)} × {cm(deck.size().height)} cm</span>
        <span className="bbmd-slide-zoom">
          <button type="button" aria-label="Zoom out" onClick={() => setZoom([...ZOOMS].reverse().find((one) => one < scale - 0.01) ?? ZOOMS[0]!)}><Icon name="minus" /></button>
          <Drop title="Zoom" text={`${Math.round(scale * 100)}%`} items={[{ label: "Fit", on: zoom === "fit", run: () => setZoom("fit") }, "-", ...ZOOMS.map((one): Entry => ({ label: `${one * 100}%`, on: zoom === one, run: () => setZoom(one) }))]} />
          <button type="button" aria-label="Zoom in" onClick={() => setZoom(ZOOMS.find((one) => one > scale + 0.01) ?? ZOOMS[ZOOMS.length - 1]!)}><Icon name="plus" /></button>
        </span>
      </div>
      {menu ? <Menu at={menu.at} label={menu.slides ? "Slide" : "Shape"} onClose={() => setMenu(null)} items={menu.slides || !s.selected.length ? slideItems(s, present, menu.slides) : shapeItems(s, { stage, askLink, openLink })} /> : null}
      {linking ? <LinkForm s={s} at={linking} openLink={openLink} onClose={() => setLinking(null)} /> : null}
      {showing ? <Suspense><Show deck={deck} from={showing} openLink={openLink} onClose={(id) => { setShowing(null); s.goTo(id); stage().focus(); }} /></Suspense> : null}
    </div>
  );
}

const chatItems = (s: Slides): Entry[] => [
  { label: "Quote in chat", icon: "chat", run: () => s.quote(false) },
  { label: "Ask agent", icon: "ask", run: () => s.quote(true) },
];
function slideItems(s: Slides, present: (from?: string) => void, strip: boolean): Entry[] {
  const many = s.chosen.length > 1;
  const hidden = s.slide !== null && s.deck.isHidden(s.slide.path);
  return [
    !strip && s.canPaste ? { label: "Paste", icon: "paste", keys: "⌘V", run: s.pasteLast } : null,
    { label: "New slide", icon: "plus", keys: strip ? "Enter" : "⌃M", run: () => s.addSlide() },
    { label: many ? "Duplicate the slides" : "Duplicate the slide", icon: "duplicate", keys: strip ? "⌘D" : undefined, disabled: !s.slide, run: s.duplicateSlides },
    { label: hidden ? "Show when presenting" : "Hide when presenting", icon: "hidden", disabled: !s.slide, run: () => void s.hideSlides() },
    "-",
    { label: "Present from here", icon: "play", keys: "⌘Enter", disabled: !s.slide, run: () => present() },
    { label: "Present from the start", keys: "⌘⇧Enter", disabled: !s.slide, run: () => present(s.slides[0]!.id) },
    "-",
    ...chatItems(s),
    "-",
    { label: many ? "Delete the slides" : "Delete the slide", icon: "delete", keys: strip ? "Delete" : undefined, danger: true, disabled: !s.slide, run: s.removeSlides },
  ];
}
function shapeItems(s: Slides, { stage, askLink, openLink }: { stage(): HTMLElement; askLink(): void; openLink(to: string): void }): Entry[] {
  const one = s.selected.length === 1 ? s.selected[0]! : null;
  const link = one && linkOf(nvOf(shownOf(one)), one.scene);
  const clipboard = (what: "copy" | "cut") => () => {
    stage().focus();
    document.execCommand(what);
  };
  return [
    { label: "Cut", icon: "cut", keys: "⌘X", run: clipboard("cut") },
    { label: "Copy", icon: "copy", keys: "⌘C", run: clipboard("copy") },
    s.canPaste ? { label: "Paste", icon: "paste", keys: "⌘V", run: s.pasteLast } : null,
    { label: "Duplicate", icon: "duplicate", keys: "⌘D", run: () => void s.duplicate() },
    "-",
    ...(s.table ? [{ label: "Table", icon: "table" as const, items: tableItems(s) }] : []),
    one?.kind === "shape" ? { label: "Edit the text", icon: "text", keys: "Enter", run: () => s.editText(one.key, null, "all") } : null,
    one?.kind === "picture" ? { label: "Replace the picture…", icon: "image", run: () => chooseFiles("image/*", (file) => void s.replacePicture(file, file.name)) } : null,
    one?.kind === "table" ? null : { label: link ? "Change the link…" : "Link…", icon: "link", keys: "⌘K", run: askLink },
    link ? { label: "Open the link", icon: "outside", run: () => openLink(link) } : null,
    { label: "Arrange", icon: "layers", items: arrangeItems(s) },
    { label: "Copy the look", icon: "paint", keys: "⌘⌥C", run: s.copyLook },
    { label: "Give it the copied look", keys: "⌘⌥V", run: s.pasteLook },
    "-",
    ...chatItems(s),
    "-",
    { label: "Delete", icon: "delete", keys: "Delete", danger: true, run: s.remove },
  ];
}

/** For the text that is selected, or for the shapes themselves. */
function LinkForm({ s, at, openLink, onClose }: { s: Slides; at: At; openLink(to: string): void; onClose(): void }) {
  const { deck, handle } = s;
  const [old] = useState(() => (handle ? handle.state().link : s.selected[0] ? linkOf(nvOf(shownOf(s.selected[0])), s.scene!) : null) || null);
  const [text, setText] = useState(old && !old.startsWith("#") ? old : "");
  const [problem, setProblem] = useState(false);
  const save = (to: string | null) => {
    if (!handle) s.setShapeLink(to);
    else {
      if (to !== null && !handle.selected()) handle.insert(to.startsWith("#") ? `Slide ${deck.slides().findIndex(({ path }) => path === to.slice(1)) + 1}` : to.replace(/^mailto:/, ""));
      handle.apply(setLink(to));
    }
    onClose();
    handle?.focus();
  };
  return (
    <Popup at={at} label="Link" role="dialog" onClose={onClose}>
      <form className="bbmd-slide-link" onSubmit={(event) => {
        event.preventDefault();
        const to = addressOf(text);
        if (to) save(to);
        else setProblem(true);
      }}>
        <input data-first autoFocus aria-label="Address" aria-invalid={problem} placeholder="Web or mail address" spellCheck={false} className="bbmd-field" value={text} onChange={(event) => { setText(event.target.value); setProblem(false); }} />
        <button type="submit" className="bbmd-tool" disabled={!text.trim()}>Save</button>
        {problem ? <small role="alert">That isn't a web or mail address.</small> : null}
        <select aria-label="A slide of this presentation" className="bbmd-field" value={old?.startsWith("#") ? old : ""} onChange={(event) => save(event.target.value)}>
          <option value="" hidden>Or to a slide…</option>
          {deck.slides().map(({ id, path }, i) => <option key={id} value={`#${path}`}>Slide {i + 1}</option>)}
        </select>
        {old ? <button type="button" className="bbmd-tool" onClick={() => { onClose(); openLink(old); }}>Open</button> : null}
        {old ? <button type="button" className="bbmd-tool" onClick={() => save(null)}>Remove</button> : null}
      </form>
    </Popup>
  );
}

function Find({ s, open, focus, root, onClose, onNotice }: { s: Slides; open: boolean; focus: number; root: React.RefObject<HTMLElement | null>; onClose(): void; onNotice(text: string | null): void }) {
  const { deck, version, slide } = s;
  const [query, setQuery] = useState<Query>({ text: "", matchCase: false });
  const [at, setAt] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const found = useMemo(() => (open ? findAll(deck, query) : []), [deck, open, query, version]);
  const index = Math.min(at, Math.max(0, found.length - 1));
  const goTo = (list: readonly Found[], next: number) => {
    const one = list[next];
    setAt(next);
    if (one) s.goTo(one.slide, one.key ? [one.key] : []);
  };
  const shownIn = (one: Found) => one.key === null ? root.current!.querySelector(".bbmd-slide-note-text") : root.current!.querySelector(`.bbmd-slide-stage [data-k="${CSS.escape(one.key)}"] ${one.cell ? `[data-cell="${one.cell}"]` : ".bbmd-slide-text"}`);
  useEffect(() => {
    const marks = marksOf();
    if (!marks || !open) return;
    const [all, one]: [Range[], Range[]] = [[], []];
    found.forEach((match, i) => {
      if (match.slide !== slide?.id) return;
      const element = shownIn(match);
      const range = element && rangeOf(element, match);
      if (range) (i === index ? one : all).push(range);
    });
    marks.set("bbmd-found", new Highlight(...all));
    marks.set("bbmd-slide-found", new Highlight(...one));
    return () => {
      marks.delete("bbmd-found");
      marks.delete("bbmd-slide-found");
    };
  });
  const replace = (list: readonly Found[], text: string) => s.edit(() => {
    // From the last one, so the places of the others stay right.
    for (const { body, paragraph, from, to, part, words } of [...list].reverse()) {
      replaceIn(paragraphsOf(body)[paragraph]!, from, to, insteadOf(query, words, text));
      deck.touch(part);
    }
    return true;
  });
  return (
    <FindReplace
      open={open}
      focus={focus}
      found={{ total: found.length, at: index }}
      placeholder="Find in all slides and notes"
      onFind={(next2) => {
        if (JSON.stringify(next2) === JSON.stringify(query)) return;
        setQuery(next2);
        const list = findAll(deck, next2);
        const order = new Map(deck.slides().map(({ id }, i) => [id, i]));
        const next = list.findIndex((one) => order.get(one.slide)! >= s.index);
        goTo(list, Math.max(0, next));
      }}
      onGo={(by) => goTo(found, (index + by + found.length) % found.length)}
      onReplace={(text) => {
        const one = found[index];
        if (!one || !replace([one], text)) return;
        // Not again what was just written.
        const list = findAll(deck, query);
        const again = [...insteadOf(query, one.words, text).matchAll(ruleOf(query)!)].length;
        goTo(list, list.length ? (index + again) % list.length : 0);
      }}
      onReplaceAll={(text) => {
        const { length } = found;
        if (length && replace(found, text)) onNotice(`Replaced ${length} ${length === 1 ? "match" : "matches"}.`);
      }}
      onClose={onClose}
    />
  );
}
