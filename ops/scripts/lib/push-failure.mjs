// Why a git fetch or push failed, as one word (commit-content.mjs). It looks only for words that Git, curl and ssh write the same way
// everywhere (start Git with LC_ALL=C) and hands on nothing of what they said: an address in it can hold a login.

/** These can pass by themselves, so one of them alone is no alarm. The others stay until somebody does something. */
export const PASSING = ['network', 'other'];
export const FAILURES = ['sign-in', 'rights', ...PASSING];

/** `step`: 'fetch' or 'push'. `r`: what spawnSync gave back. 'newer': the remote has something that the fetch
 *  just before didn't bring. The next push handles that, unless it goes to another address than the fetch. */
export function whyFailed(step, r) {
  const said = String(r.stderr ?? ''), refs = String(r.stdout ?? '');
  // The fetch just before a push had an answer, so a push that takes too long says nothing about the network.
  if (r.error) return r.error.code === 'ETIMEDOUT' && step === 'fetch' ? 'network' : 'other';
  if (/^!.*\[rejected\]/m.test(refs)) return 'newer';
  if (/^(?:remote|ERROR): (?:Permission to \S+ denied to |Write access to repository not granted|The key you are authenticating with has been marked as read only)/m.test(said)) return 'rights';
  // GitLab also answers 403 while it, or one repository, takes no pushes for a time.
  if (step === 'push' && httpCode(said) === '403') return /^remote: .*(?:try again later|read-only GitLab instance|maintenance)/im.test(said) ? 'other' : 'rights';
  if (/^!.*\[remote rejected\]/m.test(refs) && /^remote: (?:error|fatal): .*(?:: Permission denied\s*$|insufficient permission for adding an object)/m.test(said)) return 'rights';
  if (/^fatal: (?:Authentication failed for |could not read (?:Username|Password) for )/m.test(said) || /^\S+: Permission denied \([a-z,-]+\)\.?\s*$/m.test(said)) return 'sign-in';
  if (/^fatal: unable to access '.*': (?:(?:Could not|Couldn't) resolve |Failed to connect to |(?:Connection|Operation|Resolving) timed out|(?:Recv|Send) failure: )/m.test(said)
    || /^fatal: unable to (?:connect to|look up) /m.test(said) || /^ssh: (?:Could not resolve hostname|connect to host) /m.test(said)) return 'network';
  return 'other';
}
const httpCode = (said) => /^fatal: unable to access '.*': The requested URL returned error: (\d{3})\b/m.exec(said)?.[1];

/** The same for the log: fixed words, and of another reason the numbers. */
export function failureNote(step, r, why = whyFailed(step, r)) {
  const http = httpCode(String(r.stderr ?? ''));
  return {
    network: 'no connection to the remote',
    'sign-in': 'the sign-in is missing or was refused',
    rights: 'no right to write to the remote',
    newer: 'the remote has something newer; the next push tries to take it in',
  }[why] ?? `another reason: git ${step} ${r.error ? (r.error.code === 'ETIMEDOUT' ? 'took too long' : 'did not run') : `ended with code ${Number(r.status)}`}${http ? `, HTTP ${http}` : ''}`;
}
