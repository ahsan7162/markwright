// Beside the text: its headings, or what people said about it and changed in it.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { TextSelection } from "@tiptap/pm/state";
import { useGlide } from "../../editor/glide";
import { Icon, type IconName } from "../../editor/icons";
import { changesIn, deleteComment, settleChanges, type Doc } from "./commands";
import { structureKey, structureOf, type Heading } from "./structure";

const square = "bbmd-tool bbmd-square";
const Head = ({ title, onClose }: { title: string; onClose(): void }) => (
  <div className="bbmd-doc-side-head">
    <strong>{title}</strong>
    <button type="button" className={square} aria-label="Close" title="Close" onClick={onClose}><Icon name="close" /></button>
  </div>
);
/** Nothing is here yet, and how to change that. */
const None = ({ icon, words }: { icon: IconName; words: string }) => <p className="bbmd-doc-none"><span aria-hidden className="bbmd-tile"><Icon name={icon} /></span>{words}</p>;
/** The first letters of a name, always in the same colour. */
function Who({ name }: { name: string }) {
  let hue = 7;
  for (const letter of name) hue = (hue * 31 + letter.codePointAt(0)!) % 360;
  return <span aria-hidden className="bbmd-who" style={{ "--kind": `hsl(${hue} 62% 52%)` } as CSSProperties}>{name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => Array.from(word)[0]).join("").toUpperCase() || "?"}</span>;
}
const select = ({ view }: Doc, from: number, to = from) => {
  view.dispatch(view.state.tr.setSelection(TextSelection.between(view.state.doc.resolve(from), view.state.doc.resolve(to))));
  view.focus();
};

export function Outline({ doc, headings, desk, onClose, onGo }: { doc: Doc; headings: readonly Heading[]; desk: RefObject<HTMLDivElement | null>; onClose(): void; onGo(pos: number): void }) {
  const [here, setHere] = useState(-1);
  useEffect(() => {
    const scroller = desk.current!;
    let frame = 0;
    const look = () => {
      frame = 0;
      const top = scroller.getBoundingClientRect().top + 40;
      let [low, high] = [0, headings.length];
      while (low < high) {
        const middle = (low + high) >> 1;
        const element = doc.view.isDestroyed ? null : doc.view.nodeDOM(headings[middle]!.pos);
        if (element instanceof HTMLElement && element.getBoundingClientRect().top <= top) low = middle + 1;
        else high = middle;
      }
      setHere(low - 1);
    };
    const soon = () => void (frame ||= requestAnimationFrame(look));
    soon();
    scroller.addEventListener("scroll", soon, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", soon);
    };
  }, [doc, headings, desk]);
  const list = useRef<HTMLElement>(null);
  const mark = useGlide(list, "[aria-current]", [here, headings]);
  const least = Math.min(...headings.map(({ level }) => level));
  return (
    <nav ref={list} aria-label="Outline" className="bbmd-doc-side bbmd-glides">
      <span ref={mark} aria-hidden className="bbmd-mark" />
      <Head title="Outline" onClose={onClose} />
      {headings.length ? null : <None icon="outline" words="No headings yet. Give a line a style such as Heading 1." />}
      {headings.map(({ pos, level, text }, i) => (
        <button key={i} type="button" className="bbmd-doc-heading" aria-current={i === here ? "location" : undefined} data-top={level === least || undefined} style={{ paddingLeft: 10 + (level - least) * 14 }} onClick={() => {
          select(doc, pos + 1);
          onGo(pos);
        }}>{text}</button>
      ))}
    </nav>
  );
}

const day = (when: string) => {
  const date = new Date(when);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
};
/** More than this would only make the panel slow. */
const MOST = 300;
const DID = { ins: "plus", del: "minus", format: "paint" } as const;
const WORDS = { ins: "Added", del: "Deleted", format: "Formatting changed" };

export function Comments({ doc, version, onClose, onGo }: { doc: Doc; version: number; onClose(): void; onGo(pos: number): void }) {
  const { view, file } = doc;
  const { comments, active } = structureOf(view.state);
  const changes = useMemo(() => changesIn(view.state.doc), [view, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const known = comments.map((one) => ({ ...one, ...(file.comments.get(one.id) ?? { who: "Markwright", parent: null, done: false, text: one.text ?? "", when: one.when ?? "" }) }));
  const answers = (id: string) => known.filter(({ parent }) => parent === id);
  const shown = known.filter(({ parent }) => parent === null || !known.some(({ id }) => id === parent)).sort((a, b) => a.from - b.from);
  return (
    <aside aria-label="Comments and changes" className="bbmd-doc-side">
      <Head title="Comments" onClose={onClose} />
      {shown.length ? null : <None icon="comment" words="No comments. Select text and press ⌘⌥M to add one." />}
      {shown.map((one) => (
        <article key={one.id} className="bbmd-doc-said-by" data-on={one.id === active || undefined} data-done={one.done || undefined}>
          <Who name={one.who} />
          <button type="button" onClick={() => {
            view.dispatch(view.state.tr.setMeta(structureKey, one.id));
            select(doc, one.from);
            onGo(one.from);
          }}>
            <strong>{one.who}</strong> <time>{day(one.when)}</time>
            <q>{view.state.doc.textBetween(one.from, one.to, " ").slice(0, 120)}</q>
            <span>{one.text}</span>
            {answers(one.id).map((answer) => <span key={answer.id} className="bbmd-doc-answer"><strong>{answer.who}</strong> {answer.text}</span>)}
          </button>
          <button type="button" className={`${square} bbmd-danger`} aria-label="Delete the comment" title="Delete the comment" onClick={() => deleteComment(doc, one.id)}><Icon name="delete" /></button>
        </article>
      ))}
      {changes.length ? (
        <>
          <div className="bbmd-doc-side-head">
            <strong>Changes</strong>
            <span>
              <button type="button" className="bbmd-tool" onClick={() => settleChanges(doc, true)}>Accept all</button>
              <button type="button" className="bbmd-tool" onClick={() => settleChanges(doc, false)}>Reject all</button>
            </span>
          </div>
          {changes.slice(0, MOST).map((one, i) => (
            <article key={i} className="bbmd-doc-said-by" data-kind={one.kind}>
              <Who name={one.who} />
              <button type="button" onClick={() => { select(doc, one.from, one.to); onGo(one.from); }}>
                <strong>{one.who}</strong> <time className="bbmd-doc-did"><Icon name={DID[one.kind]} />{WORDS[one.kind]}</time>
                <span>{one.text.slice(0, 200) || "A paragraph"}</span>
              </button>
              <button type="button" className={`${square} bbmd-doc-yes`} aria-label="Accept" title="Accept" onClick={() => settleChanges(doc, true, one)}><Icon name="tick" /></button>
              <button type="button" className={`${square} bbmd-danger`} aria-label="Reject" title="Reject" onClick={() => settleChanges(doc, false, one)}><Icon name="close" /></button>
            </article>
          ))}
          {changes.length > MOST ? <p>And {changes.length - MOST} more.</p> : null}
        </>
      ) : null}
    </aside>
  );
}
