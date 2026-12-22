# Patches of installed packages

pnpm applies these on every install (`pnpm.patchedDependencies` in `package.json`). Each one names an exact
version: after an upgrade of that package the install stops until the patch is made again or removed.

## next@15.5.31

React's own fix [facebook/react#36134](https://github.com/facebook/react/pull/36134), one line in
`pingSuspendedRoot`, for the React that Next 15.5 brings with it. Without it a page can keep its old content
after a refresh whose answer did arrive. Next 16.5.3 already has it. When Next is upgraded, take the patch out
if `node --import tsx scripts/page-answer.selftest.ts` (in `apps/control-plane`) passes without it.
`scripts/page-answer-build.selftest.mjs` checks that the fix is in the built dashboard: it goes out together with the
patch, and after an upgrade its patterns may need the new version's text.

If a security update of Next 15 comes before the move to Next 16, whoever makes that update makes this patch again in
the same pull request: `pnpm patch next@<new version>`, the same change in the three files the old patch names,
`pnpm patch-commit <folder>`, then rename the file as here (the leak scan takes an `@` in the name for an email address),
remove the old one, and run the test above. It takes a few minutes.
