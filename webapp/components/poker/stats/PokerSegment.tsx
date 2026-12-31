"use client";

type Props<T extends string> = {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (id: T) => void;
  className?: string;
};

/** One-of-many switch used by every control on the statistics page. */
export function PokerSegment<T extends string>({
  label,
  value,
  options,
  onChange,
  className = "",
}: Props<T>) {
  return (
    <div className={`poker-seg ${className}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={o.id === value}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
