// What a table is made of: its columns, indexes, foreign keys and triggers, and the SQL that made it.
import { Fragment } from "react";
import { experimental_copyToClipboard as copyToClipboard } from "@get-bb/plugin-sdk/app";
import { Icon } from "../../editor/icons";
import type { Entry, TableInfo } from "./contract";
import { sql } from "./sql";

export function Code({ text }: { text: string }) {
  let state = "";
  return (
    <pre className="bbmd-db-code">
      {text.split("\n").map((line, i) => {
        const before = state;
        state = sql.stateAfter(line, state, i === 0);
        return <Fragment key={i}>{sql.partsOf(line, before, state).map(([part, kind], j) => (kind ? <span key={j} className={`bbmd-source-${kind}`}>{part}</span> : part))}{"\n"}</Fragment>;
      })}
    </pre>
  );
}

export function Structure({ entry, info, entries, problem, onTable }: { /** Null: the table SQLite keeps for itself. */ entry: Entry; info: TableInfo | undefined; entries: readonly Entry[]; problem: string | null; onTable(name: string): void }) {
  const made = entries.filter(({ type, table }) => type === "trigger" && table === entry.name);
  const to = (name: string) => (entries.some((one) => one.name === name) ? <button type="button" className="bbmd-db-link" onClick={() => onTable(name)}>{name}</button> : name);
  return (
    <div className="bbmd-db-structure" tabIndex={0} role="region" aria-label={`Structure of ${entry.name}`}>
      {problem ? <p role="alert" className="bbmd-db-problem">{problem}</p> : null}
      {info ? (
        <>
          <h3>{info.columns.length} columns</h3>
          <div className="bbmd-db-scroll"><table>
            <thead><tr><th>Name</th><th>Type</th><th>Key</th><th>Null</th><th>Default</th><th>From</th></tr></thead>
            <tbody>
              {info.columns.map((column) => (
                <tr key={column.name}>
                  <th scope="row">{column.name}</th>
                  <td className="bbmd-db-type">{column.type.toLowerCase() || <em>any</em>}{column.generated ? <small> generated, {column.generated}</small> : null}</td>
                  <td>{column.key ? `primary${info.columns.filter(({ key }) => key).length > 1 ? `, ${column.key}` : ""}` : ""}</td>
                  <td>{column.notNull ? "no" : ""}</td>
                  <td className="bbmd-db-type">{column.default}</td>
                  <td>{column.link ? <>{to(column.link.table)}.{column.link.column}</> : ""}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          {info.indexes.length ? <><h3>Indexes</h3><ul>{info.indexes.map(({ name, unique, columns, where, from }) => <li key={name}><strong>{name}</strong> on {columns.join(", ")}<small>{[unique && "unique", where && "only some rows", from === "pk" && "primary key"].filter(Boolean).join(", ")}</small></li>)}</ul></> : null}
          {info.links.length ? <><h3>Foreign keys</h3><ul>{info.links.map(({ columns, table, to: others, onUpdate, onDelete }, i) => <li key={i}>{columns.join(", ")} → {to(table)} ({others.join(", ")})<small>{[onDelete !== "NO ACTION" && `on delete ${onDelete.toLowerCase()}`, onUpdate !== "NO ACTION" && `on update ${onUpdate.toLowerCase()}`].filter(Boolean).join(", ")}</small></li>)}</ul></> : null}
        </>
      ) : null}
      {entry.sql ? <Made name={entry.name} text={entry.sql} /> : <p className="text-muted-foreground">SQLite made this for itself, so there is no SQL for it.</p>}
      {made.map(({ name, sql: text }) => <Made key={name} name={`Trigger ${name}`} text={text ?? ""} />)}
    </div>
  );
}

const Made = ({ name, text }: { name: string; text: string }) => (
  <section>
    <h3>SQL of {name}<button type="button" className="bbmd-tool bbmd-square" title="Copy" aria-label={`Copy the SQL of ${name}`} onClick={() => void copyToClipboard({ text })}><Icon name="copy" /></button></h3>
    <Code text={text} />
  </section>
);
