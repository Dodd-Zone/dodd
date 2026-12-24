// Several requests that want the same costly read at once: the ones that ask while one is on its way share the next. So there is never more
// than one at work and one that waits, and nobody gets an answer that began before they asked: it could be from before a change.
// Pinned by scripts/versions.selftest.ts.

export function readTogether<T>(read: () => Promise<T>): () => Promise<T> {
  let atWork: Promise<unknown> | null = null;
  let next: Promise<T> | null = null;
  const start = (): Promise<T> => {
    const mine = read();
    const done = mine.catch(() => {}).then(() => { if (atWork === done) atWork = null; });
    atWork = done;
    return mine;
  };
  return () => {
    if (!atWork) return start();
    next ??= atWork.then(() => {
      next = null;
      return start();
    });
    return next;
  };
}
