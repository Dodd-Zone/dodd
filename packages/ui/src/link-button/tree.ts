import { iconTree, type IconName } from '../icons/svg.ts';
import { el, toHtml, type El } from '../markup.ts';
import { isSafeHref } from '../text-link/tree.ts';

/** `Button`'s variants without `destructive`: a link destroys nothing. */
export const LINK_BUTTON_VARIANTS = ['primary', 'secondary', 'quiet'] as const;
export type LinkButtonVariant = (typeof LINK_BUTTON_VARIANTS)[number];

export interface LinkButtonOptions {
  /** The address, built by the host. */
  href: string;
  /** The words. A blank one gives way to the address, so a link always has a name. */
  label: string;
  variant?: LinkButtonVariant;
  /** `control` is 32px, and 44px on a phone; `phone` is 44px everywhere. */
  size?: 'control' | 'phone';
  icon?: IconName;
  /** Opens in a new tab, and says so. */
  external?: boolean;
  /** A longer name, such as "Open the roadmap of Atlas" on "Open". It must contain the label. */
  name?: string | null;
  className?: string;
}

const plain = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** A link with the look of `Button` (button.css). An unsafe address leaves an `<a>` without `href` that looks disabled. */
export function linkButtonTree({ href, label, variant = 'secondary', size = 'control', icon, external = false, name, className }: LinkButtonOptions): El {
  if (!LINK_BUTTON_VARIANTS.includes(variant)) throw new Error(`LinkButton: unknown variant ${String(variant)}`);
  const labelled = Boolean(label?.trim());
  // Someone who speaks the words on the link must reach it, so a longer name has to hold them.
  if (labelled && typeof name === 'string' && !plain(name).includes(plain(label))) {
    throw new Error(`LinkButton: the name "${name}" must contain the label`);
  }
  const safe = isSafeHref(href);
  const text = [label, href].find((t) => t?.trim()) ?? 'No address';
  const newTab = external && safe;
  const longName = labelled ? name ?? undefined : undefined; // without a label the address is what is shown, so it is the name
  const spoken = !safe ? undefined : newTab ? `${longName ?? text}, opens in a new tab` : longName;
  return el('span', [['class', className ? `dodd-button ${className}` : 'dodd-button'], ['data-variant', variant], ['data-size', size], ['data-content', 'text'], ['data-state', safe ? 'idle' : 'disabled']], [
    el(
      'a',
      [
        ['class', 'dodd-focus'],
        ['data-part', 'control'],
        ...(safe ? ([['href', href]] as const) : []),
        ...(newTab ? ([['target', '_blank'], ['rel', 'noopener noreferrer']] as const) : []),
        ...(spoken ? ([['aria-label', spoken]] as const) : []),
      ],
      [
        el('span', [['data-part', 'content']], [
          ...(icon ? [iconTree(icon)] : []),
          el('span', [['data-part', 'label']], text),
          ...(newTab ? [iconTree('external-link')] : []),
        ]),
      ],
    ),
  ]);
}

/** The link as plain HTML for the View Kit; pair it with button.css. */
export function linkButtonHtml(options: LinkButtonOptions): string {
  return toHtml(linkButtonTree(options));
}
