// Whether a function's cost is linear in the size of its input, for the cost checks of the
// linear-text and trim-text self-tests.
//
// The same shape of input is timed at two sizes SIZE_STEP times apart. Linear cost then grows
// about 8 times and quadratic cost about 64 times; RATIO_BOUND sits near the geometric middle, so
// a verdict flips only when a measurement is off by almost three times. Small and large samples
// alternate, so a slow stretch of the machine lands on both, and the best of each over many rounds
// is kept: a call can run at one of two speeds about 2x apart (core type, clock), and even a full
// mismatch (16 for linear, 32 for quadratic) stays on the right side of the bound. A small sample
// repeats the call until it is long enough to time; a large one makes SIZE_STEP times fewer calls,
// so both take about as long when the cost is linear. Only the ratio decides: there is no time
// limit in either direction.

export const SIZE_STEP = 8;
export const RATIO_BOUND = 22;
const MIN_SAMPLE_MS = 5;
const BUDGET_MS = 2000; // Far more than a linear function needs: it only cuts a slow one short.

const msSince = (t0) => Number(process.hrtime.bigint() - t0) / 1e6;
function timeCalls(fn, input, calls) {
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < calls; i++) fn(input);
  return msSince(t0);
}

/** Time fn on make(smallSize) and make(smallSize * SIZE_STEP): { linear, ratio, text }. */
export function scaling(fn, make, smallSize, rounds = 15) {
  const small = make(smallSize);
  const large = make(smallSize * SIZE_STEP);
  const started = process.hrtime.bigint();
  let calls = 1;
  // The smaller of two timings: one stall while the count is being found must not leave it too low.
  const sample = () => timeCalls(fn, small, calls);
  while (calls < 1 << 24 && Math.min(sample(), sample()) < MIN_SAMPLE_MS) calls *= 2;
  const largeCalls = Math.ceil(calls / SIZE_STEP);
  let perSmall = Infinity;
  let perLarge = Infinity;
  for (let round = 0; round < rounds; round++) {
    perSmall = Math.min(perSmall, timeCalls(fn, small, calls) / calls);
    perLarge = Math.min(perLarge, timeCalls(fn, large, largeCalls) / largeCalls);
    if (msSince(started) > BUDGET_MS) break;
  }
  const ratio = perLarge / perSmall;
  return { linear: ratio < RATIO_BOUND, ratio, text: `ratio ${ratio.toFixed(1)}: ${perSmall.toPrecision(2)} ms, ${perLarge.toPrecision(2)} ms for ${SIZE_STEP} times the text` };
}
