import { useRef, useState } from "react";
import { fieldsIn, isFrontMatter, withField, withNewField, withoutField, type Field } from "./front-matter";

const LOOK = "min-w-0 flex-1 rounded border border-transparent bg-transparent px-2 py-1 outline-none hover:border-border focus:border-ring disabled:hover:border-transparent";

/** The front matter of a file as a form. `onChange` gets all of it, "" when the last field goes. */
export function Properties(props: { front: string; open: boolean; compact?: boolean; editable: boolean; onOpen(open: boolean): void; onChange(front: string): void }) {
  const { front, editable } = props;
  const fields = fieldsIn(front);
  const [asText, setAsText] = useState(false);
  const [name, setName] = useState("");
  /** What is typed in a field is put into what was there before the first letter, so that its quotes don't change on the way. */
  const typing = useRef({ field: "", base: "", wrote: "" });
  const change = (field: string, value: Field["value"]): boolean => {
    const own = typing.current;
    if (own.field !== field || own.wrote !== front) Object.assign(own, { field, base: front });
    const next = withField(own.base, field, value);
    if (next === null) return false;
    own.wrote = next;
    if (next !== front) props.onChange(next);
    return true;
  };
  const settle = () => void (typing.current.field = "");
  const added = name.trim() ? withNewField(front, name.trim()) : null;

  return (
    <details open={props.open} onToggle={(event) => props.onOpen(event.currentTarget.open)} className={props.compact ? "px-4 pt-3 text-xs" : "mx-auto mt-4 max-w-3xl px-12 text-sm"}>
      <summary className="cursor-pointer select-none text-muted-foreground">Properties{fields?.length ? ` (${fields.length})` : ""}</summary>
      {asText || !fields ? (
        <AsText key={String(asText)} front={front} editable={editable} onChange={props.onChange} />
      ) : (
        <div className="mt-2" onBlur={settle}>
          {fields.map((field) => (
            <div key={field.name} className="bbmd-field group flex items-start gap-2">
              <label htmlFor={`bbmd-field-${field.name}`} className="w-32 shrink-0 truncate py-1 text-muted-foreground" title={field.name}>
                {field.name}
              </label>
              <Value key={field.kind} field={field} editable={editable} onChange={(value) => change(field.name, value)} />
              {editable ? (
                <button type="button" aria-label={`Remove ${field.name}`} title="Remove" className="rounded px-1.5 py-1 text-muted-foreground opacity-0 hover:bg-state-hover focus:opacity-100 group-hover:opacity-100" onClick={() => props.onChange(withoutField(front, field.name))}>
                  ✕
                </button>
              ) : null}
            </div>
          ))}
        </div>
      )}
      {editable && fields ? (
        <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
          {asText ? null : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (added === null) return;
                props.onChange(added);
                setName("");
              }}
            >
              <input aria-label="Name of a new property" placeholder="+ Add property" value={name} aria-invalid={(name.trim() && added === null) || undefined} title={name.trim() && added === null ? "Letters, digits, - and _, and not one that is there" : undefined} onChange={(event) => setName(event.target.value)} className={`${LOOK} w-36`} />
            </form>
          )}
          <button type="button" className="ml-auto rounded px-2 py-1 hover:bg-state-hover" onClick={() => setAsText(!asText)}>
            {asText ? "As form" : "As text"}
          </button>
        </div>
      ) : null}
    </details>
  );
}

function Value({ field, editable, onChange }: { field: Field; editable: boolean; onChange(value: Field["value"]): boolean }) {
  /** What is in the field while the user types, as a space at the end isn't written. */
  const [typed, setTyped] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);
  const { kind, value } = field;
  const id = `bbmd-field-${field.name}`;
  const text = {
    id,
    disabled: !editable,
    value: typed ?? String(value),
    "aria-invalid": wrong || undefined,
    title: wrong ? "This can't be kept as it is" : undefined,
    onChange: (event: { target: { value: string } }) => {
      setTyped(event.target.value);
      setWrong(!onChange(event.target.value));
    },
    onBlur: () => {
      setTyped(null);
      setWrong(false);
    },
  };
  if (kind === "raw") return <pre className="min-w-0 flex-1 overflow-x-auto px-2 py-1 font-mono text-xs" title="Change it under “As text”">{String(value).trimStart()}</pre>;
  if (kind === "check") return <input id={id} type="checkbox" className="ml-2 mt-2" disabled={!editable} checked={value === true} onChange={(event) => onChange(event.target.checked)} />;
  if (kind === "date") return <input {...text} type="date" className={LOOK} />;
  if (kind === "lines" || String(value).length > 70) return <textarea {...text} rows={1} className={`${LOOK} bbmd-grows resize-none`} onKeyDown={(event) => kind !== "lines" && event.key === "Enter" && event.preventDefault()} />;
  if (kind === "text") return <input {...text} className={LOOK} />;

  const items = value as string[];
  const add = () => {
    const item = typed?.trim();
    if (!item) return;
    if (!items.includes(item) && !onChange([...items, item])) return setWrong(true);
    setTyped("");
  };
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 px-2 py-1">
      {items.map((item, at) => (
        <span key={`${at} ${item}`} className="rounded bg-muted px-1.5">
          {item}
          {editable ? (
            <button type="button" aria-label={`Remove ${item}`} className="ml-1 text-muted-foreground hover:text-foreground" onClick={() => onChange(items.filter((_, other) => other !== at))}>
              ×
            </button>
          ) : null}
        </span>
      ))}
      {editable ? (
        <input
          {...text}
          value={typed ?? ""}
          placeholder="Add…"
          className="w-24 min-w-0 flex-1 bg-transparent outline-none"
          onChange={(event) => {
            setTyped(event.target.value);
            setWrong(false);
          }}
          onBlur={() => {
            add();
            setTyped(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === ",") add();
            else if (event.key === "Backspace" && !typed && items.length) onChange(items.slice(0, -1));
            else return;
            event.preventDefault();
          }}
        />
      ) : null}
    </div>
  );
}

/** For what the form can't show: between the two `---`. */
function AsText({ front, editable, onChange }: { front: string; editable: boolean; onChange(front: string): void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const [first, last] = [front.slice(0, front.indexOf("\n") + 1), /\n[^\n]*\n?$/.exec(front)![0]];
  const wrong = typed !== null && !isFrontMatter(first + typed + last);
  return (
    <>
      <textarea
        aria-label="Front matter"
        spellCheck={false}
        disabled={!editable}
        rows={1}
        className="bbmd-grows mt-2 w-full resize-none rounded-md bg-muted p-3 font-mono text-xs outline-none focus:ring-1 focus:ring-ring"
        value={typed ?? front.slice(first.length, front.length - last.length)}
        onBlur={() => wrong || setTyped(null)}
        onChange={(event) => {
          setTyped(event.target.value);
          if (isFrontMatter(first + event.target.value + last)) onChange(first + event.target.value + last);
        }}
      />
      {wrong ? <p role="alert" className="text-xs text-destructive">A line with only --- would end it here, so this isn't saved yet.</p> : null}
    </>
  );
}
