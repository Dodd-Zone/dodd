---
type: Fixed
summary: "A protected path written in another case or with a dot segment is T1, and the workflow lint refuses more ways around the group gates"
---

## What changed

- **Case and dot segments.** `review-tier` drops `.` segments from a path (`ops/scripts/./review-tier.mjs`) and matches the
  `SELF_PROTECTED` list and the T1 place rules case-folded and Windows-tolerant (lower case, no stream suffix, no trailing dots or
  spaces): `OPS/scripts/release.mjs` and `.GitHub/workflows/ci.yml` were T2 and are T1. The CI group selector protects the same spellings.
  T3 places stay case-sensitive, so their case variants are T2.
- A `--cwd` that is a sibling checkout of core is refused with a message that says what to run, instead of "another repository".
- **Workflow lint.** A step `if:` that names the groups must be exactly `contains(env.CI_GROUPS, '<group>')`; a step that writes `CI_GROUPS`
  to `$GITHUB_ENV`, and `continue-on-error` on a job or step (unless false), are refused.
- `--base origin/<x>` and `refs/remotes/origin/<x>` resolve through `git show-ref --verify`, so a tag or branch literally named like the ref
  cannot stand in for a missing remote-tracking ref.
