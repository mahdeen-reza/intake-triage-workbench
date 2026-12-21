/**
 * Form building blocks for the submit flow. Native inputs only (keyboard and screen readers work by
 * default); every field has a visible label, optional hint, and an error linked with aria-describedby.
 */
import {
  forwardRef,
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { Check, Lock, LockOpen } from 'lucide-react';
import { cn } from '@/lib/utils';

export const inputClass =
  'min-h-11 w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted ' +
  'aria-[invalid=true]:border-gap';

type FieldProps = {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  optional?: boolean;
  /** Right side of the label row (e.g. the private toggle or a character counter). */
  aside?: ReactNode;
  children: (ids: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
  className?: string;
};

export function Field({ label, hint, error, optional, aside, children, className }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
          {optional && <span className="font-normal text-muted"> (optional)</span>}
        </label>
        {aside}
      </div>
      {hint && (
        <p id={hintId} className="-mt-0.5 text-xs text-muted">
          {hint}
        </p>
      )}
      {children({ id, describedBy, invalid: Boolean(error) })}
      {error && <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
}

export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} className="text-xs font-medium text-gap" role="alert">
      {children}
    </p>
  );
}

export const TextInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function TextInput({ className, ...props }, ref) {
    return <input ref={ref} className={cn(inputClass, className)} {...props} />;
  },
);

export const TextArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function TextArea({ className, ...props }, ref) {
    return (
      <textarea
        ref={ref}
        rows={4}
        className={cn(inputClass, 'resize-y leading-relaxed', className)}
        {...props}
      />
    );
  },
);

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, ...props },
  ref,
) {
  return <select ref={ref} className={cn(inputClass, 'pr-8', className)} {...props} />;
});

/** "123 / 2000", turning amber below the minimum once the person has started typing. */
export function Counter({
  value,
  min,
  max,
}: {
  value: string | null | undefined;
  min?: number;
  max: number;
}) {
  const length = value?.trim().length ?? 0;
  const short = min !== undefined && length > 0 && length < min;
  return (
    <span className={cn('text-xs tabular-nums text-muted', short && 'text-gap')} aria-live="polite">
      {min !== undefined && length < min ? `${length} / at least ${min}` : `${length} / ${max}`}
    </span>
  );
}

type Option = { id: string; label: string };

export const NO_LONGER_AVAILABLE = 'No longer available';

/**
 * Keeps a saved choice visible when IS has since retired it, so the person can see it and change it.
 * Renders nothing when the value is empty or still offered.
 */
export function StaleOption({ value, known }: { value: string | null | undefined; known: string[] }) {
  if (!value || known.includes(value)) return null;
  return <option value={value}>{NO_LONGER_AVAILABLE}</option>;
}

/** Multi-select as a group of checkboxes styled as chips. */
export function ChipGroup({
  legend,
  hint,
  options,
  value,
  onChange,
  error,
  optional,
  inputRef,
}: {
  legend: string;
  hint?: string;
  options: Option[];
  value: string[];
  onChange: (next: string[]) => void;
  error?: string;
  optional?: boolean;
  /** Focus target for form validation (the first chip). */
  inputRef?: Ref<HTMLInputElement>;
}) {
  const id = useId();
  // Saved choices IS has since retired stay visible (and can be unticked) instead of hiding in the value.
  const retired = value
    .filter((v) => !options.some((o) => o.id === v))
    .map((v) => ({ id: v, label: NO_LONGER_AVAILABLE }));
  return (
    <fieldset className="flex flex-col gap-1.5" aria-describedby={error ? `${id}-error` : undefined}>
      <legend className="text-sm font-medium">
        {legend}
        {optional && <span className="font-normal text-muted"> (optional)</span>}
      </legend>
      {hint && <p className="-mt-0.5 text-xs text-muted">{hint}</p>}
      <div className="flex flex-wrap gap-1.5">
        {[...options, ...retired].map((o, i) => {
          const checked = value.includes(o.id);
          return (
            <label
              key={o.id}
              className={cn(
                'cursor-pointer rounded-md border px-2.5 py-1 text-sm transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ink',
                checked ? 'border-ink bg-ink text-bg' : 'border-line bg-surface hover:border-ink/40',
              )}
            >
              <input
                ref={i === 0 ? inputRef : undefined}
                type="checkbox"
                className="sr-only"
                checked={checked}
                onChange={() => onChange(checked ? value.filter((v) => v !== o.id) : [...value, o.id])}
              />
              {o.label}
            </label>
          );
        })}
      </div>
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </fieldset>
  );
}

/** Single choice as large radio cards (type, timing). */
export function RadioCards<T extends string>({
  legend,
  name,
  options,
  value,
  onChange,
  error,
  columns = 'sm:grid-cols-3',
  inputRef,
}: {
  legend: string;
  name: string;
  options: Array<{ value: T; label: string; description?: string }>;
  value: T | null | undefined;
  onChange: (next: T) => void;
  error?: string;
  columns?: string;
  /** Focus target for form validation (the first card). */
  inputRef?: Ref<HTMLInputElement>;
}) {
  const id = useId();
  return (
    <fieldset className="flex flex-col gap-1.5" aria-describedby={error ? `${id}-error` : undefined}>
      <legend className="text-sm font-medium">{legend}</legend>
      <div className={cn('grid gap-2', columns)}>
        {options.map((o, i) => {
          const checked = value === o.value;
          return (
            <label
              key={o.value}
              className={cn(
                'relative flex cursor-pointer flex-col gap-0.5 rounded-lg border-2 px-3.5 py-2.5 text-sm transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--link-blue)]',
                checked ? 'border-accent bg-selected' : 'border-line bg-surface hover:border-line-strong',
              )}
            >
              <input
                ref={i === 0 ? inputRef : undefined}
                type="radio"
                name={name}
                value={o.value}
                className="sr-only"
                checked={checked}
                onChange={() => onChange(o.value)}
              />
              {checked && (
                <span
                  aria-hidden
                  className="absolute right-2 top-2 grid size-5 place-items-center rounded-full bg-accent text-white"
                >
                  <Check className="size-3" strokeWidth={3} />
                </span>
              )}
              <span className="pr-6 font-medium">{o.label}</span>
              {o.description && <span className="text-xs text-muted">{o.description}</span>}
            </label>
          );
        })}
      </div>
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </fieldset>
  );
}

/** The per-answer privacy lock (BUILD_SPEC: "Private: only you and IS PMs see this"). */
export function PrivateToggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs transition-colors',
        checked ? 'bg-ink text-bg' : 'text-muted hover:text-ink',
      )}
    >
      {checked ? <Lock className="size-3.5" aria-hidden /> : <LockOpen className="size-3.5" aria-hidden />}
      {checked ? 'Private: only you and IS PMs see this' : 'Make private'}
    </button>
  );
}
