import { isKeyPress } from './is-key-press.ts';

/** Longer than the second press of a double click or double tap takes. */
const SETTLE_MS = 500;
/** As far as a finger lands from its first tap. */
const NEAR_PX = 24;

/**
 * For a press that can take its own button away: refuses the next press at the same place, which is the second one of a double click
 * and would hit whatever stands there now, also outside the component. A press anywhere else and a later one always count.
 * A key that is held down goes on pressing whatever has focus by then: it counts again once it was let go.
 * The `detail` of a click does not tell: a phone may count every tap as a first one.
 */
export function refuseSecondPress(press: MouseEvent): void {
  if (isKeyPress(press)) return refuseHeldKey();
  const at = press.timeStamp;
  const refuse = (next: MouseEvent) => {
    // The time of the press itself, not of its handling, so a slow page can't let it through.
    if (next.timeStamp - at >= SETTLE_MS) {
      removeEventListener('mousedown', refuse, true);
      removeEventListener('click', refuse, true);
      return;
    }
    if (isKeyPress(next) || Math.hypot(next.clientX - press.clientX, next.clientY - press.clientY) > NEAR_PX) return;
    next.preventDefault();
    if (next.type === 'click') next.stopImmediatePropagation();
  };
  // Focus moves when the button goes down, before the click: what the first press gave focus to keeps it.
  addEventListener('mousedown', refuse, true);
  addEventListener('click', refuse, true);
}

function refuseHeldKey(): void {
  const stop = () => {
    removeEventListener('keydown', refuse, true);
    removeEventListener('keyup', stop, true);
  };
  const refuse = (e: KeyboardEvent) => {
    if (!e.repeat) return stop();
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  addEventListener('keydown', refuse, true);
  addEventListener('keyup', stop, true);
}
