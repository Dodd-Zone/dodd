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

const inWindow = (form: PanelForm, phone: boolean, narrow: boolean): Exclude<PanelForm, 'auto'> =>
  form === 'panel' || form === 'page' ? form : phone ? 'page' : form === 'sheet' || narrow ? 'sheet' : 'panel';

/** The same at this moment, also before React has heard that the window changed. */
export const formNow = (form: PanelForm) => inWindow(form, matchMedia(PHONE).matches, matchMedia(SHEET).matches);

/** Whether the window is that of a phone at this moment. */
export const phoneNow = () => matchMedia(PHONE).matches;

/** How a Side panel stands in this window: for a host that hides its list, or draws Back, while a record is open on a phone. */
export function usePanelForm(form: PanelForm = 'auto'): Exclude<PanelForm, 'auto'> {
  if (!PANEL_FORMS.includes(form)) throw new Error(`unknown panel form: ${String(form)}`);
  return inWindow(form, useMedia(PHONE), useMedia(SHEET));
}
