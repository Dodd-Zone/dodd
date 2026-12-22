// Self-test help for dates: the two moments at which the local day and the UTC day
// differ, each with its own time zone, so a test never depends on the PC's zone.
// Not used by the product.

/** 00:30 east of UTC and 23:30 west of UTC; `day` is the local day of `at`. */
export const NIGHTS = [
  { zone: "Asia/Yerevan", at: "2026-06-10T20:30:00.000Z", day: "2026-06-11", hour: 0 },
  { zone: "America/New_York", at: "2026-06-11T03:30:00.000Z", day: "2026-06-10", hour: 23 },
];

/** Run `fn` (synchronous) with the process in `zone`. */
export function inZone(zone, fn) {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try {
    return fn();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}

/** Run `fn` (synchronous) with `new Date()` and `Date.now()` fixed at `iso`. */
export function atMoment(iso, fn) {
  const Real = globalThis.Date;
  const at = Real.parse(iso);
  globalThis.Date = class extends Real {
    constructor(...args) {
      if (args.length) super(...args);
      else super(at);
    }
    static now() {
      return at;
    }
  };
  try {
    return fn();
  } finally {
    globalThis.Date = Real;
  }
}

/** A `--import` value that fixes the clock of a child process at `iso`. */
export function clockImport(iso) {
  const code = `const R=Date,at=R.parse(${JSON.stringify(iso)});globalThis.Date=class extends R{constructor(...a){if(a.length)super(...a);else super(at)}static now(){return at}};`;
  return `data:text/javascript,${encodeURIComponent(code)}`;
}
