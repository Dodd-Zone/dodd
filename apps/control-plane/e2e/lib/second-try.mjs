/** More failed files than this are no chance: then nothing runs twice. */
export const MOST = 3;

/**
 * The failed spec files that run once more, alone, when all others are done: only in the merge queue. The pull request's own run was green
 * with the same change, and one test that fails by chance there would put it out of the queue and start the runs of all others behind it
 * again. Everywhere else a red file stays red, so a test that fails by chance is still seen where it holds up one change only.
 */
export const secondTry = (failed, event = process.env.GITHUB_EVENT_NAME) => (event === "merge_group" && failed.length <= MOST ? failed : []);

/** Runs them once more, one after the other. The exit code of the whole run: 0 when each one passed now. */
export async function tryAgain(failed, run, name, log = console.log) {
  let status = 0;
  for (const f of failed) {
    log(`e2e: ${name(f)} failed, one more try, alone`);
    const { code } = await run(f);
    if (code !== 0) status = code;
    else log(`::warning title=Passed at its second try::${name(f)} failed once in the merge queue and then passed. It fails by chance: repair the test or the page.`);
  }
  return status;
}
