// What is common to the panels between the header and the text: they fold open, have a name, and fold away.
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Icon, type IconName } from "../editor/icons";
import { leaveCopy } from "../editor/leave";

/** React removes a panel at once, so what folds away is a copy. */
export function useFoldAway<Kind extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<Kind>(null);
  useLayoutEffect(() => {
    const element = ref.current!;
    return () => {
      const height = `${element.offsetHeight}px`;
      leaveCopy(element, (still) => [{ height, opacity: 1 }, still ? { height, opacity: 0 } : { height: 0, paddingBlock: 0, opacity: 0 }]);
    };
  }, []);
  return ref;
}

export function Panel(props: { label: string; icon: IconName; /** Beside its name. */ children?: ReactNode; body: ReactNode; onClose(): void }) {
  return (
    <div ref={useFoldAway()} role="region" aria-label={props.label} className="bbmd-panel">
      <div className="bbmd-panel-head">
        <Icon name={props.icon} />
        {props.children}
        <button type="button" aria-label="Close" title="Close" className="bbmd-tool bbmd-square" onClick={props.onClose}>
          <Icon name="close" />
        </button>
      </div>
      {props.body}
    </div>
  );
}

/** One of a few. The mark slides to the one that is chosen. */
export function Segments<Value extends string>(props: { label: string; value: Value; items: readonly { value: Value; label: string; disabled?: boolean }[]; onChoose(value: Value): void; hidden?: boolean }) {
  const track = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const { offsetLeft, offsetWidth } = track.current!.querySelector<HTMLElement>('[aria-pressed="true"]') ?? { offsetLeft: 0, offsetWidth: 0 };
    const { style } = thumb.current!;
    const first = !style.width || style.width === "0px";
    if (first) style.transition = "none"; // it begins where it belongs
    [style.translate, style.width] = [`${offsetLeft}px`, `${offsetWidth}px`];
    if (first) requestAnimationFrame(() => (style.transition = ""));
  });
  return (
    <div ref={track} role="group" aria-label={props.label} className="bbmd-segments" hidden={props.hidden}>
      <span ref={thumb} aria-hidden />
      {props.items.map(({ value, label, disabled }) => (
        <button key={value} type="button" aria-pressed={value === props.value} disabled={disabled} onClick={() => value !== props.value && props.onChoose(value)}>
          {label}
        </button>
      ))}
    </div>
  );
}
