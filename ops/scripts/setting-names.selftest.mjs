// node ops/scripts/setting-names.selftest.mjs
// Made-up files only. Every value holds "hush" (any case) and no name does, so "hush" anywhere in
// an output is a leak.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { formatOf, isName, settingNames } from './setting-names.mjs';

const LEAK = /hush/i;
const lines = (...all) => all.join('\n') + '\n';
const check = (format, text, names, left, damagedFrom) => {
  const { damagedFrom: from, unsureFrom, ...got } = settingNames(text, format);
  assert.doesNotMatch(JSON.stringify(got), LEAK);
  assert.deepEqual(got, { names, left });
  if (damagedFrom !== undefined) assert.equal(from, damagedFrom);
};
// Strings shaped like secrets are joined at run time, so no scanner stops at this file.
const fake = (...parts) => parts.join('');

const env = lines(
  '# hush comment',
  '',
  'PLAIN=hush1',
  'export EXPORTED="hush2 # not a comment"',
  "SINGLE='hush3' # hush comment",
  'MULTI="hush4',
  'HUSH_INSIDE=hush5',
  'hush6"',
  'SECOND="',
  'HUSH_AFTER_BREAK=hush',
  'hush"',
  'LONG=hush7 \\',
  '  hush8=',
  fake('PEM=-----BEGIN ', 'PRIVATE KEY-----'),
  'hushBASE64line',
  'hushpadded=',
  fake('-----END ', 'PRIVATE KEY-----'),
  'camelCase=hush9',
  'dotted.name=hush',
  '',
  'EMPTY=',
  'DatabaseUrl=hush',
  'baseURL=hush',
);
// Left out and counted: the line after the backslash and the three lines of the key block.
check('env', env, ['PLAIN', 'EXPORTED', 'SINGLE', 'MULTI', 'SECOND', 'LONG', 'PEM', 'camelCase', 'dotted.name', 'EMPTY',
  'DatabaseUrl', 'baseURL'], 4);
// Windows line ends and a byte order mark change nothing.
check('env', '\uFEFF' + env.replaceAll('\n', '\r\n'), settingNames(env, 'env').names, 4);
// A line that is no assignment means a value ran over its line: the file is damaged.
check('env', lines('A=1', 'KEY=hush', 'hushContinued', 'hushmore=hush', 'B=2'), [], 5, 3);
// Every way an env file stops being readable says from which line.
check('env', lines('A=1', '# c', 'B="hush', 'C=hush'), [], 3, 3);
check('env', lines('A={hush', '# c', 'hush=1'), ['A'], 1);
assert.equal(settingNames(lines('A={hush', '# c', 'hush=1'), 'env').unsureFrom, 3);
check('env', lines(fake('A=-----BEGIN ', 'KEY-----'), 'hush'), [], 2, 1);
assert.equal(settingNames(env, 'env').damagedFrom, undefined);
check('env', lines('A="hush', 'hush=hush', '# x'), [], 2);
check('env', lines('A="hush"hush', 'B=1'), [], 2);
check('env', lines('A={"k": "hush",', 'hush=1', '}'), ['A'], 2);
check('env', lines(fake('A=-----BEGIN ', 'KEY-----'), 'hush=hush'), [], 2, 1);
check('env', lines('hushDg3kQ9=', 'B=1'), [], 2);
check('env', lines('aGVsbG8gHushQ==', 'B=1'), [], 2);
check('env', lines(fake('sk_', 'made_up_hush_000000=owner'), 'B=1'), [], 2);
check('env', lines('hushpadding=', 'B=1'), ['B'], 1);

check('json', `{
  // hush comment
  "plain": "hush", /* hush
  comment */
  "nested": { "list": [ { "name": "hush" }, "hush" ], "editor.fontSize": 12 },
  "@scope/pkg": "hush",
  "quoted \\" hush": "hush",
  "sk-made-up-hush-000000": { "below": "hush" },
  "looks: like a name": "hush{\\"inner\\": 1}",
}`, ['plain', 'nested', 'nested.list', 'nested.list[].name', 'nested.editor.fontSize', '@scope/pkg'], 3);
check('json', '[{"a": "hush"}]', ['[].a'], 0);
check('json', '"hush"', [], 0);
for (const damaged of ['{"a": "hush", "b": }', '{"a": "hush', '{"a": hush}', '{"a": 1} "hush', '{"a": 1} /* hush', '{a: "hush"}']) {
  const got = settingNames(damaged, 'json');
  assert.deepEqual(got.names, [], damaged);
  assert.ok(got.left > 0, damaged);
}

const yaml = lines(
  '# hush comment',
  'services:',
  '  db:',
  '    image: hush/image',
  '    environment:',
  '      - POSTGRES_PASSWORD=hush',
  '      - http_proxy=http://hush:hush@host',
  '      - HUSH_PASSED_THROUGH',
  '    command: ["--password", "hush"]',
  '    labels: {owner: hush, hushalone}',
  '  app:',
  '    environment:',
  '      API_KEY: >-',
  '        hush one',
  '        hushkey: hush',
  '      OTHER: "hush',
  '        hush: hush"',
  '      THIRD: hush plain',
  '        over two lines',
  'scrape_configs:',
  '  - job_name: hush',
  '    basic_auth:',
  '      password: !secret hush_entry',
  '    bearer: &t hush',
  '    again: *t',
  '"quoted key": hush',
  fake('ghp_', 'made_up_000000000000: owner'), // no marker: with a character dropped it is an ordinary name
  '? |',
  '  hush block key',
  ': hush',
);
check('yaml', yaml, [
  'services', 'services.db', 'services.db.image', 'services.db.environment', 'services.db.environment.POSTGRES_PASSWORD',
  'services.db.environment.http_proxy', 'services.db.command', 'services.db.labels', 'services.db.labels.owner',
  'services.app', 'services.app.environment', 'services.app.environment.API_KEY', 'services.app.environment.OTHER',
  'services.app.environment.THIRD', 'scrape_configs', 'scrape_configs[].job_name', 'scrape_configs[].basic_auth',
  'scrape_configs[].basic_auth.password', 'scrape_configs[].bearer', 'scrape_configs[].again',
], 5);
check('yaml', lines('a: 1', '---', 'b: hush'), ['a', 'b'], 0);
check('yaml', '', [], 0);
check('yaml', 'a:\nb: ~\n', ['a', 'b'], 0); // a name with an empty value is still a name
check('yaml', 'hush', [], 1);
for (const damaged of [lines('a: "hush', 'b: 1'), lines('a: hush', 'hush'), lines('a:', '\t- hush'), lines('a: [hush', 'b: hush'), lines('a: hush: hush')]) {
  const got = settingNames(damaged, 'yaml');
  assert.deepEqual(got.names, [], damaged);
  assert.ok(got.left > 0, damaged);
}

const toml = lines(
  '# hush comment',
  'plain = "hush"',
  "literal = 'hush' # hush",
  'multi = """',
  'hushinside = "hush"',
  '[hushtable]',
  '"""',
  "raw = '''",
  "hush = 'x'",
  "'''",
  'when = 2026-12-24T10:00:00Z',
  'list = [',
  '  "hush", # hush',
  '  { user = "hush", "quoted" = 1 },',
  ']',
  '[server.tls]',
  'key.path = "hush"',
  'point = { x = 1, y = "hush" }',
  '[[accounts]]',
  'token = "hush"',
  '["hush table"]',
  'below = "hush"',
);
check('toml', toml, [
  'plain', 'literal', 'multi', 'raw', 'when', 'list', 'list[].user', 'list[].quoted', 'server.tls', 'server.tls.key.path',
  'server.tls.point', 'server.tls.point.x', 'server.tls.point.y', 'accounts[]', 'accounts[].token',
], 2);
check('toml', lines('a = 1', 'b = hush', 'c = "hush"'), [], 3);
check('toml', lines('a = """', 'hush = 1'), [], 2);
check('toml', lines('a = "hush', 'hush = "hush"'), [], 2);
check('toml', lines('a = [', '"hush"', 'hush = 1'), [], 3);
check('toml', lines('a = 1 hush', 'b = 2'), [], 2);

for (const format of ['env', 'json', 'yaml', 'toml']) check(format, 'A=1\u0000hush', [], 1);
check('env', 'A=1\nB=�hush\n', [], 2);

// Every file of the first two reviews of this command. [format, lines, names, left, damaged from]
// <review fixtures>
const REVIEW = [
  ['env', ['A="hush', 'B="', 'hush_password=two', '"', 'C=1'], [], 5, 1],
  ['env', ["A='hush", "B='", 'hush_password=two', "'", 'C=1'], [], 5, 1],
  ['env', ['export A=--opt="hush', 'hush_two=hush"', 'B=1'], ['A'], 2],
  ['env', ["A=$'hush", "hush_two=hush'", 'B=1'], ['A'], 2],
  ['env', ['A=$(cat <<EOF', 'hush_two=hush', 'EOF', ')', 'B=1'], ['A'], 4],
  ['env', ['A=x`hush', 'hush_two=hush`', 'B=1'], ['A'], 2],
  ['env', ["A='hush\\'", "hush_two=hush'", 'B=1'], ['A'], 2],
  ['env', ['A=C:\\hush\\', 'B=x', 'C=y'], ['A', 'C'], 1],
  ['env', ['A=C:\\hush\\\\', 'B=x', 'C=y'], ['A', 'C'], 1],
  ['env', ['A=-----BEGIN MADE UP-----', 'hush', 'B=x', 'C=-----BEGIN MADE UP-----', 'hush', '-----END MADE UP-----'], [], 6, 1],
  ['yaml', ['/api/x:', '  a: hush', '  b: hush', '  c: hush', '  d: hush'], [], 5],
  ['yaml', ['top:', '  <<:', '    x: hush', '  y: hush'], ['top', 'top.y'], 1],
  ['env', ['DATA_DIR=hush\\', 'API_TOKEN=x', 'B=2'], ['DATA_DIR', 'B'], 1],
  ['env', ['A=1 # hush\\', 'B=x', 'C=2'], ['A', 'B', 'C'], 0],
  ['env', ['OPTS=-Dx="hush', 'hush_user=hush"', 'B=2'], ['OPTS'], 2],
  ['env', ["CONFIG=$'hush", "hush_user=hush'", 'B=2'], ['CONFIG'], 2],
  ['env', ['CONFIG=$(cat <<EOF', 'hush_user=hush', 'EOF', ')', 'B=2'], ['CONFIG'], 4],
  ['env', ['CONFIG=hush', 'hush_user=hush', 'hush_pass=hush', 'hush"', 'B=2'], [], 5, 4],
  ['env', ['KEY=abcdefghijklmnop', 'HUSH=', 'B=2'], ['KEY', 'B'], 1],
  ['env', ['KEY=abcdefghijklmnop', 'hu_sh=', 'B=2'], ['KEY', 'B'], 1],
  ['yaml', ['a: !!set', '  ? hush'], ['a'], 1],
  ['yaml', ['environment:', '  - hushQ='], ['environment'], 1],
  ['yaml', ['build:', '  args:', '    - HUSH_ARG=hush'], ['build', 'build.args'], 1],
  ['yaml', ['env:', '  - name: HUSH_NAME', '    value: hush'], ['env', 'env[].name', 'env[].value'], 1],
  ['json', ['{"environment": [', '"HUSH_A=hush",', '"HUSH_B=hush"', ']}'], ['environment'], 2],
  ['json', ['{"build": {"args": [', '"HUSH_A=hush"', ']}}'], ['build', 'build.args'], 1],
  ['json', ['{"env": [{', '"name": "HUSH_NAME",', '"value": "hush"}]}'], ['env', 'env[].name', 'env[].value'], 1],
];
// </review fixtures>
for (const [format, all, names, left, damagedFrom] of REVIEW) check(format, lines(...all), names, left, damagedFrom);

// Damage everywhere: cut the file off, or drop one character, at every position.
const json = '{"a": "hush", "b": {"c": ["hush", {"d": "hush"}]}, "e": "hush\\"hush"}';
for (const [format, text] of Object.entries({ env, json, yaml, toml })) {
  for (let i = 0; i < text.length; i++) {
    for (const damaged of [text.slice(0, i), text.slice(0, i) + text.slice(i + 1)]) {
      // "hushtable" is the one name of a fixture that holds the marker: a TOML table.
      for (const name of settingNames(damaged, format).names) assert.doesNotMatch(name.replace('hushtable', ''), LEAK, `${format} at ${i}: a value came out`);
    }
  }
}

for (const name of ['POSTGRES_PASSWORD', 'maxConcurrentConnections', 'npm_config_cache', 'oauth2_client_id', 'AWS_SECRET_ACCESS_KEY', 's3', 'sk_live_key', 'S3_BUCKET_V2']) {
  assert.ok(isName(name), name);
}
for (const value of [fake('sk_', 'made_up_000000000000'), fake('ghp_', 'made_up_000000000000'), fake('AKIA', 'MADEUP000000'), 'xKqPzRtMvBnLsWdY', 'a3f9c2e8b1d4', 'qZrTmWxV/K7PLQ', 'ab12-cd34-ef56', 'two words', 'http://host', '1password', 'x'.repeat(81)]) {
  assert.ok(!isName(value), value);
}
assert.equal(formatOf('.env.local'), 'env');
assert.equal(formatOf('prod.env'), 'env');
assert.equal(formatOf('.env.yaml'), 'yaml');
assert.equal(formatOf('docker-compose.yml'), 'yaml');
assert.equal(formatOf('notes.txt'), null);

// The command, through the shared entry point: nothing from a file or an argument in any stream.
const entry = fileURLToPath(new URL('./dodd.mjs', import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-setting-names-'));
try {
  const file = (name, content) => {
    const at = path.join(tmp, name);
    fs.writeFileSync(at, content);
    return at;
  };
  const run = (status, ...args) => {
    const result = spawnSync(process.execPath, [entry, 'setting-names', ...args], { cwd: tmp, encoding: 'utf8' });
    assert.equal(result.status, status, result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /hush|\n\s+at /i);
    return result.stdout + result.stderr;
  };
  assert.equal(run(0, file('.env', 'A=hush\n')).trim().replaceAll('\r', ''), 'A\n# 1 names; 0 lines left out');
  assert.match(run(0, file('.env.damaged', 'hush\n')), /0 names; the file is damaged from line 1 on, so no name is given; 1 line left out/);
  const half = run(0, file('half.env', 'A=hush\nB=hush\nhush\nC=hush\n'));
  assert.equal(half.trim(), '# 0 names; the file is damaged from line 3 on, so no name is given; 4 lines left out');
  // Not damaged but not certain: the names up to there, and the line from which nothing was read.
  const open = run(0, file('open.env', "A=$'hush\nb=hush'\n"));
  assert.equal(open.trim().replaceAll('\r', ''), 'A\n# 1 names; not sure from line 2 on; 1 line left out');
  assert.match(run(0, file('notes.txt', 'a: hush\n'), '--format', 'yaml'), /^a\r?\n/);
  assert.match(run(0, file('utf16.env', Buffer.from('﻿A=hush\n', 'utf16le'))), /^A\r?\n/);
  assert.match(run(0, file('deep.json', '['.repeat(100000) + '"hush"')), /left out/);
  run(0, file('deep.toml', 'a = ' + '['.repeat(100000) + '"hush"'));
  run(0, file('broken.yaml', 'a: "hush\n'));
  assert.match(run(2, file('other', 'hush')), /--format/);
  assert.match(run(2, 'a.env', 'TOKEN=hush'), /wrong call/);
  assert.match(run(2, '--token=hush'), /wrong call/);
  assert.match(run(2, 'a.env', '--format', 'hush'), /wrong call/);
  assert.match(run(1, path.join(tmp, 'hush-missing.env')), /cannot read the file/);
  run(1, tmp, '--format', 'env');
  run(1, file('big.env', 'A=hush\n'.repeat(400000)));
  assert.match(run(0, '--help'), /never a value/);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log('setting-names selftest: env, JSON, YAML and TOML, damaged files and the command gave no value');

