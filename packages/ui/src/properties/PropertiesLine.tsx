import type { ReactElement, ReactNode } from 'react';

export interface PropertiesLineProps {
  /** Names the group for assistive technology: "Properties of ATLAS-142". */
  label?: string;
  /** Property chips, and other small controls such as a date picker. */
  children: ReactNode;
  className?: string;
}

/** Properties line: status, owner, priority, due and project of a record. A question or an error of one chip stands under all of them. Style it with `properties.css`. */
export function PropertiesLine({ label = 'Properties', children, className }: PropertiesLineProps): ReactElement {
  return <div role="group" aria-label={label} tabIndex={-1} className={className ? `dodd-properties dodd-focus ${className}` : 'dodd-properties dodd-focus'}>{children}</div>;
}
