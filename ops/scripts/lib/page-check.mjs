// Whether a started dashboard shows its pages. A port that listens and /api/health both answer while every page fails (the layout
// throws, say), so an update (update.mjs) and a recovery (upgrade.mjs --recover) ask for one real page: app/update-check, which
// needs the layout and reads nothing itself. What only fails in a browser is not seen here.
import http from 'node:http';

export const CHECK_PATH = '/update-check';
/** As React writes it into the page. The data that goes with the page holds the same words in another form, so it does not count. */
export const CHECK_MARK = 'data-update-check="ok"';
/** Wrong answers in a row, a second apart, before the pages count as not shown: a sound dashboard may answer with errors right after its start. */
const WRONG = 10;
/** Refused connections in a row before the server counts as gone. The supervisor starts a crashed one again by itself, which takes a slow PC up to half a minute. */
const REFUSED = 90;
/** One request waits this long at most. A page that is still being built answers the next one sooner. */
const REQUEST_MS = 60_000;

/** One request: { shown }, { status } for any other answer, or { silent } for none, with `refused` when nothing listens. It ends as soon as the mark is read, or `stop()` is true. */
function ask(port, timeoutMs, stop) {
  return new Promise((resolve) => {
    let done = false;
    const end = (result) => { if (!done) { done = true; clearTimeout(timer); clearInterval(watch); req.destroy(); resolve(result); } };
    const req = http.get({ host: '127.0.0.1', port, path: CHECK_PATH, agent: false, headers: { host: `127.0.0.1:${port}`, accept: 'text/html' } }, (res) => {
      if (res.statusCode !== 200) return end({ status: res.statusCode });
      let tail = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        tail += chunk;
        if (tail.includes(CHECK_MARK)) end({ shown: true });
        else tail = tail.slice(-CHECK_MARK.length);
      });
      res.once('end', () => end({ status: 200 }));
      res.once('error', () => end({ silent: true }));
    });
    const timer = setTimeout(() => end({ silent: true }), timeoutMs);
    const watch = setInterval(() => { if (stop()) end({ silent: true }); }, 200);
    req.on('error', (e) => end({ silent: true, refused: e.code === 'ECONNREFUSED' }));
  });
}

/**
 * { ok: true }, or { ok: false, why } after `timeoutMs` at the latest. A server that doesn't answer is waited for until
 * then: the first page of a slow PC takes long. `stop()` true ends the wait, as a failure.
 */
export async function pagesShown(port, { timeoutMs, pauseMs = 1000, stop = () => false }) {
  const deadline = Date.now() + timeoutMs;
  let wrong = 0;
  let refused = 0;
  let last = null;
  while (!stop()) {
    const found = await ask(port, Math.max(1, Math.min(REQUEST_MS, deadline - Date.now())), stop);
    if (found.shown) return { ok: true };
    wrong = found.silent ? 0 : wrong + 1;
    if (!found.silent) last = found.status === 200 ? 'the page came without its content' : `the page answered with error ${found.status}`;
    if (wrong >= WRONG) return { ok: false, why: last };
    refused = found.refused ? refused + 1 : 0;
    if (refused >= REFUSED) return { ok: false, why: 'it ended: nothing answers on its port any more' };
    if (Date.now() + pauseMs >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
  return { ok: false, why: last ?? `no page came within ${Math.round(timeoutMs / 1000)} seconds` };
}
