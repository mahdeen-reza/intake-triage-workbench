import { Select } from '@/components/form/fields';

/** Planned quarter: open cycles first, closed ones marked. */
export function CycleSelect({
  id,
  describedBy,
  invalid,
  cycles,
  value,
  onChange,
  autoFocus,
}: {
  id: string;
  describedBy: string | undefined;
  invalid: boolean;
  cycles: Array<{ id: string; label: string; isOpen: boolean }>;
  value: string;
  onChange: (id: string) => void;
  autoFocus?: boolean;
}) {
  const open = cycles.filter((c) => c.isOpen);
  const closed = cycles.filter((c) => !c.isOpen);
  return (
    <Select
      id={id}
      aria-describedby={describedBy}
      aria-invalid={invalid}
      aria-required
      autoFocus={autoFocus}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">Choose a quarter</option>
      {open.length > 0 && (
        <optgroup label="Open">
          {open.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </optgroup>
      )}
      {closed.length > 0 && (
        <optgroup label="Closed">
          {closed.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label} (closed)
            </option>
          ))}
        </optgroup>
      )}
    </Select>
  );
}
