---
type: Changed
summary: "A council PASS computes the review tier from the base map and requires the evidence check on the exact head"
---

## What changed

`council-status.mjs` no longer takes the tier on trust. Before it posts a PASS it:

- computes the tier with `review-tier --pr`, using the installed code's classifier and the path map
  committed at the PR's **base** commit (read through the API; the head's map is never read), and puts it in the
  status description;
- refuses a `--tier` that is lighter than the computed tier;
- refuses unless `evidence check --pr <n>` passes on the exact head, and refuses an evidence pack whose tier is lighter
  than the computed tier;
- reads the PR's head and base again right before the post and refuses if either moved.

FIX and HOLD are unchanged. `review-tier --pr` itself now reads the base commit's map (`source.map` is `base`);
git mode is unchanged. `lib/council-pass.mjs` is a self-protected path.
