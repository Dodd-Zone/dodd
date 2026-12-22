import { useId, type ReactElement, type ReactNode } from 'react';
import { textOf } from '../text.ts';

export interface FormSectionProps {
  /** Names the group: "Identity". Leave it out where the form is one group with a title of its own. */
  title?: string | null;
  /** The level of the title as a heading. */
  level?: 2 | 3 | 4;
  /** One line about the whole group: "Each change is saved at once." */
  note?: string | null;
  /** Fields, and `FormRow`s of fields. */
  children: ReactNode;
  className?: string;
}

/** Form section: fields that belong together, each with its label above. Style it with `form-section.css` and `field.css`. */
export function FormSection({ title, level = 2, note, children, className }: FormSectionProps): ReactElement {
  if (![2, 3, 4].includes(level)) throw new Error(`FormSection: unknown heading level ${String(level)}`);
  const id = useId();
  const Title = `h${level}` as const;
  const [name, about] = [textOf(title), textOf(note)];
  return (
    <div
      className={className ? `dodd-form-section ${className}` : 'dodd-form-section'}
      {...(name ? { role: 'group', 'aria-labelledby': `${id}-title`, 'aria-describedby': about ? `${id}-note` : undefined } : {})}
    >
      {name || about ? (
        <div data-part="head">
          {name ? <Title id={`${id}-title`} data-part="title" dir="auto">{name}</Title> : null}
          {about ? <p id={`${id}-note`} data-part="note" dir="auto">{about}</p> : null}
        </div>
      ) : null}
      {children}
    </div>
  );
}

/** Form row: short fields side by side, one under the other where there is no room. */
export function FormRow({ children, className }: Pick<FormSectionProps, 'children' | 'className'>): ReactElement {
  return <div className={className ? `dodd-form-row ${className}` : 'dodd-form-row'}>{children}</div>;
}
