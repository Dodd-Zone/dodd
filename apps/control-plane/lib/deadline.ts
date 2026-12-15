// Bound a promise: reject when it has not settled within `ms`. Pure and free of "server-only", so a selftest
// can run it. The work itself is not cancelled (a hung provider keeps its own timers); only the wait ends.

export function withDeadline<T>(label: string, work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} did not respond within ${ms}ms`)), ms);
    work.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}
