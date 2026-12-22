'use client';
import { createContext, useContext, useId, type AriaAttributes, type ReactElement, type ReactNode } from 'react';
import { textOf } from '../text.ts';

interface FieldInfo {
  id: string;
  label: ReactNode;
  labelId: string;
  helpId?: string;
  errorId?: string;
  required: boolean;
  group: boolean;
}

const FieldContext = createContext<FieldInfo | null>(null);

export interface FieldProps {
  label: ReactNode;
  help?: ReactNode;
  /** What is wrong with the value. Announced once, when it appears or its words change. */
  error?: ReactNode;
  required?: boolean;
  /** The field holds a `RadioGroup`, `ChoiceChips` or `CheckboxGroup`: the label names the group, not one control. */
  group?: boolean;
  /** The id of the control inside; the label points to it. */
  controlId?: string;
  /** One control. It takes its id, name, help and error from here. */
  children: ReactNode;
  className?: string;
}

const isBlank = (node: ReactNode): boolean => node === undefined || node === null || typeof node === 'boolean' || (typeof node === 'string' && !node.trim());

/** Field: the label, help and error of one input. The help stays when there is an error. Style it with `field.css`. */
export function Field({ label, help, error, required = false, group = false, controlId, children, className }: FieldProps): ReactElement {
  const own = useId();
  const id = controlId ?? own;
  const info: FieldInfo = {
    id,
    label: isBlank(label) ? 'Unnamed field' : label,
    labelId: `${id}-label`,
    helpId: isBlank(help) ? undefined : `${id}-help`,
    errorId: isBlank(error) ? undefined : `${id}-error`,
    required,
    group,
  };
  const Label = group ? 'span' : 'label';
  return (
    <div className={className ? `dodd-field ${className}` : 'dodd-field'} data-group={group || undefined}>
      <Label id={info.labelId} htmlFor={group ? undefined : id} data-part="label" dir="auto">
        {info.label}
        {required ? <span data-part="required"> (required)</span> : null}
      </Label>
      <FieldContext value={info}>{children}</FieldContext>
      {info.helpId ? <span id={info.helpId} data-part="help" dir="auto">{help}</span> : null}
      {info.errorId ? <span id={info.errorId} data-part="error" role="alert" dir="auto">{error}</span> : null}
    </div>
  );
}

/** The names and states a control has of its own; a Field adds to them. */
export type ControlNames = { id?: string } & Pick<AriaAttributes, 'aria-label' | 'aria-labelledby' | 'aria-describedby' | 'aria-invalid' | 'aria-required'>;

/** Several ids for one attribute, or nothing. */
export const ids = (...all: (string | undefined | false)[]): string | undefined => all.filter(Boolean).join(' ') || undefined;

/**
 * The id, name, help and error of a control, from the Field around it and from its own props. Spread the result after
 * the other props. `kind` is `group` for a control made of several inputs. A control that nothing names is refused; a
 * name that is passed but blank, as data can be, is not.
 */
export function useField(component: string, own: ControlNames, kind: 'control' | 'group' = 'control'): ControlNames {
  const field = useContext(FieldContext);
  const label = textOf(own['aria-label']) || undefined;
  if (!field) {
    if (own['aria-label'] === undefined && own['aria-labelledby'] === undefined && own.id === undefined) throw new Error(`${component}: needs a Field around it, or an aria-label`);
    return { ...own, 'aria-label': label ?? (own['aria-labelledby'] || own.id ? undefined : 'Unnamed field') };
  }
  if (field.group !== (kind === 'group')) {
    throw new Error(kind === 'group' ? `${component}: the Field around it needs \`group\`` : `${component}: a Field with \`group\` is for a RadioGroup, ChoiceChips or CheckboxGroup`);
  }
  return {
    ...own,
    id: field.id,
    'aria-label': label,
    'aria-labelledby': own['aria-labelledby'] ?? (kind === 'group' && !label ? field.labelId : undefined),
    'aria-describedby': ids(own['aria-describedby'], field.helpId, field.errorId),
    'aria-invalid': own['aria-invalid'] ?? (field.errorId ? true : undefined),
    'aria-required': own['aria-required'] ?? (field.required || undefined),
  };
}

/** The label of the Field around a control, for the title of what it opens. */
export function useFieldLabel(): { label: ReactNode; id: string } | undefined {
  const field = useContext(FieldContext);
  return field ? { label: field.label, id: field.labelId } : undefined;
}

/** What a control opens has inputs of its own: the label, help and error of the Field around the control are not theirs. */
export const OutsideField = ({ children }: { children: ReactNode }): ReactElement => <FieldContext value={null}>{children}</FieldContext>;

/** The error of the group a single checkbox belongs to; the group itself cannot carry `aria-invalid`. */
export function useGroupError(): string | undefined {
  const field = useContext(FieldContext);
  if (field && !field.group) throw new Error('Checkbox: has its own label; for help or an error put it in a CheckboxGroup, in a Field with `group`');
  return field?.errorId;
}
