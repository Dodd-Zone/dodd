import type { ReactElement } from 'react';
import { Icon } from '../icons/Icon.tsx';

export interface OwnerMarkProps {
  /** Who works on the task. */
  owner: 'me' | 'agent';
  /** Says in words that the owner cannot edit the task: "Agent: read-only". */
  readOnly?: boolean;
  className?: string;
}

/** Owner mark: whose task it is, me or an agent. Style it with `owner-mark.css`. */
export function OwnerMark({ owner, readOnly = false, className }: OwnerMarkProps): ReactElement {
  const agent = owner === 'agent';
  return (
    <span className={className ? `dodd-owner-mark ${className}` : 'dodd-owner-mark'} data-owner={owner}>
      <Icon name={agent ? 'robot-face' : 'user'} />
      <span data-part="label">{`${agent ? 'Agent' : 'Me'}${readOnly ? ': read-only' : ''}`}</span>
    </span>
  );
}
