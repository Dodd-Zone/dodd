import { useSyncExternalStore } from 'react';

/** `auto`: a column beside the list from 1241px, a sheet over the page from 761px, a part of the page below that. */
export const PANEL_FORMS = ['auto', 'panel', 'sheet', 'page'] as const;
export type PanelForm = (typeof PANEL_FORMS)[number];

/** The widths of side-panel.css, in the same words. */
const PHONE = '(max-width: 760px)';
const SHEET = '(max-width: 1240px)';

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const media = matchMedia(query);
      media.addEventListener('change', changed);
      return () => media.removeEventListener('change', changed);
    },
    () => matchMedia(query).matches,
    () => false,
  );
}

/** How a Side panel stands in this window: for a host that hides its list, or draws Back, while a record is open on a phone. */
export function usePanelForm(form: PanelForm = 'auto'): Exclude<PanelForm, 'auto'> {
  if (!PANEL_FORMS.includes(form)) throw new Error(`unknown panel form: ${String(form)}`);
  const [phone, narrow] = [useMedia(PHONE), useMedia(SHEET)];
  if (form === 'panel' || form === 'page') return form;
  return phone ? 'page' : form === 'sheet' || narrow ? 'sheet' : 'panel';
}
