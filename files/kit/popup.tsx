// What opens over an editor: menus, pickers and dialogs. They are in the browser's top layer, so nothing cuts them off,
// and stay inside the plugin's own elements, so they have its styles.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { glideTo } from "../../editor/glide";
import { Icon, type IconName } from "../../editor/icons";
import { leaveCopy } from "../../editor/leave";
import { wordsAndKeys } from "../../editor/Tips";

/** An element to open below, or a place on the screen. */
export type At = Element | { x: number; y: number };
const EDGE = 8;

/** What closes fades, while the page goes on. */
function useSoftLeave(element: RefObject<HTMLElement | null>, off = false) {
  useLayoutEffect(() => {
    const own = element.current!;
    return () => void (off || leaveCopy(own, (still) => [{ opacity: 1, scale: 1 }, { opacity: 0, scale: still ? 1 : 0.97 }]));
  }, [element, off]);
}

/** Closes with Esc, and with a press anywhere else. The focus goes back to where it was. */
export function Popup(props: { at: At; onClose(): void; children: ReactNode; className?: string; label?: string; role?: string; onKeyDown?(event: KeyboardEvent): void; /** The focus stays where it is, such as in a cell. */ quiet?: boolean; /** Beside `at`, for a menu in a menu. */ beside?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(props.onClose);
  close.current = props.onClose;
  const { at, quiet = false, beside = false } = props;
  useSoftLeave(ref, quiet || beside); // those come and go while the user types or points
  useLayoutEffect(() => {
    const element = ref.current!;
    element.showPopover?.();
    const place = () => {
      const from = at instanceof Element ? at.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y };
      const { offsetWidth: width, offsetHeight: height } = element;
      const x = beside ? (from.right + width + EDGE > innerWidth ? from.left - width : from.right) : from.left;
      const gap = at instanceof Element && !beside ? 6 : 0;
      const below = (beside ? from.top : from.bottom) + gap;
      const y = below + height + EDGE > innerHeight && !beside && from.top - gap - height > EDGE ? from.top - gap - height : below;
      const left = Math.max(EDGE, Math.min(x, innerWidth - width - EDGE));
      element.style.left = `${left}px`;
      element.style.top = `${Math.max(EDGE, Math.min(y, innerHeight - height - EDGE))}px`;
      // It grows out of what was pressed.
      element.style.transformOrigin = `${beside ? (x < from.left ? "100%" : "0") : `${Math.max(0, Math.min((from.left + from.right) / 2 - left, width))}px`} ${y < from.top && !beside ? "100%" : "0"}`;
    };
    place();
    const seen = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    seen?.observe(element);
    return () => seen?.disconnect();
  }, [at, beside]);
  useEffect(() => {
    const element = ref.current!;
    const before = document.activeElement as HTMLElement | null;
    if (!quiet) (element.querySelector<HTMLElement>("[data-first]") ?? element.querySelector<HTMLElement>('input:not([type="checkbox"], [type="color"]), textarea') ?? element).focus({ preventScroll: true });
    const away = (event: Event) => {
      const target = event.target as Node;
      if (element.contains(target) || (at instanceof Element && at.contains(target)) || (target as Element).closest?.("[data-popup-child]")) return;
      close.current();
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close.current();
    };
    document.addEventListener("pointerdown", away, true);
    element.addEventListener("keydown", escape);
    if (quiet) document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", escape, true);
      if (!quiet && (element.contains(document.activeElement) || document.activeElement === document.body)) before?.focus?.({ preventScroll: true });
    };
  }, [at, quiet]);
  return (
    <div ref={ref} popover="manual" tabIndex={-1} role={props.role} aria-label={props.label} data-popup-child={beside || undefined} className={`bbmd-popup ${props.className ?? ""}`} onKeyDown={props.onKeyDown} onContextMenu={(event) => event.preventDefault()}>
      {props.children}
    </div>
  );
}

export interface Item {
  label: string;
  icon?: IconName;
  /** Such as `⌘B`. */
  keys?: string;
  /** Has a tick when true. */
  on?: boolean;
  disabled?: boolean;
  danger?: boolean;
  run?(): void;
  /** Opens beside it. */
  items?: Entry[];
}
/** `"-"` is a line between. Null is left out. */
export type Entry = Item | "-" | null | false;

/** Arrows, Enter, the first letters, and → for a menu in it. */
export function Menu({ at, items, label, onClose, beside }: { at: At; items: Entry[]; label: string; onClose(): void; beside?: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState<{ item: Item; at: Element } | null>(null);
  const move = (by: number, from = document.activeElement) => {
    const all = Array.from(list.current!.querySelectorAll<HTMLElement>(':scope > [role^="menuitem"]:not(:disabled)'));
    const index = all.indexOf(from as HTMLElement);
    all[index < 0 ? (by > 0 ? 0 : all.length - 1) : (index + by + all.length) % all.length]?.focus();
  };
  const choose = (item: Item, element: Element) => {
    if (item.items) return setOpen({ item, at: element });
    onClose();
    item.run?.();
  };
  const typed = useRef({ text: "", at: 0 });
  return (
    <Popup at={at} beside={beside} onClose={onClose} role="menu" label={label} onKeyDown={(event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") move(event.key === "ArrowDown" ? 1 : -1);
      else if (event.key === "Home" || event.key === "End") move(event.key === "Home" ? 1 : -1, null);
      else if (event.key === "ArrowLeft" && beside) onClose();
      else if (event.key === "ArrowRight") (document.activeElement as HTMLElement | null)?.matches('[aria-haspopup="menu"]') && (document.activeElement as HTMLElement).click();
      else if (event.key === "Tab") onClose();
      else if (event.key.length === 1 && event.key !== " " && !event.metaKey && !event.ctrlKey) {
        const now = Date.now();
        typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : "") + event.key.toLowerCase(), at: now };
        Array.from(list.current!.querySelectorAll<HTMLElement>(':scope > [role^="menuitem"]:not(:disabled)')).find((one) => one.textContent!.toLowerCase().startsWith(typed.current.text))?.focus();
      } else return;
      event.preventDefault();
      event.stopPropagation();
    }}>
      <div ref={list} className="bbmd-popup-list bbmd-glides" onFocus={(event) => event.target.parentElement === list.current && glideTo(mark.current!, event.target)}>
        <span ref={mark} aria-hidden className="bbmd-mark" />
        {items.map((item, index) => {
          if (!item) return null;
          if (item === "-") return <div key={index} role="separator" className="bbmd-popup-line" />;
          return (
            <button
              key={index}
              type="button"
              role={item.on === undefined ? "menuitem" : "menuitemcheckbox"}
              aria-checked={item.on}
              aria-haspopup={item.items ? "menu" : undefined}
              aria-expanded={item.items ? open?.item === item : undefined}
              disabled={item.disabled}
              data-first={index === items.findIndex((one) => one && one !== "-" && !one.disabled) || undefined}
              className={`bbmd-popup-item ${item.danger ? "bbmd-danger" : ""}`}
              onPointerEnter={(event) => {
                if (event.pointerType === "touch") return;
                event.currentTarget.focus({ preventScroll: true });
                setOpen(item.items ? { item, at: event.currentTarget } : null);
              }}
              onClick={(event) => choose(item, event.currentTarget)}
            >
              <span aria-hidden className="bbmd-popup-icon">{item.on ? <Icon name="tick" /> : item.icon ? <Icon name={item.icon} /> : null}</span>
              {item.label}
              {item.keys ? <small>{item.keys}</small> : item.items ? <Icon name="chevron" className="bbmd-popup-more" /> : null}
            </button>
          );
        })}
      </div>
      {open ? <Menu key={open.item.label} at={open.at} beside items={open.item.items!} label={open.item.label} onClose={() => { setOpen(null); (open.at as HTMLElement).focus(); }} /> : null}
    </Popup>
  );
}

const drops = new WeakMap<Element, Entry[]>();
/** What the menu of this button has, without opening it. For the search of tools (finder.tsx). */
export const itemsOf = (button: Element): Entry[] | undefined => drops.get(button);

/** A button of a toolbar that opens something below it. `children` gets a way to close it. */
export function Drop(props: { icon?: IconName; title: string; /** Shown beside or in place of the picture. */ text?: ReactNode; active?: boolean; disabled?: boolean; items?: Entry[]; className?: string; children?: (close: () => void) => ReactNode }) {
  const [at, setAt] = useState<Element | null>(null);
  const close = () => setAt(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => void (props.items ? drops.set(button.current!, props.items) : drops.delete(button.current!)));
  return (
    <>
      <button ref={button} type="button" className={`bbmd-tool bbmd-opens ${props.className ?? ""}`} data-tip={props.title} aria-label={wordsAndKeys(props.title)[0]} aria-haspopup={props.items ? "menu" : "dialog"} aria-expanded={at !== null} aria-pressed={props.active} disabled={props.disabled} onMouseDown={(event) => event.preventDefault()} onClick={(event) => setAt(at ? null : event.currentTarget)}>
        {props.icon ? <Icon name={props.icon} /> : null}
        {props.text}
        <Icon name="chevron" className="bbmd-opens-mark" />
      </button>
      {at ? props.items ? <Menu at={at} items={props.items} label={props.title} onClose={close} /> : <Popup at={at} onClose={close} role="dialog" label={props.title}>{props.children?.(close)}</Popup> : null}
    </>
  );
}

// Black to white, then ten hues from light to dark, as people know it from other editors.
const HUES = ["#980000", "#ff0000", "#ff9900", "#ffff00", "#00ff00", "#00ffff", "#4a86e8", "#0000ff", "#9900ff", "#ff00ff"];
const GREYS = ["#000000", "#434343", "#666666", "#999999", "#b7b7b7", "#cccccc", "#d9d9d9", "#efefef", "#f3f3f3", "#ffffff"];
const mixed = (hex: string, to: number, share: number) => `#${[1, 3, 5].map((at) => Math.round(parseInt(hex.slice(at, at + 2), 16) * (1 - share) + to * share).toString(16).padStart(2, "0")).join("")}`;
export const PALETTE: readonly string[] = [...GREYS, ...HUES, ...[0.8, 0.6, 0.4].flatMap((share) => HUES.map((hue) => mixed(hue, 255, share))), ...[0.25, 0.5].flatMap((share) => HUES.map((hue) => mixed(hue, 0, share)))];

export function Colors(props: { value: string | null; onPick(color: string | null): void; /** What no colour of its own is called. */ none?: string; /** Colours of the file itself, such as its theme. */ own?: readonly { value: string; label: string }[] }) {
  const { value } = props;
  const swatch = (color: string, name: string, key: string | number) => <button key={key} type="button" title={name} aria-label={name} aria-pressed={value?.toLowerCase() === color} style={{ background: color }} onClick={() => props.onPick(color)} />;
  return (
    <div className="bbmd-colors">
      {props.none ? (
        <button type="button" data-first className="bbmd-popup-item" onClick={() => props.onPick(null)}>
          <span aria-hidden className="bbmd-popup-icon"><Icon name={value === null ? "tick" : "close"} /></span>
          {props.none}
        </button>
      ) : null}
      {props.own?.length ? <div role="group" aria-label="Colours of this file">{props.own.map(({ value: color, label }, i) => swatch(color.toLowerCase(), label, i))}</div> : null}
      <div role="group" aria-label="Colours">{PALETTE.map((color, i) => swatch(color, color, i))}</div>
      <label className="bbmd-popup-item">
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(value ?? "") ? value! : "#000000"} onChange={(event) => props.onPick(event.target.value)} />
        Another colour
      </label>
    </div>
  );
}

/** A colour of the text, of a cell and so on. The bar below the picture has it. */
export function ColorDrop(props: { icon: IconName; title: string; value: string | null; none?: string; own?: readonly { value: string; label: string }[]; disabled?: boolean; onPick(color: string | null): void }) {
  return (
    <Drop title={props.title} disabled={props.disabled} className="bbmd-color-drop" text={<span aria-hidden className="bbmd-color-bar" style={{ background: props.value ?? "transparent" }} />} icon={props.icon}>
      {(close) => <Colors value={props.value} none={props.none} own={props.own} onPick={(color) => { props.onPick(color); close(); }} />}
    </Drop>
  );
}

/** A window over all else, for what needs more than one answer. Esc closes it. */
export function Dialog(props: { title: string; onClose(): void; children: ReactNode; /** The buttons at its end. */ actions?: ReactNode; wide?: boolean; onSubmit?(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useSoftLeave(ref);
  useEffect(() => {
    const element = ref.current!;
    if (element.showModal) element.showModal();
    else element.setAttribute("open", "");
    // Not the button that closes it, which the browser takes.
    (element.querySelector<HTMLElement>('.bbmd-dialog-body :is(input:not([type="checkbox"]), textarea, select)') ?? element.querySelector<HTMLElement>(".bbmd-dialog-body button:not(:disabled), footer button:not(:disabled)"))?.focus();
  }, []);
  return (
    <dialog ref={ref} aria-label={props.title} className={`bbmd-dialog ${props.wide ? "bbmd-dialog-wide" : ""}`} onCancel={(event) => { event.preventDefault(); props.onClose(); }} onKeyDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.target === ref.current && props.onClose()}>
      <form onSubmit={(event) => { event.preventDefault(); props.onSubmit?.(); }}>
        <header>
          <strong>{props.title}</strong>
          <button type="button" className="bbmd-tool bbmd-square" aria-label="Close" onClick={props.onClose}><Icon name="close" /></button>
        </header>
        <div className="bbmd-dialog-body">{props.children}</div>
        {props.actions ? <footer>{props.actions}</footer> : null}
      </form>
    </dialog>
  );
}
