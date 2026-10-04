interface Option<T extends string> {
  id: T;
  label: string;
}

export function Segmented<T extends string>(props: {
  label: string;
  options: Option<T>[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="field">
      <div className="field-label" id={`seg-${props.label}`}>{props.label}</div>
      <div className="segmented" role="group" aria-labelledby={`seg-${props.label}`}>
        {props.options.map((o) => (
          <button
            key={o.id}
            type="button"
            className="seg-btn"
            aria-pressed={o.id === props.value}
            onClick={() => props.onChange(o.id)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
