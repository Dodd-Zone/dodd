import "server-only";

// Where a page's time goes. With DODD_PERF=1 every wrapped data source logs
// "[perf] <label> <ms>" when it settles; otherwise the wrapper costs nothing.
//   DODD_PERF=1 pnpm run dev    (or next start)

const ON = process.env.DODD_PERF === "1";

export function timed<T>(label: string, fn: () => T): T {
  if (!ON) return fn();
  const t0 = performance.now();
  const done = () => console.log(`[perf] ${label} ${Math.round(performance.now() - t0)}ms`);
  const out = fn();
  if (out instanceof Promise) {
    return out.finally(done) as T;
  }
  done();
  return out;
}
