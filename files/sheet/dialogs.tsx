// The windows of the sheet editor for what needs more than one answer.
import { useMemo, useState, type ReactNode } from "react";
import { Icon } from "../../editor/icons";
import { ColorDrop, Dialog, Popup } from "../kit/popup";
import { compareCells, headerNames, passes, shown, type SortKey } from "./edit";
import { formatNumber } from "./format";
import { cellAt, cellsOf, rowAt, type ChartSpec, type CondRule, type Filter, type FilterRule, type Scalar, type Sheet, type TestOp, type Validation } from "./model";
import { colName, parseRange, parseRanges, rangeName, rangesText, type Range } from "./refs";
import type { LookChange, Styles } from "./styles";

const Actions = ({ onClose, does, disabled, more }: { onClose(): void; does: string; disabled?: boolean; more?: ReactNode }) => (
  <>
    {more}
    <span className="flex-1" />
    <button type="button" className="bbmd-tool bbmd-lined" onClick={onClose}>Cancel</button>
    <button type="submit" className="bbmd-tool bbmd-main" disabled={disabled}>{does}</button>
  </>
);
const Choice = ({ label, value, onChange, options }: { label: string; value: string; onChange(value: string): void; options: readonly (readonly [string, string])[] }) => (
  <label>
    {label}
    <select className="bbmd-field" value={value} onChange={(event) => onChange(event.target.value)}>{options.map(([one, words]) => <option key={one} value={one}>{words}</option>)}</select>
  </label>
);
const Text = ({ label, value, onChange, placeholder, auto, problem }: { label: string; value: string; onChange(value: string): void; placeholder?: string; auto?: boolean; problem?: string | null }) => (
  <label>
    {label}
    <input autoFocus={auto} className="bbmd-field" value={value} placeholder={placeholder} spellCheck={false} aria-invalid={problem ? true : undefined} onChange={(event) => onChange(event.target.value)} />
    {problem ? <small className="bbmd-dialog-problem">{problem}</small> : null}
  </label>
);
const Tick = ({ label, value, onChange }: { label: string; value: boolean; onChange(value: boolean): void }) => (
  <label className="bbmd-inline"><input type="checkbox" checked={value} onChange={(event) => onChange(event.target.checked)} />{label}</label>
);

// ---- Sorting. ----

export function SortDialog(props: { sheet: Sheet; range: Range; hasHead: boolean; onClose(): void; onSort(keys: SortKey[], hasHead: boolean): void }) {
  const { sheet, range } = props;
  const [head, setHead] = useState(props.hasHead);
  const [keys, setKeys] = useState<SortKey[]>([{ col: range.c1, down: false }]);
  const names = useMemo(() => headerNames(sheet, range), [sheet, range]);
  const columns = names.map((name, i) => [String(range.c1 + i), head ? name : `Column ${colName(range.c1 + i)}`] as const);
  const set = (at: number, change: Partial<SortKey>) => setKeys(keys.map((key, i) => (i === at ? { ...key, ...change } : key)));
  return (
    <Dialog title={`Sort ${rangeName(range)}`} onClose={props.onClose} onSubmit={() => props.onSort(keys, head)} actions={<Actions onClose={props.onClose} does="Sort" />}>
      <Tick label="The first row has titles" value={head} onChange={setHead} />
      {keys.map((key, i) => (
        <div key={i} className="bbmd-dialog-row">
          <Choice label={i ? "Then by" : "Sort by"} value={String(key.col)} onChange={(col) => set(i, { col: Number(col) })} options={columns} />
          <Choice label="Order" value={key.down ? "down" : "up"} onChange={(order) => set(i, { down: order === "down" })} options={[["up", "A to Z, small to large"], ["down", "Z to A, large to small"]]} />
          {i ? <button type="button" className="bbmd-tool bbmd-square" aria-label="Leave this out" onClick={() => setKeys(keys.filter((_, at) => at !== i))}><Icon name="close" /></button> : null}
        </div>
      ))}
      <button type="button" className="bbmd-tool bbmd-lined self-start" disabled={keys.length >= columns.length} onClick={() => setKeys([...keys, { col: Number(columns.find(([col]) => !keys.some((key) => key.col === Number(col)))![0]), down: false }])}><Icon name="plus" />Another column</button>
    </Dialog>
  );
}

// ---- The filter of one column. ----

const OPS: readonly (readonly [TestOp, string])[] = [["contains", "contains"], ["excludes", "doesn't contain"], ["begins", "begins with"], ["ends", "ends with"], ["=", "is"], ["<>", "is not"], [">", "is more than"], [">=", "is at least"], ["<", "is less than"], ["<=", "is at most"]];
const MOST_SHOWN = 400;
export function FilterPopup(props: { at: Element; sheet: Sheet; col: number; styles: Styles | null; date1904: boolean; onClose(): void; onSort(down: boolean): void; onRule(rule: FilterRule | null): void }) {
  const { sheet, col, styles } = props;
  const filter = sheet.filter!;
  const own = col - filter.range.c1;
  const rule = filter.columns.get(own) ?? null;
  const [query, setQuery] = useState("");
  const [tests, setTests] = useState(() => [0, 1].map((i) => (rule?.kind === "test" ? rule.tests[i] : undefined) ?? { op: "contains" as TestOp, value: "" }));
  const [and, setAnd] = useState(rule?.kind !== "test" || rule.and);
  const isTest = tests.some(({ value }) => value !== "");
  // What the other columns' filters leave.
  const texts = useMemo(() => {
    const found = new Map<string, { value: Scalar; count: number }>();
    const others = [...filter.columns].filter(([at]) => at !== own);
    for (let row = filter.range.r1 + 1; row <= Math.min(filter.range.r2, sheet.rowCount - 1); row += 1) {
      const cells = cellsOf(rowAt(sheet, row));
      if (others.some(([at, one]) => !passes(one, cells[filter.range.c1 + at], shown(cells[filter.range.c1 + at], styles, props.date1904)))) continue;
      const text = shown(cells[col], styles, props.date1904);
      const known = found.get(text);
      if (known) known.count += 1;
      else found.set(text, { value: cells[col]?.v ?? null, count: 1 });
    }
    return [...found].sort(([, a], [, b]) => compareCells(a.value, b.value, false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [show, setShow] = useState<ReadonlySet<string>>(() => (rule?.kind === "values" ? rule.show : new Set(texts.map(([text]) => text))));
  const fits = query ? texts.filter(([text]) => text.toLowerCase().includes(query.toLowerCase())) : texts;
  const set = (all: readonly string[], on: boolean) => {
    const next = new Set(show);
    for (const text of all) if (on) next.add(text);
      else next.delete(text);
    setShow(next);
  };
  const apply = () => {
    if (isTest) props.onRule({ kind: "test", tests: tests.filter(({ value }) => value !== ""), and });
    else {
      // A search with Enter shows what it found.
      const wanted = query ? new Set(fits.map(([text]) => text).filter((text) => show.has(text))) : show;
      props.onRule(texts.every(([text]) => wanted.has(text)) ? null : { kind: "values", show: wanted });
    }
    props.onClose();
  };
  return (
    <Popup at={props.at} onClose={props.onClose} role="dialog" label={`Filter column ${colName(col)}`} className="bbmd-sheet-filter">
      <form onSubmit={(event) => { event.preventDefault(); apply(); }} onKeyDown={(event) => event.key !== "Escape" && event.stopPropagation()}>
        <button type="button" className="bbmd-popup-item" onClick={() => { props.onSort(false); props.onClose(); }}><span className="bbmd-popup-icon"><Icon name="sort-down" /></span>Sort A to Z</button>
        <button type="button" className="bbmd-popup-item" onClick={() => { props.onSort(true); props.onClose(); }}><span className="bbmd-popup-icon"><Icon name="sort-up" /></span>Sort Z to A</button>
        <div className="bbmd-popup-line" />
        {tests.map((test, i) => {
          const set2 = (change: Partial<typeof test>) => setTests(tests.map((one, at) => (at === i ? { ...one, ...change } : one)));
          // The second one only once there is a first.
          return i === 0 || isTest ? (
            <div key={i} className="bbmd-sheet-filter-test">
              {i ? <select aria-label="Both conditions, or one of them" className="bbmd-field" value={and ? "and" : "or"} onChange={(event) => setAnd(event.target.value === "and")}><option value="and">and</option><option value="or">or</option></select> : null}
              <select aria-label={i ? "Second condition" : "Condition"} className="bbmd-field" value={test.op} onChange={(event) => set2({ op: event.target.value as TestOp })}>{OPS.map(([op, words]) => <option key={op} value={op}>{words}</option>)}</select>
              <input aria-label={i ? "Second value" : "Value"} className="bbmd-field" placeholder="Any value" value={test.value} onChange={(event) => set2({ value: event.target.value })} />
            </div>
          ) : null;
        })}
        <fieldset disabled={isTest}>
          <input data-first className="bbmd-field" aria-label="Search the values" placeholder="Search the values" value={query} onChange={(event) => setQuery(event.target.value)} />
          <div className="bbmd-sheet-filter-all">
            <button type="button" onClick={() => set(fits.map(([text]) => text), true)}>Choose all</button>
            <button type="button" onClick={() => set(fits.map(([text]) => text), false)}>Choose none</button>
          </div>
          <div className="bbmd-sheet-filter-list">
            {fits.slice(0, MOST_SHOWN).map(([text, { count }]) => (
              <label key={text}><input type="checkbox" checked={show.has(text)} onChange={(event) => set([text], event.target.checked)} /><span>{text || "(empty)"}</span><small>{count}</small></label>
            ))}
            {fits.length > MOST_SHOWN ? <p>{(fits.length - MOST_SHOWN).toLocaleString()} more. Search to see them.</p> : null}
            {!fits.length ? <p>Nothing fits.</p> : null}
          </div>
        </fieldset>
        <footer>
          <button type="button" className="bbmd-tool" disabled={!rule} onClick={() => { props.onRule(null); props.onClose(); }}>Clear</button>
          <button type="submit" className="bbmd-tool bbmd-main">Apply</button>
        </footer>
      </form>
    </Popup>
  );
}

// ---- Rules that colour cells. ----

const RULES: readonly (readonly [string, string])[] = [
  ["greaterThan", "Is more than"], ["lessThan", "Is less than"], ["between", "Is between"], ["equal", "Is"], ["notEqual", "Is not"],
  ["containsText", "Contains the text"], ["beginsWith", "Begins with"], ["endsWith", "Ends with"], ["containsBlanks", "Is empty"], ["notContainsBlanks", "Isn't empty"], ["containsErrors", "Is an error"],
  ["duplicateValues", "Is there more than once"], ["uniqueValues", "Is there only once"], ["top", "Is one of the largest"], ["bottom", "Is one of the smallest"], ["above", "Is above the average"], ["below", "Is below the average"],
  ["expression", "Fits a formula of your own"], ["colorScale", "Colours from low to high"], ["dataBar", "A bar in the cell"], ["iconSet", "Small pictures"],
];
const LOOKS: readonly { name: string; look: LookChange }[] = [
  { name: "Red", look: { fill: "#ffc7ce", color: "#9c0006" } }, { name: "Yellow", look: { fill: "#ffeb9c", color: "#9c5700" } }, { name: "Green", look: { fill: "#c6efce", color: "#006100" } },
  { name: "Blue", look: { fill: "#cfe2ff", color: "#0b3d91" } }, { name: "Bold", look: { bold: true } }, { name: "Crossed out", look: { strike: true, color: "#7f7f7f" } },
];
const SCALES: readonly (readonly string[])[] = [["#f8696b", "#ffeb84", "#63be7b"], ["#63be7b", "#ffeb84", "#f8696b"], ["#ffffff", "#63be7b"], ["#ffffff", "#f8696b"], ["#5a8ac6", "#ffffff", "#f8696b"]];
const ICONS: readonly (readonly [string, string])[] = [["3TrafficLights1", "🔴 🟡 🟢"], ["3Arrows", "🔻 ➖ 🔺"], ["3Symbols", "❌ ⚠️ ✅"], ["5Arrows", "↓ ↘ → ↗ ↑"], ["5Quarters", "○ ◔ ◑ ◕ ●"]];
export const ruleWords = (rule: CondRule): string => {
  const kind = rule.type === "cellIs" ? rule.operator! : rule.type === "top10" ? (rule.bottom ? "bottom" : "top") : rule.type === "aboveAverage" ? (rule.below ? "below" : "above") : rule.type;
  const words = RULES.find(([one]) => one === kind)?.[1] ?? "A rule from the file";
  const value = rule.text ?? (rule.type === "top10" ? String(rule.rank ?? 10) : rule.type === "cellIs" || rule.type === "expression" ? rule.formulas.join(" and ") : "");
  return value ? `${words} ${value}` : words;
};
/** `5` and `A1` are formulas, words are texts. */
const asFormula = (text: string) => {
  const typed = text.trim();
  return typed.startsWith("=") ? typed.slice(1) : typed === "" || Number.isFinite(Number(typed)) || /^(?:TRUE|FALSE)$/i.test(typed) ? typed || '""' : `"${typed.replaceAll('"', '""')}"`;
};
export function RulesDialog(props: { sheet: Sheet; ranges: readonly Range[]; styles: Styles; onClose(): void; onChange(rules: readonly CondRule[]): void }) {
  const { sheet, styles } = props;
  const [adding, setAdding] = useState(!sheet.conditions.length);
  const [where, setWhere] = useState(rangesText(props.ranges));
  const [kind, setKind] = useState("greaterThan");
  const [[one, other], setValues] = useState(["", ""]);
  const [look, setLook] = useState<LookChange>(LOOKS[0]!.look);
  const [scale, setScale] = useState(0);
  const [bar, setBar] = useState("#638ec6");
  const [icons, setIcons] = useState("3TrafficLights1");
  const ranges = parseRanges(where.replace(/[,;]/g, " "));
  const takes = ["greaterThan", "lessThan", "between", "equal", "notEqual", "containsText", "beginsWith", "endsWith", "top", "bottom", "expression"].includes(kind);
  const drawn = ["colorScale", "dataBar", "iconSet"].includes(kind);
  const problem = !ranges.length ? "Such as A2:A20" : null;
  const add = () => {
    const first = rangeName({ ...ranges[0]!, r2: ranges[0]!.r1, c2: ranges[0]!.c1 });
    const text = one.replaceAll('"', '""');
    const base = { ranges, priority: 1, ...(drawn ? {} : { dxf: styles.addDiff(look) }) };
    const rule: CondRule =
      kind === "colorScale" ? { ...base, type: kind, formulas: [], colors: SCALES[scale]!, points: SCALES[scale]!.length === 3 ? [{ type: "min", value: null }, { type: "percentile", value: "50" }, { type: "max", value: null }] : [{ type: "min", value: null }, { type: "max", value: null }] }
      : kind === "dataBar" ? { ...base, type: kind, formulas: [], colors: [bar], points: [{ type: "min", value: null }, { type: "max", value: null }] }
      : kind === "iconSet" ? { ...base, type: kind, formulas: [], icons, points: Array.from({ length: Number(icons[0]) }, (_, i) => ({ type: "percent", value: String(Math.round((100 / Number(icons[0])) * i)) })) }
      : kind === "containsText" ? { ...base, type: kind, operator: kind, text: one, formulas: [`NOT(ISERROR(SEARCH("${text}",${first})))`] }
      : kind === "beginsWith" ? { ...base, type: kind, operator: kind, text: one, formulas: [`LEFT(${first},LEN("${text}"))="${text}"`] }
      : kind === "endsWith" ? { ...base, type: kind, operator: kind, text: one, formulas: [`RIGHT(${first},LEN("${text}"))="${text}"`] }
      : kind === "containsBlanks" ? { ...base, type: kind, formulas: [`LEN(TRIM(${first}))=0`] }
      : kind === "notContainsBlanks" ? { ...base, type: kind, formulas: [`LEN(TRIM(${first}))>0`] }
      : kind === "containsErrors" ? { ...base, type: kind, formulas: [`ISERROR(${first})`] }
      : kind === "top" || kind === "bottom" ? { ...base, type: "top10", formulas: [], rank: Math.max(1, Math.round(Number(one)) || 10), bottom: kind === "bottom" }
      : kind === "above" || kind === "below" ? { ...base, type: "aboveAverage", formulas: [], below: kind === "below" }
      : kind === "expression" ? { ...base, type: kind, formulas: [one.trim().replace(/^=/, "")] }
      : kind === "duplicateValues" || kind === "uniqueValues" ? { ...base, type: kind, formulas: [] }
      : { ...base, type: "cellIs", operator: kind, formulas: kind === "between" ? [asFormula(one), asFormula(other)] : [asFormula(one)] };
    // A new one counts first.
    props.onChange([rule, ...sheet.conditions.map((old) => ({ ...old, priority: old.priority + 1 }))]);
    setAdding(false);
  };
  const sorted = [...sheet.conditions].sort((a, b) => a.priority - b.priority);
  return (
    <Dialog title="Colour cells by rules" onClose={props.onClose} onSubmit={() => (adding ? add() : props.onClose())} actions={adding ? <Actions onClose={() => (sheet.conditions.length ? setAdding(false) : props.onClose())} does="Add the rule" disabled={problem !== null || (takes && kind !== "equal" && kind !== "notEqual" && !one.trim() && kind !== "top" && kind !== "bottom") || (kind === "between" && !other.trim())} /> : <button type="submit" className="bbmd-tool bbmd-main">Done</button>}>
      {adding ? (
        <>
          <Text label="Cells" value={where} onChange={setWhere} problem={problem} />
          <Choice label="When a cell" value={kind} onChange={setKind} options={RULES} />
          {takes ? (
            <div className="bbmd-dialog-row">
              <Text auto label={kind === "expression" ? "Formula, for the first cell" : kind === "top" || kind === "bottom" ? "How many" : "Value"} placeholder={kind === "expression" ? "=$C2>100" : kind === "top" || kind === "bottom" ? "10" : ""} value={one} onChange={(value) => setValues([value, other])} />
              {kind === "between" ? <Text label="and" value={other} onChange={(value) => setValues([one, value])} /> : null}
            </div>
          ) : null}
          {kind === "colorScale" ? <div role="group" aria-label="Colours" className="bbmd-samples">{SCALES.map((colors, i) => <button key={i} type="button" aria-label={`Colours ${i + 1}`} aria-pressed={scale === i} style={{ background: `linear-gradient(to right, ${colors.join(", ")})` }} onClick={() => setScale(i)} />)}</div> : null}
          {kind === "dataBar" ? <div role="group" aria-label="Colour" className="bbmd-samples">{["#638ec6", "#63c384", "#ff555a", "#ffb628", "#d6007b"].map((color) => <button key={color} type="button" aria-label={color} aria-pressed={bar === color} style={{ background: color }} onClick={() => setBar(color)} />)}</div> : null}
          {kind === "iconSet" ? <Choice label="Pictures" value={icons} onChange={setIcons} options={ICONS} /> : null}
          {drawn ? null : (
            <div role="group" aria-label="Look" className="bbmd-samples">
              {LOOKS.map(({ name, look: own }) => <button key={name} type="button" aria-pressed={look === own} style={{ background: own.fill ?? undefined, color: own.color ?? undefined, fontWeight: own.bold ? 700 : undefined, textDecoration: own.strike ? "line-through" : undefined }} onClick={() => setLook(own)}>{name}</button>)}
              <ColorDrop icon="fill" title="Another colour of the cell" value={look.fill ?? null} onPick={(fill) => setLook({ ...look, fill })} />
              <ColorDrop icon="text-color" title="Another colour of the text" value={look.color ?? null} onPick={(color) => setLook({ ...look, color })} />
            </div>
          )}
        </>
      ) : (
        <>
          <ul className="bbmd-rules">
            {sorted.map((rule, i) => {
              const own = rule.dxf === undefined ? null : styles.diff(rule.dxf);
              return (
                <li key={i}>
                  <span aria-hidden style={{ background: rule.colors ? (rule.colors.length > 1 ? `linear-gradient(to right, ${rule.colors.join(", ")})` : rule.colors[0]) : (own?.fill ?? undefined), color: own?.color ?? undefined }}>{rule.type === "iconSet" ? "●" : "Aa"}</span>
                  <p>{ruleWords(rule)}<small>{rangesText(rule.ranges)}</small></p>
                  <button type="button" className="bbmd-tool bbmd-square" title="Counts before the others" aria-label="Move up" disabled={i === 0} onClick={() => {
                    const next = [...sorted];
                    next.splice(i - 1, 2, next[i]!, next[i - 1]!);
                    props.onChange(next.map((one, at) => ({ ...one, priority: at + 1 })));
                  }}><Icon name="up" /></button>
                  <button type="button" className="bbmd-tool bbmd-square bbmd-danger" aria-label="Delete this rule" onClick={() => props.onChange(sheet.conditions.filter((one) => one !== rule))}><Icon name="delete" /></button>
                </li>
              );
            })}
          </ul>
          <button type="button" className="bbmd-tool bbmd-lined self-start" onClick={() => setAdding(true)}><Icon name="plus" />Add a rule</button>
        </>
      )}
    </Dialog>
  );
}

// ---- What a cell can have in it. ----

const COMPARE: readonly (readonly [string, string])[] = [["between", "between"], ["notBetween", "not between"], ["equal", "equal to"], ["notEqual", "not equal to"], ["greaterThan", "more than"], ["greaterThanOrEqual", "at least"], ["lessThan", "less than"], ["lessThanOrEqual", "at most"]];
export function ValidationDialog(props: { ranges: readonly Range[]; old: Validation | null; onClose(): void; onSet(validation: Validation | null): void }) {
  const { old } = props;
  const isWords = old?.type === "list" && /^".*"$/s.test(old.formula1);
  const [type, setType] = useState(old ? (old.type === "list" && !isWords ? "range" : old.type) : "list");
  const [operator, setOperator] = useState(old?.operator ?? "between");
  const [one, setOne] = useState(old ? (isWords ? old.formula1.slice(1, -1).replaceAll('""', '"').split(",").join("\n") : old.formula1) : "");
  const [other, setOther] = useState(old?.formula2 ?? "");
  const [stop, setStop] = useState((old?.style ?? "stop") === "stop");
  const [error, setError] = useState(old?.error ?? "");
  const [prompt, setPrompt] = useState(old?.prompt ?? "");
  const choices = one.split(/\n/).map((choice) => choice.trim()).filter(Boolean);
  const two = operator === "between" || operator === "notBetween";
  // Excel keeps the choices in one text, with commas between and not longer than this.
  const problem = type === "list" ? (choices.some((choice) => choice.includes(",")) ? "A choice can't have a comma in it. Put the choices in cells instead." : choices.join(",").length > 255 ? "That is too long. Put the choices in cells instead." : null) : null;
  const clean = (text: string) => text.trim().replace(/^=/, "");
  return (
    <Dialog title={`What ${rangesText(props.ranges)} can have`} onClose={props.onClose} actions={<Actions onClose={props.onClose} does="Set" disabled={problem !== null || !one.trim() || (two && !["list", "range", "custom"].includes(type) && !other.trim())} more={old ? <button type="button" className="bbmd-tool bbmd-danger" onClick={() => props.onSet(null)}>Take it away</button> : null} />} onSubmit={() => props.onSet({
      ranges: props.ranges, type: type === "range" ? "list" : type, operator, blank: true, style: stop ? "stop" : "warning",
      formula1: type === "list" ? `"${choices.join(",").replaceAll('"', '""')}"` : clean(one), formula2: two && !["list", "range", "custom"].includes(type) ? clean(other) : "",
      ...(error ? { error } : {}), ...(prompt ? { prompt } : {}),
    })}>
      <Choice label="Only" value={type} onChange={(value) => { setType(value); setOne(""); setOther(""); }} options={[["list", "one of these choices"], ["range", "one of the values in some cells"], ["whole", "whole numbers"], ["decimal", "numbers"], ["date", "dates"], ["time", "times"], ["textLength", "texts of some length"], ["custom", "what fits a formula"]]} />
      {type === "list" ? <label>Choices, each on a line<textarea autoFocus className="bbmd-field" rows={5} value={one} onChange={(event) => setOne(event.target.value)} onKeyDown={(event) => event.stopPropagation()} />{problem ? <small className="bbmd-dialog-problem">{problem}</small> : null}</label>
        : type === "range" ? <Text auto label="Cells with the choices" placeholder="Lists!$A$1:$A$20" value={one} onChange={setOne} />
        : type === "custom" ? <Text auto label="Formula, for the first cell" placeholder="=LEN(A1)<10" value={one} onChange={setOne} />
        : (
          <div className="bbmd-dialog-row">
            <Choice label="That are" value={operator} onChange={setOperator} options={COMPARE} />
            <Text auto label="Value" placeholder={type === "date" ? "=DATE(2026,1,1)" : ""} value={one} onChange={setOne} />
            {two ? <Text label="and" value={other} onChange={setOther} /> : null}
          </div>
        )}
      <Tick label="Keep other values out" value={stop} onChange={setStop} />
      <Text label="What to say about another value" value={error} onChange={setError} />
      <Text label="A hint when the cell is chosen" value={prompt} onChange={setPrompt} />
    </Dialog>
  );
}

// ---- Charts. ----

const KINDS: readonly (readonly [ChartSpec["kind"], string])[] = [["column", "Columns"], ["bar", "Bars"], ["line", "Lines"], ["area", "Areas"], ["pie", "Pie"], ["doughnut", "Ring"], ["scatter", "Points"]];
export function ChartDialog(props: { spec: ChartSpec; isNew: boolean; onClose(): void; onSet(spec: ChartSpec): void }) {
  const [spec, setSpec] = useState(props.spec);
  const [where, setWhere] = useState(rangeName(props.spec.range));
  const range = parseRange(where);
  const set = (change: Partial<ChartSpec>) => setSpec({ ...spec, ...change });
  return (
    <Dialog title={props.isNew ? "Insert a chart" : "Change the chart"} onClose={props.onClose} onSubmit={() => range && props.onSet({ ...spec, range })} actions={<Actions onClose={props.onClose} does={props.isNew ? "Insert" : "Change"} disabled={!range} />}>
      <div role="group" aria-label="Kind" className="bbmd-samples">{KINDS.map(([kind, words]) => <button key={kind} type="button" aria-pressed={spec.kind === kind} onClick={() => set({ kind, stacked: false })}>{words}</button>)}</div>
      <Text auto label="Title" value={spec.title} onChange={(title) => set({ title })} />
      <Text label="Cells" value={where} onChange={setWhere} problem={range ? null : "Such as A1:D10"} />
      <Tick label="The first row has the names of the series" value={spec.headerRow} onChange={(headerRow) => set({ headerRow })} />
      <Tick label={spec.kind === "scatter" ? "The first column has the places from left to right" : "The first column has the labels"} value={spec.headerCol} onChange={(headerCol) => set({ headerCol })} />
      {["column", "bar", "area"].includes(spec.kind) ? <Tick label="On top of each other" value={spec.stacked} onChange={(stacked) => set({ stacked })} /> : null}
      <Tick label="Show what each colour is" value={spec.legend} onChange={(legend) => set({ legend })} />
    </Dialog>
  );
}
/** What a chart of these cells most likely is. */
export function guessChart(sheet: Sheet, range: Range): ChartSpec {
  const number = (row: number, col: number) => typeof cellAt(sheet, row, col)?.v === "number";
  const headerRow = range.r2 > range.r1 && !number(range.r1, range.c2);
  const headerCol = range.c2 > range.c1 && !number(range.r2, range.c1);
  return { kind: "column", stacked: false, title: "", range, sheet: sheet.id, headerRow, headerCol, legend: range.c2 - range.c1 > (headerCol ? 1 : 0) };
}

// ---- Small ones. ----

const FORMATS = ["0", "0.00", "#,##0", "#,##0.00", "0%", "0.00%", "0.00E+00", "$#,##0.00", "€#,##0.00", "#,##0;[Red]-#,##0", "yyyy-mm-dd", "dd/mm/yyyy", "d mmm yyyy", "dddd, d mmmm yyyy", "h:mm AM/PM", "hh:mm:ss", "[h]:mm", "# ?/?", "@"];
export function FormatDialog(props: { format: string; value: Scalar; date1904: boolean; onClose(): void; onSet(format: string): void }) {
  const [format, setFormat] = useState(props.format === "General" ? "" : props.format);
  const sample = typeof props.value === "number" ? props.value : 1234.567;
  const show = (one: string) => {
    try {
      return formatNumber(sample, one || "General", props.date1904).text;
    } catch {
      return "";
    }
  };
  return (
    <Dialog title="A number format of your own" onClose={props.onClose} onSubmit={() => props.onSet(format.trim() || "General")} actions={<Actions onClose={props.onClose} does="Use it" />}>
      <Text auto label="Format" value={format} placeholder="General" onChange={setFormat} />
      <p className="bbmd-sample-text">{show(format)}</p>
      <div className="bbmd-formats">{FORMATS.map((one) => <button key={one} type="button" aria-pressed={one === format} onClick={() => setFormat(one)}><code>{one}</code><span>{show(one)}</span></button>)}</div>
    </Dialog>
  );
}
export function LinkDialog(props: { url: string; text: string; isNew: boolean; onClose(): void; onSet(url: string | null, text: string): void }) {
  const [url, setUrl] = useState(props.url);
  const [text, setText] = useState(props.text);
  return (
    <Dialog title={props.isNew ? "Insert a link" : "Change the link"} onClose={props.onClose} onSubmit={() => props.onSet(url.trim(), text)} actions={<Actions onClose={props.onClose} does="Set" disabled={!url.trim()} more={props.isNew ? null : <button type="button" className="bbmd-tool bbmd-danger" onClick={() => props.onSet(null, text)}>Take it away</button>} />}>
      <Text auto label="Address, or #Sheet2!A1 for a place in this file" value={url} placeholder="https://" onChange={setUrl} />
      <Text label="Text" value={text} onChange={setText} />
    </Dialog>
  );
}
export type { Filter };
