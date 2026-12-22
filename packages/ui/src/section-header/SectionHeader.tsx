import type { ElementType, ReactElement, ReactNode } from 'react';
import { hold, toReact } from '../react.ts';
import { sectionHeaderTree, type SectionHeaderOptions } from './tree.ts';

export interface SectionHeaderProps extends SectionHeaderOptions<ReactNode> {
  /** The host's router link, for the title. */
  as?: ElementType;
}

/** The header with an id on its title, for the section it names. */
export function sectionHeader({ as, action, ...options }: SectionHeaderProps, titleId?: string): ReactElement {
  return toReact(sectionHeaderTree({ ...options, action: hold('action', action) }, titleId), { link: as, slots: { action } });
}

/** Section header: the title of a section, how many it has, and one way on. Style it with `section-header.css`, `focus.css` and the CSS of its action. */
export const SectionHeader = (props: SectionHeaderProps): ReactElement => sectionHeader(props);
