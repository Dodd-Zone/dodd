// What the notice about a stopped content push says (Overview). ops/scripts/commit-content.mjs writes down why it stopped a push on
// purpose; this has a sentence for each reason. It never says what was found, only in which file. "Let Dodd push", not "push": a git push
// by hand sends what nobody scanned for keys. Only git push shows the words of a hook or the server, and by then all was scanned.

import { firstNames } from "@/lib/pages/words";

/** `more`: files that aren't named, because there are many or because the name itself isn't safe to show. */
export interface PushStop { why: string; files: string[]; more: number }

/** The files by name, or what stands for them. */
function filesOf({ files, more }: PushStop, none: string): string {
  if (!files.length) return more > 1 ? `${more} files` : none;
  const all = [...files, ...Array<string>(more).fill("")];
  return firstNames(all, Math.min(3, files.length));
}

const REASONS: Record<string, (stop: PushStop) => string> = {
  key: (s) => `there is what looks like a key in ${filesOf(s, "a file")}. Take it out, then let Dodd push again.`,
  "key-in-commit": (s) => `a commit that isn't pushed yet has what looks like a key in ${filesOf(s, "a file")}. To take it out of the file is not enough: ask an agent to take it out of the commit too, then let Dodd push again.`,
  commits: () => "there are commits that Dodd doesn't push by itself, and it hasn't checked them all for keys. Check them, then push them yourself with Git.",
  waiting: () => "other commits are waiting that it wasn't asked to push. Let Dodd push all of your content instead.",
  diverged: () => "the remote has changes that aren't here, and Dodd can't bring the two together by itself. Do that with a rebase in Git, then let Dodd push again.",
  staged: (s) => `${filesOf(s, "a file")} ${s.files.length + s.more > 1 ? "are" : "is"} staged in Git already. Commit or unstage that, then let Dodd push again.`,
  branch: () => "the workspace is on another branch than main. Switch to main, then let Dodd push again.",
  link: () => "there is a link to another place among the files, and Dodd doesn't follow it. Put the files themselves there or remove the link, then let Dodd push again.",
  "commit-hook": () => "one of your own Git hooks refused the commit. Commit in a terminal to see why, then let Dodd push again.",
  hook: () => "one of your own Git hooks refused it. Run git push in a terminal to see why.",
  server: () => "a rule of the Git server refused it. Run git push in a terminal to see why.",
};

/** What stopped the push and what to do. A reason that this version doesn't know has a sentence too. */
export const pushStopWords = (stop: PushStop): string =>
  `The last push of your content was stopped: ${(Object.hasOwn(REASONS, stop.why) ? REASONS[stop.why]! : () => "let Dodd push again in a terminal to see why.")(stop)}`;
