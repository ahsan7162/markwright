import { Fragment, useEffect, useRef, useState } from "react";
import { floating, type Anchor } from "./menus";
import type { PieceForm as Form } from "./raw-pieces";

/** Changes a footnote, a formula or a reference link. `onApply` says what is wrong, if something is. */
export function PieceForm(props: { anchor: Anchor; form: Form; onApply(values: string[]): string | null; onOpen?(): void; onClose(): void }) {
  const { form } = props;
  const [values, setValues] = useState(() => form.fields.map(({ value }) => value));
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLElement | null>(null);
  useEffect(() => first.current?.focus(), []);
  const look = "block w-full rounded border border-border bg-transparent px-2 py-1 text-sm outline-none focus:border-ring";
  const submit = () => setError(props.onApply(values));
  return (
    <form
      aria-label={form.title}
      className="bbmd-menu"
      style={{ ...floating(props.anchor), left: `max(0px, min(${props.anchor.x}px, 100% - 380px))`, width: 380, maxWidth: "100%" }}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") props.onClose();
        else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit();
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {form.fields.map(({ label, lines, help }, index) => {
        const field = {
          value: values[index],
          spellCheck: !lines ? false : undefined,
          "aria-invalid": error !== null || undefined,
          ref: (element: HTMLElement | null) => void (index === 0 && (first.current = element)),
          onChange: (event: { target: { value: string } }) => {
            setValues(values.map((value, at) => (at === index ? event.target.value : value)));
            setError(null);
          },
        };
        return (
          <Fragment key={index}>
            <label className="block px-1 pb-1">
              <span className="text-xs text-muted-foreground">{label}</span>
              {lines ? <textarea {...field} rows={Math.min(12, Math.max(3, values[index]!.split("\n").length + 1))} className={`${look} resize-y font-mono`} /> : <input {...field} className={look} />}
            </label>
            {help ? <p className="px-1 pb-1 text-xs text-muted-foreground">{help}</p> : null}
          </Fragment>
        );
      })}
      {error ? <p role="alert" className="px-1 text-xs text-destructive">{error}</p> : null}
      <div className="flex justify-end gap-1 px-1 pt-1">
        {props.onOpen ? (
          <button type="button" className="mr-auto rounded px-2 py-0.5 text-sm hover:bg-state-hover" onClick={props.onOpen}>
            Open
          </button>
        ) : null}
        <button type="button" className="rounded px-2 py-0.5 text-sm hover:bg-state-hover" onClick={props.onClose}>
          Cancel
        </button>
        <button type="submit" title="Apply (⌘Enter)" className="rounded border border-border px-2 py-0.5 text-sm hover:bg-state-hover">
          Apply
        </button>
      </div>
    </form>
  );
}
