#!/usr/bin/env node
// Self-test for outward text: the redactor (packages/core-lib/src/redact-local.mjs),
// the user-path rule's forms and masking, this machine's identity rules and
// scanOutward (lib/leak-rules.mjs), and leak-scan.mjs --text with them. Every name,
// path and host below is made up; the real machine's identity is never used (each
// call passes one, and the CLI runs get LEAK_SCAN_IDENTITY=0 or a fake one).
//
//   node ops/scripts/outward-text.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GENERIC, TEXT_RULES, identityRulesFor, localIdentityRules, scanOutward, scanText, textRulesFor } from './lib/leak-rules.mjs';
import { redactLocal } from '../../packages/core-lib/src/redact-local.mjs';
import { APP_TOKEN, JWT_TOKEN, TOKENS, around, cuts, leftOf } from '../../packages/core-lib/src/fixtures/app-token.mjs';
import { KEY_SAMPLES, NO_KEYS } from '../../packages/core-lib/src/fixtures/key-samples.mjs';
import { SECRET_RULES } from '../../packages/lessons/src/secrets.mjs';
import { scaling } from '../../packages/core-lib/src/scaling-cost.mjs';
import { check, failed, passed } from '../../packages/core-lib/src/selftest-check.mjs';

const ME = { home: 'C:\\Users\\zqalice', user: 'zqalice', host: 'WS-ZQ7781' };
const NONE = { tmp: '', home: '', host: '' };
const rules = (r) => r.map((h) => h.rule);

// ---------- redactLocal ----------
{
  const org = 'C:\\Users\\zqalice\\Documents\\Lab\\acme_org';
  const doctor = `FAIL running: it serves ${org}\\dodd, not this workspace`;
  check('redact: org root, the rest of the path kept', redactLocal(doctor, { roots: [[org, '<org>']], ...NONE }) === 'FAIL running: it serves <org>\\dodd, not this workspace', redactLocal(doctor, { roots: [[org, '<org>']], ...NONE }));
  const plan = `${org}\\dodd-core (versions layout, detached at v0.28.0): 0.28.0 -> 0.29.0`;
  check('redact: a root followed by "-core" and " (" is still that root', redactLocal(plan, { roots: [[org, '<org>']], ...NONE }).startsWith('<org>\\dodd-core (versions'));
  check('redact: a longer root wins over its parent', redactLocal(`${org}\\dodd-core\\ops x ${org}\\dodd`, { roots: [[org, '<org>'], [`${org}\\dodd-core`, '<core>']], ...NONE }) === '<core>\\ops x <org>\\dodd');
  check('redact: "<root>-x" is not the root (a sibling folder)', redactLocal('C:\\w\\dodd-core and C:\\w\\dodd', { roots: [['C:\\w\\dodd', '<ws>']], ...NONE }) === 'C:\\w\\dodd-core and <ws>');
  const dots = 'in C:\\w\\dodd... then C:\\w\\dodd. Not C:\\w\\dodd.zone or C:\\w\\dodd..x';
  check('redact: three dots or a full stop end a root, a dot inside a name does not', redactLocal(dots, { roots: [['C:\\w\\dodd', '<ws>']], ...NONE }) === 'in <ws>... then <ws>. Not C:\\w\\dodd.zone or C:\\w\\dodd..x', redactLocal(dots, { roots: [['C:\\w\\dodd', '<ws>']], ...NONE }));
  const forms = [`${org}\\a`, org.replace(/\\/g, '/') + '/a', org.replace(/\\/g, '\\\\') + '\\\\a', '/c/Users/zqalice/Documents/Lab/acme_org/a', org.toLowerCase() + '\\a'];
  for (const f of forms) check(`redact: spelling ${f.slice(0, 14)}… is the root`, redactLocal(f, { roots: [[org, '<org>']], ...NONE }).startsWith('<org>'), redactLocal(f, { roots: [[org, '<org>']], ...NONE }));
  check('redact: the home folder', redactLocal('see C:\\Users\\zqalice\\notes.txt', { home: ME.home, tmp: '', host: '' }) === 'see <home>\\notes.txt');
  check('redact: the 8.3 short form of a home (another spelling) is <home>', redactLocal('C:\\Users\\ZQALIC~1\\AppData\\Local\\Temp\\x.log', { ...NONE }) === '<home>\\AppData\\Local\\Temp\\x.log');
  check('redact: the temp folder before the home folder', redactLocal('C:\\Users\\zqalice\\AppData\\Local\\Temp\\r.md', { tmp: 'C:\\Users\\zqalice\\AppData\\Local\\Temp', home: ME.home, host: '' }) === '<tmp>\\r.md');
  check('redact: /home/<n> and /Users/<n>', redactLocal('a /home/bob/x and `/Users/carol/y`', { ...NONE }) === 'a <home>/x and `<home>/y`');
  check('redact: placeholders and generic names stay', redactLocal('C:\\Users\\<you>\\x, /home/user/y, C:/Users/x/z', { ...NONE }) === 'C:\\Users\\<you>\\x, /home/user/y, C:/Users/x/z');
  check('redact: a URL path is not a home', redactLocal('https://api.github.com/users/bob', { ...NONE }) === 'https://api.github.com/users/bob');
  check('redact: the host name as a word', redactLocal('lock held on WS-ZQ7781 (pid 4)', { ...NONE, host: ME.host }) === 'lock held on <host> (pid 4)');
  check('redact: the host name inside a longer word stays', redactLocal('WS-ZQ7781X', { ...NONE, host: ME.host }) === 'WS-ZQ7781X');
  check('redact: text without local paths is unchanged', redactLocal('| CI | ok | https://github.com/o/r/actions/runs/1 |', { ...NONE, host: ME.host }) === '| CI | ok | https://github.com/o/r/actions/runs/1 |');
}

// ---------- the user-path rule ----------
{
  const userPath = GENERIC.filter((r) => r.id === 'user-path');
  const hit = (t) => scanText(t, userPath);
  for (const t of ['C:\\Users\\zqalice\\x', 'c:/users/zqalice', 'C:\\\\Users\\\\zqalice', '/c/Users/zqalice/x', ' /home/zqalice', '`/Users/zqalice`', 'C:\\Users\\ZQALIC~1\\Temp']) check(`user-path: ${JSON.stringify(t)} is found`, hit(t).length === 1, hit(t));
  for (const t of ['C:\\Users\\<you>\\x', '/home/user/x', '/home/runner/work', 'https://github.com/users/zqalice', 'a/Users/zqalice', 'C:/Users/x/y']) check(`user-path: ${JSON.stringify(t)} is not`, hit(t).length === 0, hit(t));
  const shown = hit('at C:\\Users\\zqalice\\Documents')[0]?.shown ?? '';
  check('user-path: the finding does not print the name', !shown.includes('zqalice') && shown.includes('(7 chars)'), shown);
}

// ---------- the token rules ----------
{
  const secret = GENERIC.filter((r) => r.secret); // what commit-content.mjs and a pack's commit check use
  const texts = TOKENS.flatMap(([kind, t]) => around(t).map(([name, text]) => [`${kind} token ${name}`, text, t]));
  for (const [name, text, token] of texts) {
    const hits = scanText(text, secret);
    check(`token rules: a ${name} is one finding that shows none of it`, hits.length === 1 && hits[0].rule === (token === JWT_TOKEN ? 'token-jwt' : 'token-github') && !leftOf(token, hits[0].shown).length && hits[0].shown.includes(`(${token.length} chars)`), hits);
  }
  check('token-github: an app token is found at every cut from ten characters after eyJ', cuts(APP_TOKEN, 10).every((t) => rules(scanText(`gave ${t}`, secret)).includes('token-github')));
  const names = ['a `ghs_` token', 'ghs_<app id>_<jwt>', 'ghs_12345_eyJ...', 'ghs_07_harmful.svg', 'ghs_09_environmental_hazard.svg', 'highs_52_week_rolling_average', 'df.highs_20_day.rolling.mean()', 'highs_52_week.min.js'];
  check('token rules: ordinary names and mentions of the format are not findings', scanText(names.join('\n'), secret).length === 0, scanText(names.join('\n'), secret));
  for (const [rule, name, key] of KEY_SAMPLES) {
    const hits = scanText(`the key is ${key} here`, secret);
    check(`key rules: ${name} is one finding that shows its first four characters`, hits.length === 1 && hits[0].rule === rule && hits[0].shown === `${key.slice(0, 4)}…(${key.length} chars)`, hits);
  }
  check('key rules: texts that only look like keys are not findings', scanText(NO_KEYS.join('\n'), secret).length === 0, scanText(NO_KEYS.join('\n'), secret));
  // One list: a kind of key that session logs are checked for is also looked for in what leaves.
  const ids = (list) => list.map((r) => `${r.id} ${r.re}`);
  check('key rules: the leak scan and the session logs have the same ones', JSON.stringify(SECRET_RULES.map((r) => r.id).filter((id) => !secret.some((r) => r.id === id))) === '["authorization","url-userinfo"]' && ids(secret).every((r) => ids(SECRET_RULES).includes(r)), SECRET_RULES.map((r) => r.id));
  // The contract with the readers of GENERIC that build their own RegExp.
  check('every secret rule keeps a global RegExp', secret.every((r) => r.re instanceof RegExp && r.re.flags.includes('g')));
  check('the patterns alone find each token in every place', texts.every(([, text, token]) => secret.some((r) => [...text.matchAll(new RegExp(r.re.source, r.re.flags))].some((m) => m[0] === token))));
  const r = scaling((t) => scanText(t, secret), (n) => 'eyJ-'.repeat(n / 4), 1 << 12);
  check(`the token rules: cost scales linearly (${r.text})`, r.linear);
}

// ---------- text only: absolute paths flagged, relative and placeholder-led allowed ----------
{
  const hit = (t) => scanText(t, TEXT_RULES);
  for (const t of ['D:\\work\\repo\\x.md', 'see C:/tools/bin', 'E:\\\\data\\\\x', '\\\\fileserver\\share\\x', '`C:\\Program Files\\x`', '(D:\\a)']) check(`abs-path: ${JSON.stringify(t)} is flagged`, hit(t).length === 1, hit(t));
  for (const t of ['{work_instance}/.dodd/x', '<workspace>/.dodd/x', '<org>\\dodd-core\\ops', 'ops/scripts/release.mjs', './a/b', '..\\x\\y', 'C:\\Users\\<you>\\x', 'C:\\<path>', 'C:\\Users\\…(7 chars)', 'https://github.com/o/r', 'split("\\\\n")', 'mailto:x', 'drive C: only', 'at 10:30/day']) check(`abs-path: ${JSON.stringify(t)} is allowed`, hit(t).length === 0, hit(t));
  const shown = hit('D:\\work\\zqalice\\x')[0]?.shown ?? '';
  check('abs-path: the finding does not print the path', !shown.includes('zqalice') && /chars\)$/.test(shown), shown);
  check('abs-path: in every text scan, also in CI', textRulesFor({ CI: 'true' }).some((r) => r.id === 'abs-path'));
  const both = scanOutward('/home/bob/x and {work_instance}/y and <workspace>/z', fs.mkdtempSync(path.join(os.tmpdir(), 'outward-rel-')), { env: { LEAK_SCAN_DENYLIST: 'zorblaxcorp' }, identity: ME });
  check('scanOutward: /home/<n> flagged, placeholder-led paths not', JSON.stringify(rules(both)) === '["user-path"]', both);
}

// ---------- this machine's identity ----------
{
  const id = localIdentityRules(ME);
  check('identity: home, user and host rules', JSON.stringify(rules(id.map((r) => ({ rule: r.id })))) === '["local-home","local-user","local-host"]');
  const t = [
    'D:\\work\\zqalice\\repo',       // account name as a path segment
    'built on ws-zq7781 today',      // host, any case
    'see https://github.com/zqalice/pack', // a login in a URL: not a path
    'thanks zqalice',                // a login in prose: not a path
    'C:\\Users\\zqalice\\x',         // home
  ].join('\n');
  const hits = scanText(t, id);
  check('identity: account name in a path, host, home; not a login in a URL or prose', JSON.stringify(hits.map((h) => `${h.line}:${h.rule}`)) === '["5:local-home","1:local-user","5:local-user","2:local-host"]', hits);
  check('identity: findings never print the value', hits.every((h) => !/zqalice|zq7781/i.test(h.shown)), hits);
  check('identity: short and generic names are skipped', localIdentityRules({ home: '', user: 'dev', host: 'localhost' }).length === 0);
  check('identity: a home outside C:\\Users is covered', scanText('D:\\Profiles\\zq\\x', localIdentityRules({ home: 'D:\\Profiles\\zq' })).length === 1);
  check('identity: off in CI', identityRulesFor({ CI: 'true' }, ME).length === 0);
  check('identity: off with LEAK_SCAN_IDENTITY=0', identityRulesFor({ LEAK_SCAN_IDENTITY: '0' }, ME).length === 0);
  check('identity: on otherwise', identityRulesFor({}, ME).length === 3);
}

// ---------- scanOutward: redacted evidence is clean, raw evidence is not ----------
{
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'outward-selftest-'));
  try {
    const env = { LEAK_SCAN_DENYLIST: 'zorblaxcorp' };
    const org = 'C:\\Users\\zqalice\\Documents\\Lab\\acme_org';
    const raw = `| doctor | info | FAIL running: it serves ${org}\\dodd |\n| prod upgrade plan | ok | ${org}\\dodd-core: 0.1.0 -> 0.2.0 |\n| lock | info | held on WS-ZQ7781 |`;
    const rawHits = scanOutward(raw, TMP, { env, identity: ME });
    check('scanOutward: raw evidence rows are refused (path and host)', rawHits.length >= 3 && rawHits.some((h) => h.rule === 'local-host') && rawHits.some((h) => h.rule === 'user-path'), rawHits);
    const clean = redactLocal(raw, { roots: [[org, '<org>']], tmp: '', home: ME.home, host: ME.host });
    check('scanOutward: the same rows after redactLocal are clean', scanOutward(clean, TMP, { env, identity: ME }).length === 0, scanOutward(clean, TMP, { env, identity: ME }));
    check('scanOutward: the denylist applies', rules(scanOutward('made by zorblaxcorp', TMP, { env, identity: ME })).includes('denylist'));
    check('scanOutward: denylisted terms stay masked even with LEAK_SCAN_SHOW=1', scanOutward('zorblaxcorp', TMP, { env: { ...env, LEAK_SCAN_SHOW: '1' }, identity: ME })[0]?.shown === '(denylisted term)');

    // leak-scan.mjs --text: user paths are found and masked; identity off by env.
    const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'leak-scan.mjs');
    const f = path.join(TMP, 'body.md');
    fs.writeFileSync(f, 'evidence: C:\\Users\\zqalice\\Documents\\x\n');
    const childEnv = { ...process.env, LEAK_SCAN_IDENTITY: '0' };
    for (const k of ['LEAK_SCAN_DENYLIST', 'LEAK_SCAN_DENYLIST_FILE', 'LEAK_SCAN_SHOW']) delete childEnv[k];
    const r = spawnSync(process.execPath, [SCRIPT, '--root', TMP, '--text', f], { encoding: 'utf8', env: childEnv });
    check('CLI --text: a user path fails the scan', r.status === 1 && /line 1\s+user-path/.test(r.stdout), r.stdout + r.stderr);
    check('CLI --text: the output does not repeat the name', !r.stdout.includes('zqalice'), r.stdout);
  } finally {
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* a Windows file lock */ }
  }
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
