// Release mechanism A: an annotated tag v<version> on the release PR's merge commit, and no GitHub
// Release. A Release would also fire the pack's release-event workflow. Everything that publishes lives
// in publishTag(), so a later move to GitHub Releases is a change to that one function.
import { requireThat } from './pack-bump.mjs';
import { oid } from './pack-github.mjs';

// The tag as it is stored: the commit it peels to, whether it is annotated, and its message.
export async function tagInfo(api, tag) {
  let obj = (await api('git/ref/tags/' + tag))?.object;
  if (!obj) return null;
  const annotated = obj.type === 'tag';
  let message = null;
  for (let i = 0; i < 3 && obj?.type === 'tag'; i++) {
    const object = await api('git/tags/' + oid(obj.sha));
    message ??= object?.message;
    obj = object?.object;
  }
  requireThat(obj?.type === 'commit', 'invalid tag ' + tag);
  return { commit: oid(obj.sha), annotated, message };
}

// Idempotent: a rerun, or a concurrent run that lost the race, accepts only the tag this call would
// have made. An existing tag on another commit, a lightweight tag or foreign text is refused, never moved.
export async function publishTag(api, { tag, commit, message }) {
  oid(commit);
  if (!await tagInfo(api, tag)) {
    const object = await api('git/tags', 'POST', { tag, message, object: commit, type: 'commit' });
    try {
      await api('git/refs', 'POST', { ref: 'refs/tags/' + tag, sha: oid(object.sha) });
    } catch (error) {
      if (!await tagInfo(api, tag)) throw error;
    }
  }
  const found = await tagInfo(api, tag);
  requireThat(found, `tag ${tag} disappeared after it was created`);
  requireThat(found.annotated && found.commit === commit && found.message?.trimEnd() === message.trimEnd(),
    `tag ${tag} exists on another commit, is not annotated or has other text`);
}
