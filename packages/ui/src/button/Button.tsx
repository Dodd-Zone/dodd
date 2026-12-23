'use client';
import { Children, isValidElement, useId, type ComponentPropsWithRef, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { Icon } from '../icons/Icon.tsx';
import type { IconName } from '../icons/svg.ts';
import { toReact } from '../react.ts';
import { glyphTree } from '../status/glyphs.ts';
import { tipTree } from '../tooltip/tip.ts';
import { useTooltip } from '../tooltip/Tooltip.tsx';
import { spinnerTree } from './spinner.ts';

export const BUTTON_VARIANTS = ['primary', 'secondary', 'quiet', 'destructive'] as const;
export type ButtonVariant = (typeof BUTTON_VARIANTS)[number];

/** Text, icon and text, or an icon alone, which needs a name. */
type ButtonContent =
  | {
      children: Exclude<ReactNode, null | undefined | boolean>;
      icon?: IconName;
      label?: never;
      /** A longer name for a button repeated in rows: "Run now, night-reconcile". It must contain the visible text. While `busyLabel` shows, that is the name. */
      'aria-label'?: string;
    }
  | { icon: IconName; label: string; children?: never; 'aria-label'?: never };

type NativeProps = Omit<ComponentPropsWithRef<'button'>, 'children' | 'disabled' | 'title' | 'aria-label' | 'aria-disabled' | 'aria-busy'>;

export type ButtonProps = NativeProps & ButtonContent & {
  /** `primary` is the one committing action on a screen. */
  variant?: ButtonVariant;
  /** `control` is 32px, and 44px on a phone; `phone` is 44px everywhere. */
  size?: 'control' | 'phone';
  /** The action is running: the width stays and presses are refused. */
  busy?: boolean;
  /** The words shown while busy, such as "Saving…". The button is always as wide as the wider of its two labels. */
  busyLabel?: string;
  /** Disables the button and says why, in text under it. There is no way to disable a button without a reason. */
  disabledReason?: string;
  /** The reason is nothing that can be done here, such as a missing version: it stands in amber, with the sign of what is blocked. */
  blocked?: boolean;
};

const plain = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();
/** The pieces of visible text in a node, as far as they are written there. */
const textsIn = (node: ReactNode): string[] =>
  Children.toArray(node).flatMap((c) => (isValidElement<{ children?: ReactNode }>(c) ? textsIn(c.props.children) : [plain(String(c))]));

const hasText = (node: ReactNode): boolean => Children.toArray(node).some((c) => typeof c !== 'string' || c.trim() !== '');

/**
 * The only button. `className` lands on the wrapper, every other prop on the `<button>`. Busy and disabled buttons
 * keep keyboard focus (aria-disabled, not the disabled attribute), so the reason can be reached and focus is not lost.
 */
export function Button(props: ButtonProps): ReactElement {
  const { variant = 'secondary', size = 'control', icon, label, children, busy = false, busyLabel, disabledReason, blocked = false, className, onClick, type = 'button', 'aria-label': longName, ...rest } = props;
  const iconOnly = !hasText(children);
  const name = label?.trim();
  if (iconOnly && !(icon && name)) throw new Error('Button: an icon-only button needs an icon and a label (its accessible name)');
  if (disabledReason !== undefined && !disabledReason.trim()) throw new Error('Button: a disabled button needs a reason');
  if (!BUTTON_VARIANTS.includes(variant)) throw new Error(`Button: unknown variant ${String(variant)}`);

  const reasonId = useId();
  const { root, tip } = useTooltip({ side: disabledReason ? 'top' : 'bottom' });
  const refused = busy || disabledReason !== undefined;
  const press = (e: MouseEvent<HTMLButtonElement>) => {
    if (!refused) return onClick?.(e);
    e.preventDefault(); // a refused submit button must not send its form
    e.stopPropagation();
  };
  const showsBusyLabel = busy && Boolean(busyLabel);
  // Someone who speaks the words on the button must reach it, so a longer name has to hold them.
  if (!iconOnly && longName !== undefined && !textsIn(children).every((text) => plain(longName).includes(text))) {
    throw new Error(`Button: the aria-label "${longName}" must contain the visible text of the button`);
  }
  return (
    <span
      className={className ? `dodd-button ${className}` : 'dodd-button'}
      data-variant={variant}
      data-size={size}
      data-content={iconOnly ? 'icon' : 'text'}
      data-state={busy ? 'busy' : refused ? 'disabled' : 'idle'}
      {...(iconOnly ? root : {})}
    >
      <button
        {...rest}
        type={type}
        className="dodd-focus"
        data-part="control"
        aria-label={iconOnly ? name : showsBusyLabel ? undefined : longName}
        aria-busy={busy || undefined}
        aria-disabled={refused || undefined}
        aria-describedby={[rest['aria-describedby'], disabledReason && reasonId].filter(Boolean).join(' ') || undefined}
        onClick={press}
      >
        <span data-part="content" aria-hidden={showsBusyLabel || undefined}>
          {icon ? <Icon name={icon} /> : null}
          {iconOnly ? null : <span data-part="label">{children}</span>}
        </span>
        {busy || busyLabel ? (
          <span data-part="busy" aria-hidden={!showsBusyLabel || undefined}>
            {toReact(spinnerTree)}
            {busyLabel ? <span>{busyLabel}</span> : null}
          </span>
        ) : null}
      </button>
      {iconOnly ? toReact(tipTree(name!), { parts: { root: { ref: tip } } }) : null}
      {disabledReason ? <span id={reasonId} data-part="reason" data-blocked={blocked || undefined}>{blocked ? toReact(glyphTree('blocked')) : null}{disabledReason}</span> : null}
    </span>
  );
}
