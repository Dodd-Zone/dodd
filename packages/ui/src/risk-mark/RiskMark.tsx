import type { ReactElement } from 'react';
import { Icon } from '../icons/Icon.tsx';

const RISKS = {
  public: { icon: 'world', label: 'Posts publicly' },
  posted: { icon: 'world', label: 'Posted publicly' },
  outside: { icon: 'file-export', label: 'Writes outside the workspace' },
} as const;

export interface RiskMarkProps {
  /** `public`: other people will see it. `posted`: they can already. `outside`: it changes files outside the workspace. */
  risk: keyof typeof RISKS;
  className?: string;
}

/** Risk mark: what a decision does beyond the workspace. Style it with `risk-mark.css`. */
export function RiskMark({ risk, className }: RiskMarkProps): ReactElement {
  if (!Object.hasOwn(RISKS, risk)) throw new Error(`unknown risk: ${String(risk)}`);
  const { icon, label } = RISKS[risk];
  return (
    <span className={className ? `dodd-risk-mark ${className}` : 'dodd-risk-mark'} data-risk={risk}>
      <Icon name={icon} />
      <span data-part="label">{label}</span>
    </span>
  );
}
