// The GitHub release page of a core release, built from its CHANGELOG section.
// docs/shipping.md, "Release notes", has the format and the changelog convention.
//
// The CHANGELOG keeps the full text; the release page is a short summary:
//   <summary line>
//   ### Highlights      (only when the section has a "Highlights:" block)
//   ### Changes         (Added / Changed / Fixed, one line per entry, with its PR)
//   ### Upgrade notes   ("None." when the section has none)
//   ### Pull requests   (#NN · #NN · #NN (release))
//   **Full changelog:** vPREV...vTHIS · **Install:** ...
//
// A section entry is a top-level "- " bullet. Its group comes, in this order, from
// a tag "- **Added:**" / "**Changed:**" / "**Fixed:**", a plain prefix "Added:",
// "Fix:" and the like, the "### Features" / "### Fixes" heading above it, else
// Changed. The page shows its short title (the text before " — " after the tag,
// or a bold lead "**Title.**"), else its first sentence, trimmed.
// The pack's ops/release.mjs carries a copy of this file: keep the two in step
// (it now also imports changelog-fragments.mjs, so a pack copy needs that file too).
import { FRAGMENT_DIR, fragmentBullet, isFragmentPath, parseFragment } from './changelog-fragments.mjs';
import { compareVersions, parseVersion, unreleasedAdded, upgradeNotes } from './changelog.mjs';

export const GROUPS = ['Added', 'Changed', 'Fixed'];
const TAG_WORDS = { add: 'Added', added: 'Added', new: 'Added', change: 'Changed', changed: 'Changed', fix: 'Fixed', fixed: 'Fixed',
  // Fragment types the page has no group for: Security reads as a fix, Removed as a change.
  security: 'Fixed', removed: 'Changed' };
const HEADING_GROUPS = [
  [/^(added|new|features?|new features?)$/i, 'Added'],
  [/^(changed|changes|improvements?)$/i, 'Changed'],
  [/^(fixed|fix|fixes|bug ?fixes)$/i, 'Fixed'],
];
const MAX_LINE = 180;
const ABBREV = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|cf|approx|no)\.$/i;

/** The tag word ("Added", "fix", ...) as a group, or null. */
export function tagGroup(word) {
  return TAG_WORDS[String(word ?? '').trim().toLowerCase()] ?? null;
}

/**
 * The first sentence of `text`: up to the first ".", "!" or "?" followed by a
 * space or the end, outside `code` and (parentheses), not after "e.g." and the
 * like. Longer than `max` characters: cut at a word boundary, with "…".
 */
export function firstSentence(text, max = MAX_LINE) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  let code = false;
  let depth = 0;
  let end = s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '`') code = !code;
    else if (code) continue;
    else if (c === '(' || c === '[') depth++;
    else if ((c === ')' || c === ']') && depth > 0) depth--;
    else if (depth === 0 && '.!?'.includes(c) && (i + 1 === s.length || s[i + 1] === ' ') && !ABBREV.test(s.slice(0, i + 1))) {
      end = i + 1;
      break;
    }
  }
  return clip(s.slice(0, end).trim(), max);
}

/** `text` cut to `max` characters at a word boundary, with "…", outside an open `code` span. */
export function clip(text, max = MAX_LINE) {
  const s = String(text ?? '').trim();
  if (s.length <= max) return s;
  let cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  if (space > max / 2) cut = cut.slice(0, space);
  cut = cut.replace(/[\s,;:(—-]+$/, '');
  if ((cut.match(/`/g) ?? []).length % 2) cut += '`';
  return `${cut}…`;
}

const PR_REF = /\(#(\d+)\)/g;
const prsIn = (s) => [...String(s).matchAll(PR_REF)].map((m) => Number(m[1]));
const stripPrs = (s) => String(s).replace(/\s*\(#\d+\)/g, '').trim();
const SEPARATOR = /\s+(?:—|--)\s+/;

/** One entry's group, display line and PRs, from its text (the bullet without "- "). */
export function parseEntry(text, fallbackGroup = 'Changed') {
  const raw = String(text).trim();
  const prs = prsIn(raw);
  const body = stripPrs(raw);
  let group = null;
  let title = null;
  let rest = body;
  const tagged = /^\*\*([A-Za-z]+):\*\*\s*(.*)$/s.exec(body) ?? /^\*\*([A-Za-z]+)\*\*:\s*(.*)$/s.exec(body);
  if (tagged && tagGroup(tagged[1])) {
    group = tagGroup(tagged[1]);
    rest = tagged[2];
    const parts = rest.split(SEPARATOR);
    if (parts.length > 1 && parts[0].length <= MAX_LINE) title = parts[0].trim();
  } else {
    const plain = /^([A-Za-z]+):\s+(.*)$/s.exec(body);
    if (plain && tagGroup(plain[1])) {
      group = tagGroup(plain[1]);
      rest = plain[2];
    } else {
      const lead = /^\*\*(.+?)\*\*\s*(.*)$/s.exec(body);
      if (lead) title = lead[1].trim().replace(/[.:]$/, '');
    }
  }
  const line = title ? clip(title) : firstSentence(rest);
  return { group: group ?? fallbackGroup, title, line: capitalize(line), prs, first: raw };
}

const capitalize = (s) => (/^[a-z]/.test(s) ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * Read a section body: { summary, highlights, entries, upgrade }.
 * entries: { group, title, line, prs, first } where `first` is the bullet's first
 * line (to match it with the lines a PR added).
 */
export function parseSection(body) {
  const lines = String(body ?? '').split(/\r?\n/);
  let summary = '';
  const highlights = [];
  const entries = [];
  let heading = null; // the group of the ### heading above, or 'upgrade', or null
  let mode = 'entries'; // or 'highlights'
  let cur = null;
  const close = () => {
    if (cur) entries.push({ ...parseEntry(cur.text, cur.group), first: cur.first });
    cur = null;
  };
  for (const line of lines) {
    const h = /^#{3,}\s+(.+?)\s*$/.exec(line);
    if (h) {
      close();
      mode = 'entries';
      heading = /^upgrade notes$/i.test(h[1]) ? 'upgrade' : (HEADING_GROUPS.find(([re]) => re.test(h[1]))?.[1] ?? null);
      continue;
    }
    if (heading === 'upgrade') continue;
    const s = /^summary:\s*(.+)$/i.exec(line);
    if (s && !cur) {
      summary = s[1].trim();
      continue;
    }
    if (/^highlights:\s*$/i.test(line) && !cur) {
      mode = 'highlights';
      continue;
    }
    if (!line.trim()) {
      close();
      if (mode === 'highlights' && highlights.length) mode = 'entries';
      continue;
    }
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (mode === 'highlights') {
      if (bullet) highlights.push(bullet[1].trim());
      else if (highlights.length && /^\s/.test(line)) highlights[highlights.length - 1] += ` ${line.trim()}`;
      continue;
    }
    if (bullet) {
      close();
      cur = { text: bullet[1], first: line.trim(), group: heading ?? 'Changed' };
    } else if (cur && !/^\s+[-*]\s/.test(line)) cur.text += ` ${line.trim()}`; // a wrapped line; sub-bullets stay in the CHANGELOG
  }
  close();
  return { summary, highlights, entries, upgrade: upgradeNotes(String(body ?? '')) };
}

const list = (nums) => nums.map((n) => `#${n}`).join(', ');
const withPrs = (line, prs) => (prs.length ? `${line} (${list(prs)})` : line);

/** A plain summary for a section with no "Summary:" line. */
export function fallbackSummary(entries) {
  if (entries.length === 1) return entries[0].line;
  if (!entries.length) return 'No changes listed.';
  const counts = GROUPS.map((g) => [g, entries.filter((e) => e.group === g).length]).filter(([, n]) => n);
  return `${entries.length} changes: ${counts.map(([g, n]) => `${n} ${g.toLowerCase()}`).join(', ')}.`;
}

/**
 * The release page in the approved format (release-notes-format.md).
 *   product   "Dodd" or "dodd-acme" (only for the fallback summary's wording, not shown)
 *   version   "0.23.0"; prevTag "v0.22.0" or null
 *   body      the CHANGELOG section body
 *   prs       [{ number, lines }]: the PRs merged since prevTag and the CHANGELOG lines each added
 *   releasePr the number of the stage -> main PR, or null (not opened yet)
 *   repo      "owner/name" for the compare link; install: the install line
 *   steps     the "## Upgrade steps" of changelog/<version>.md, or null when there is no
 *             such file (the section's "### Upgrade notes" block is shown instead)
 *   stepsUrl  the link to that file at the tag, shown under the steps
 */
export function releaseNotes({ version, prevTag = null, body, prs = [], releasePr = null, repo = '', install = '', steps = null, stepsUrl = '' }) {
  const { summary, highlights, entries, upgrade } = parseSection(body);
  const owner = new Map();
  for (const pr of prs) for (const l of pr.lines ?? []) if (!owner.has(l.trim())) owner.set(l.trim(), pr.number);
  for (const e of entries) if (!e.prs.length && owner.has(e.first)) e.prs = [owner.get(e.first)];

  const out = [summary || fallbackSummary(entries), ''];
  if (highlights.length && entries.length > 1) {
    out.push('### Highlights');
    for (const h of highlights) {
      let line = h;
      if (!prsIn(h).length) {
        const name = /^\*\*(.+?):?\*\*/.exec(h)?.[1]?.replace(/:$/, '').toLowerCase();
        const named = (t) => t === name || t.startsWith(`${name}:`);
        const match = name && entries.find((e) => named((e.title ?? '').toLowerCase()) && e.prs.length);
        if (match) line = withPrs(h, match.prs);
      }
      out.push(`- ${line}`);
    }
    out.push('');
  }
  if (entries.length) {
    out.push('### Changes');
    for (const g of GROUPS) {
      const inGroup = entries.filter((e) => e.group === g);
      if (!inGroup.length) continue;
      out.push(`**${g}**`, ...inGroup.map((e) => `- ${withPrs(e.line, e.prs)}`), '');
    }
  }
  if (steps != null && String(steps).trim()) {
    const s = String(steps).trim();
    out.push('### Upgrade notes', s, '');
    if (stepsUrl && s !== 'None.') out.push(`Details: [\`changelog/${version}.md\`](${stepsUrl})`, '');
  } else out.push('### Upgrade notes', upgrade || 'None.', '');
  const numbers = [...new Set(prs.map((p) => p.number))].filter((n) => n !== releasePr).sort((a, b) => a - b);
  out.push('### Pull requests');
  const refs = [...numbers.map((n) => `#${n}`), ...(releasePr ? [`#${releasePr} (release)`] : [])];
  out.push(refs.length ? refs.join(' · ') : 'Direct release commits.', '');
  const tag = `v${version}`;
  const base = repo ? `https://github.com/${repo}` : '';
  const compare = prevTag ? (base ? `[${prevTag}...${tag}](${base}/compare/${prevTag}...${tag})` : `${prevTag}...${tag}`) : tag;
  out.push(`**Full changelog:** ${compare}${install ? ` · **Install:** ${install}` : ''}`);
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

/**
 * The added lines (trimmed, from unreleasedAdded) that start an entry of the
 * "## Unreleased" `body` without an "**Added:**" / "**Changed:**" / "**Fixed:**"
 * tag; changelog-check warns about them. Highlights bullets, sub-bullets, wrapped
 * lines and upgrade notes are not entries and never count.
 */
export function untaggedBullets(lines, body) {
  const starts = new Set(parseSection(body).entries.map((e) => e.first));
  return lines.filter((l) => starts.has(l) && !/^[-*]\s+\*\*(Added|Changed|Fixed):\*\*/.test(l));
}

/** The newest v<x.y.z> tag below `version` among `tags`, or null. */
export function previousTag(tags, version) {
  const below = tags.filter((t) => /^v\d+\.\d+\.\d+$/.test(t) && parseVersion(t) && compareVersions(t, version) < 0);
  below.sort((a, b) => compareVersions(b, a));
  return below[0] ?? null;
}

/**
 * Classify a commit subject: { number, kind } with kind 'pr', 'release' (a merge
 * from the stage branch into main) or 'sync' (main merged back into stage), or null.
 * A merge-train member ("Merge #<pr> (<pin>) into train/<n>", ops/scripts/train.mjs)
 * is that PR's merge: its first parent is the train before it, so its diff is the
 * PR's alone. The train's landing on stage ("Merge train/<n>: #a, #b") is not a PR.
 */
export function prFromSubject(subject, stage = 'stage', main = 'main') {
  const merge = /^Merge pull request #(\d+) from [^/\s]+\/(\S+)/.exec(subject);
  if (merge) return { number: Number(merge[1]), kind: merge[2] === stage ? 'release' : merge[2] === main ? 'sync' : 'pr' };
  const train = /^Merge #(\d+) \([0-9a-f]{7,40}\) into train\/[A-Za-z0-9][A-Za-z0-9._-]*$/.exec(subject);
  if (train) return { number: Number(train[1]), kind: 'pr' };
  const squash = /\(#(\d+)\)\s*$/.exec(subject);
  return squash ? { number: Number(squash[1]), kind: 'pr' } : null;
}

/**
 * The PRs merged between `from` (a tag, or null for all history) and `to`, from
 * git alone: merge commits "Merge pull request #NN from ...", merge-train members
 * "Merge #NN (...) into train/<n>" and squash subjects ending "(#NN)". Each with the CHANGELOG lines it added under "## Unreleased"
 * and the lines of the changelog fragments it added (changelog/unreleased/*.md,
 * as fragmentBullet writes them into the CHANGELOG at release).
 * `git(...args)` returns stdout or null. Returns { prs, releasePr }.
 */
export function releasePrs(git, { from, to, file = 'CHANGELOG.md', stage = 'stage', main = 'main' }) {
  const out = git('log', '--format=%H%x09%s', from ? `${from}..${to}` : to) ?? '';
  const prs = [];
  let releasePr = null;
  for (const row of out.split('\n').filter(Boolean)) {
    const [sha, ...rest] = row.split('\t');
    const pr = prFromSubject(rest.join('\t'), stage, main);
    if (!pr || pr.kind === 'sync') continue;
    if (pr.kind === 'release') {
      releasePr ??= pr.number;
      continue;
    }
    if (prs.some((p) => p.number === pr.number)) continue;
    const lines = unreleasedAdded(git('show', `${sha}^1:${file}`) ?? '', git('show', `${sha}:${file}`) ?? '');
    const fragments = (git('diff', '--name-only', '--no-renames', '--diff-filter=A', `${sha}^1`, sha, '--', FRAGMENT_DIR) ?? '').split('\n').filter(isFragmentPath);
    for (const f of fragments) {
      const parsed = parseFragment(git('show', `${sha}:${f}`) ?? '', f);
      if (!parsed.problems.length) lines.push(fragmentBullet(parsed));
    }
    prs.push({ number: pr.number, lines });
  }
  return { prs: prs.reverse(), releasePr };
}
