// A button of a toolbar: a picture, with its name in a tip.
import { Icon, type IconName } from "./icons";
import { wordsAndKeys } from "./Tips";

export function Tool(props: { icon: IconName; title: string; /** Null: it isn't on or off. */ active?: boolean | null; run(): void; disabled?: boolean; danger?: boolean; /** Its name in the More menu. In the bar only its picture shows. */ label?: string }) {
  const { title, label } = props;
  const keys = wordsAndKeys(title)[1];
  return (
    <button
      type="button"
      data-tip={title}
      aria-label={title}
      aria-pressed={props.active ?? undefined}
      disabled={props.disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={props.run}
      className={`bbmd-tool bbmd-square ${props.danger ? "bbmd-danger" : ""}`}
    >
      <Icon name={props.icon} />
      {label ? <span className="bbmd-more-word">{label}</span> : null}
      {label && keys ? <small className="bbmd-more-word">{keys}</small> : null}
    </button>
  );
}
