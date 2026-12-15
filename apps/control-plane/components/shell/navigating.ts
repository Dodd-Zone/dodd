// The shell shows a navigation the moment it starts (the nav pill moves, a bar
// runs at the top). It sees clicked links itself; code that navigates with
// router.push calls navigating(href) first so the move shows the same way.

export const NAVIGATING_EVENT = "dodd:navigating";

export function navigating(href: string): void {
  window.dispatchEvent(new CustomEvent(NAVIGATING_EVENT, { detail: href }));
}
