// Beside the text: its headings, or what people said about it and changed in it.
import { useEffect, useMemo, useState, type RefObject } from "react";
import { TextSelection } from "@tiptap/pm/state";
import { Icon } from "../../editor/icons";
import { changesIn, deleteComment, settleChanges, type Doc } from "./commands";
import { structureKey, structureOf, type Heading } from "./structure";

const square = "bbmd-tool bbmd-square";
const Head = ({ title, onClose }: { title: string; onClose(): void }) => (
  <div className="bbmd-doc-side-head">
    <strong>{title}</strong>
    <button type="button" className={square} aria-label="Close" title="Close" onClick={onClose}><Icon name="close" /></button>
  </div>
);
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
  const least = Math.min(...headings.map(({ level }) => level));
  return (
    <nav aria-label="Outline" className="bbmd-doc-side">
      <Head title="Outline" onClose={onClose} />
      {headings.length ? null : <p>No headings yet. Give a line a style such as Heading 1.</p>}
      {headings.map(({ pos, level, text }, i) => (
        <button key={i} type="button" className="bbmd-doc-heading" aria-current={i === here ? "location" : undefined} style={{ paddingLeft: 8 + (level - least) * 12 }} onClick={() => {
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
      {shown.length ? null : <p>No comments. Select text and press ⌘⌥M to add one.</p>}
      {shown.map((one) => (
        <article key={one.id} className="bbmd-doc-said-by" data-on={one.id === active || undefined} data-done={one.done || undefined}>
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
          <button type="button" className={square} aria-label="Delete the comment" title="Delete the comment" onClick={() => deleteComment(doc, one.id)}><Icon name="delete" /></button>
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
              <button type="button" onClick={() => { select(doc, one.from, one.to); onGo(one.from); }}>
                <strong>{one.who}</strong> <time>{WORDS[one.kind]}</time>
                <span>{one.text.slice(0, 200) || "A paragraph"}</span>
              </button>
              <button type="button" className={square} aria-label="Accept" title="Accept" onClick={() => settleChanges(doc, true, one)}><Icon name="tick" /></button>
              <button type="button" className={square} aria-label="Reject" title="Reject" onClick={() => settleChanges(doc, false, one)}><Icon name="close" /></button>
            </article>
          ))}
          {changes.length > MOST ? <p>And {changes.length - MOST} more.</p> : null}
        </>
      ) : null}
    </aside>
  );
}
