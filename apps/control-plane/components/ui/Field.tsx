// Field (Carbon base component, frames 0019 and 0119): a label, the control,
// and an optional hint and error, wired together so a screen reader reads
// them with the control. The control is passed as a render function that
// receives the props to spread on it (id, aria-describedby, aria-invalid,
// aria-required), so any input, select or textarea works:
//
//   <Field label="Task title" hint="Shown on Today" error={err} required>
//     {(p) => <input {...p} value={title} onChange={...} />}
//   </Field>
//
// The error replaces nothing: the hint stays, the error is added after it and
// announced (role="alert" only while it is present).
// Styles: app/styles/components.css. Pinned by scripts/components.selftest.ts.

import { useId, type ReactNode } from "react";

export interface FieldControlProps {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
  "aria-required"?: true;
}

export function Field({
  label,
  hint,
  error,
  required,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  children: (props: FieldControlProps) => ReactNode;
  className?: string;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const hasError = error != null && error !== "" && error !== false;
  const describedBy = [hint ? hintId : "", hasError ? errorId : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className={["c-field", hasError ? "c-field--error" : "", className ?? ""].filter(Boolean).join(" ")}>
      <label className="c-field-label" htmlFor={id}>
        {label}
        {required ? <span className="c-field-req"> (required)</span> : null}
      </label>
      {children({
        id,
        "aria-describedby": describedBy,
        ...(hasError ? { "aria-invalid": true as const } : {}),
        ...(required ? { "aria-required": true as const } : {}),
      })}
      {hint ? (
        <p id={hintId} className="c-field-hint">
          {hint}
        </p>
      ) : null}
      {hasError ? (
        <p id={errorId} className="c-field-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
