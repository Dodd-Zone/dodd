import type { ReactElement } from 'react';
import { Icon } from '../icons/Icon.tsx';

export interface OwnerMarkProps {
  /** Who works on the task, as its file says: `me`, or `ai` (also `agent`). Any other value is an unknown owner. */
  owner: 'me' | 'ai' | 'agent' | (string & {}) | null | undefined;
  /** Says in words that the owner cannot edit the task: "Agent: read-only". */
  readOnly?: boolean;
  className?: string;
}

/** Owner mark: whose task it is, me or an agent. Style it with `owner-mark.css`. */
export function OwnerMark({ owner, readOnly = false, className }: OwnerMarkProps): ReactElement {
  const who = owner === 'me' ? 'me' : owner === 'ai' || owner === 'agent' ? 'agent' : 'unknown';
  return (
    <span className={className ? `dodd-owner-mark ${className}` : 'dodd-owner-mark'} data-owner={who}>
      {who === 'unknown' ? null : <Icon name={who === 'me' ? 'user' : 'robot-face'} />}
      <span data-part="label">{`${{ me: 'Me', agent: 'Agent', unknown: 'Unknown owner' }[who]}${readOnly ? ': read-only' : ''}`}</span>
    </span>
  );
}
