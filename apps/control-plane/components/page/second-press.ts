/** As in packages/ui/src/second-press.ts, which the package does not export: when it does, this copy goes. This one also keeps the focus. */
const SETTLE_MS = 500;
const NEAR_PX = 24;
/** A press moves the focus when it starts and counts when it ends. */
const PRESSES = ["mousedown", "click"] as const;

/** For a press that takes its own button away: refuses the second press of a double click, which would hit what stands there now. */
export function refuseSecondPress(press: MouseEvent): void {
  if (press.detail === 0) return; // a key
  const refuse = (next: MouseEvent) => {
    if (next.timeStamp - press.timeStamp >= SETTLE_MS) return PRESSES.forEach((type) => removeEventListener(type, refuse, true));
    if (next.detail === 0 || Math.hypot(next.clientX - press.clientX, next.clientY - press.clientY) > NEAR_PX) return;
    next.preventDefault();
    next.stopImmediatePropagation();
  };
  PRESSES.forEach((type) => addEventListener(type, refuse, true));
}
