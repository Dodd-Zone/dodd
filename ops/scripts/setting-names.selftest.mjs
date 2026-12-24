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
  const { damagedFrom: from, reason, ...got } = settingNames(text, format);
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
  fake('PEM="-----BEGIN ', 'PRIVATE KEY-----'),
  'hushBASE64line',
  'hushpadded=',
  fake('-----END ', 'PRIVATE KEY-----"'),
  'camelCase=hush9',
  'dotted.name=hush',
  '',
  'EMPTY=',
  'DatabaseUrl=hush',
  'baseURL=hush',
);
check('env', env, ['PLAIN', 'EXPORTED', 'SINGLE', 'MULTI', 'SECOND', 'PEM', 'camelCase', 'dotted.name', 'EMPTY',
  'DatabaseUrl', 'baseURL'], 0);
// Windows line ends and a byte order mark change nothing.
check('env', '\uFEFF' + env.replaceAll('\n', '\r\n'), settingNames(env, 'env').names, 0);
// A line that is no assignment means a value ran over its line: the file is damaged.
check('env', lines('A=1', 'KEY=hush', 'hushContinued', 'hushmore=hush', 'B=2'), [], 5, 3);
// Every way an env file stops being readable says from which line.
check('env', lines('A=1', '# c', 'B="hush', 'C=hush'), [], 3, 3);
check('env', lines('A={hush', '# c', 'hush=1'), [], 2, 1);
// An unquoted key block is doubt: its lines could be anything.
check('env', lines(fake('A=-----BEGIN ', 'KEY-----'), 'hushbody', fake('-----END ', 'KEY-----')), [], 3, 1);
check('env', lines(fake('A=-----BEGIN ', 'KEY-----'), 'hush'), [], 2, 1);
assert.equal(settingNames(env, 'env').damagedFrom, undefined);
check('env', lines('A="hush', 'hush=hush', '# x'), [], 2);
check('env', lines('A="hush"hush', 'B=1'), [], 2);
check('env', lines('A={"k": "hush",', 'hush=1', '}'), [], 3, 1);
check('env', lines(fake('A=-----BEGIN ', 'KEY-----'), 'hush=hush'), [], 2, 1);
check('env', lines('hushDg3kQ9=', 'B=1'), [], 2);
check('env', lines('aGVsbG8gHushQ==', 'B=1'), [], 2);
check('env', lines(fake('sk_', 'made_up_hush_000000=owner'), 'B=1'), [], 2);
check('env', lines(`KEY=${'a'.repeat(40)}`, 'hushpadding=', 'B=1'), ['KEY', 'B'], 1);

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
  ['env', ['A="hush', 'B="', 'hush_password=two', '"', 'C=1'], [], 5, 4],
  ['env', ["A='hush", "B='", 'hush_password=two', "'", 'C=1'], [], 5, 4],
  ['env', ['export A=--opt="hush', 'hush_two=hush"', 'B=1'], [], 3, 1],
  ['env', ["A=$'hush", "hush_two=hush'", 'B=1'], [], 3, 1],
  ['env', ['A=$(cat <<EOF', 'hush_two=hush', 'EOF', ')', 'B=1'], [], 5, 1],
  ['env', ['A=x`hush', 'hush_two=hush`', 'B=1'], [], 3, 1],
  ['env', ["A='hush\\'", "hush_two=hush'", 'B=1'], [], 3, 1],
  ['env', ['A=C:\\hush\\', 'B=x', 'C=y'], [], 3, 1],
  ['env', ['A=C:\\hush\\\\', 'B=x', 'C=y'], [], 3, 1],
  ['env', ['A=-----BEGIN MADE UP-----', 'hush', 'B=x', 'C=-----BEGIN MADE UP-----', 'hush', '-----END MADE UP-----'], [], 6, 1],
  ['yaml', ['/api/x:', '  a: hush', '  b: hush', '  c: hush', '  d: hush'], [], 5],
  ['yaml', ['top:', '  <<:', '    x: hush', '  y: hush'], ['top', 'top.y'], 1],
  ['env', ['DATA_DIR=hush\\', 'API_TOKEN=x', 'B=2'], [], 3, 1],
  ['env', ['A=1 # hush\\', 'B=x', 'C=2'], [], 3, 1],
  ['env', ['OPTS=-Dx="hush', 'hush_user=hush"', 'B=2'], [], 3, 1],
  ['env', ["CONFIG=$'hush", "hush_user=hush'", 'B=2'], [], 3, 1],
  ['env', ['CONFIG=$(cat <<EOF', 'hush_user=hush', 'EOF', ')', 'B=2'], [], 5, 1],
  ['env', ['CONFIG=hush', 'hush_user=hush', 'hush_pass=hush', 'hush"', 'B=2'], [], 5, 4],
  ['env', [`KEY=${'abcdefghij'.repeat(4)}`, 'HUSH=', 'B=2'], ['KEY', 'B'], 1],
  ['env', [`KEY=${'abcdefghij'.repeat(4)}`, 'hu_sh=', 'B=2'], ['KEY', 'B'], 1],
  ['yaml', ['a: !!set', '  ? hush'], ['a'], 1],
  ['yaml', ['environment:', '  - hushQ='], ['environment'], 1],
  ['yaml', ['build:', '  args:', '    - HUSH_ARG=hush'], ['build', 'build.args'], 1],
  ['yaml', ['env:', '  - name: HUSH_NAME', '    value: hush'], ['env', 'env[].name', 'env[].value'], 1],
  ['json', ['{"environment": [', '"HUSH_A=hush",', '"HUSH_B=hush"', ']}'], ['environment'], 2],
  ['json', ['{"build": {"args": [', '"HUSH_A=hush"', ']}}'], ['build', 'build.args'], 1],
  ['json', ['{"env": [{', '"name": "HUSH_NAME",', '"value": "hush"}]}'], ['env', 'env[].name', 'env[].value'], 1],
  // Second look: A4, A5, A6 and what both reviews left over.
  ['env', ['A=1', 'CONFIG=', 'hush_user=x', "hush_motto=it's y", '"', 'B=1'], [], 6, 4],
  ['env', ['OPTS=(${BASE}', '  hush_password=x)', 'B=1'], [], 3, 1],
  ['env', ['OPTS=(--x $(cmd)', '  hush_password=x)', 'B=1'], [], 3, 1],
  ['env', ['OPTS=(--x # note (y)', '  hush_password=x)', 'B=1'], [], 3, 1],
  ['env', ['A="$(printf "', 'hush_two=x")"', 'B=1'], [], 3, 1],
  ['env', ['A="$(hush "', 'B=1'], [], 2, 1],
  ['env', ["A=it's hush", 'B=1'], [], 2, 1],
  ['yaml', ['services:', '  2fauth:', '    environment:', '      - HUSH_A=hush', '      - HUSH_B=hush', '      - HUSH_C=hush'], ['services'], 5],
  ['yaml', ['x-common: &common', '  - HUSH_A=hush', '  - HUSH_B=hush', 'services:', '  a:', '    environment: *common'],
    ['x-common', 'services', 'services.a', 'services.a.environment'], 3],
  ['yaml', ['a: &a', '  - *a', '  - HUSH_A=hush'], ['a'], 2],
  ['yaml', ['other:', '  - name: HUSH_NAME', '    value: hush'], ['other', 'other[].name', 'other[].value'], 1],
  ['toml', ['environment = [', '  "HUSH_A=hush",', '  "HUSH_B=hush",', ']'], ['environment'], 2],
  ['toml', ['[[env]]', 'name = "HUSH_NAME"', 'value = "hush"'], ['env[]', 'env[].name', 'env[].value'], 1],
  ['toml', ['env = [{ name = "HUSH_NAME", value = "hush" }]'], ['env', 'env[].name', 'env[].value'], 1],
  // Third look: A7 and A8.
  ['env', ['A="${B:-"', 'hush_two=x"}"', 'C=1'], [], 3, 1],
  ['env', ['A=x"${B:-"', 'hush_two=x"}"', 'C=1'], [], 3, 1],
  ['env', ['A="$(printf \'%s)\' "', 'hush_two=x")"', 'C=1'], [], 3, 1],
  ['env', ['A="one', '${B:-"', 'hush_two=x"}"', 'C=1'], [], 4, 1],
  ['json', ['{"environmentVariables": [', '{"name": "HUSH_A", "value": "hush"},', '{"name": "HUSH_B", "value": "hush"}', ']}'],
    ['environmentVariables', 'environmentVariables[].name', 'environmentVariables[].value'], 2],
  ['yaml', ['extraEnv:', '  - name: HUSH_A', '    value: hush', '  - name: HUSH_B', '    valueFrom: {ref: hush}'],
    ['extraEnv', 'extraEnv[].name', 'extraEnv[].value', 'extraEnv[].valueFrom', 'extraEnv[].valueFrom.ref'], 2],
  ['toml', ['environment = [', '"HUSH_A",', '"HUSH_B",', ']'], ['environment'], 2],
  // Fourth look: A9, A10 and what it left over.
  ['env', ['A="${B:-x\\}"', 'hush_two=x"}"', 'C=1'], [], 3, 1],
  ['env', ['A=x"${B:-x\\}"', 'hush_two=x"}"', 'C=1'], [], 3, 1],
  ['env', ['A="$(case x in x) echo "', 'hush_two=x";; esac)"', 'C=1'], [], 3, 1],
  ['env', ['CONFIG=', 'hush_user=x', "hush_pw=y' # don't share", 'C=1'], [], 4, 3],
  ['env', ['CONFIG=', 'hush_user=x', 'hush_pw=y" # 5" disk', 'C=1'], [], 4, 3],
  ['env', ['A=x\\ #"', 'hush_two=x" # "', 'C=1'], [], 3, 1],
  ['env', ['A="$["', 'hush_two=1"]"', 'C=1'], [], 3, 1],
];
// </review fixtures>
for (const [format, all, names, left, damagedFrom] of REVIEW) check(format, lines(...all), names, left, damagedFrom);

// The other way round: an ordinary example file gives every name, also the empty ones.
const example = lines('# App', 'APP_NAME=hush', 'APP_URL=http://hush.invalid', '', '# Secrets', 'API_KEY=', 'DB_PASSWORD=', 'PORT=',
  'HOST=hush', 'DEBUG=false', 'TITLE="hush and hush"', 'LOG_LEVEL=info # hush', 'SMTP_HOST=',
  'CALLBACK=https://hush.invalid/back?user=hush&key=hush', 'CONNECTION=Server=hush;Database=hush # \u{1F469}‍\u{1F4BB} hush');
check('env', example, ['APP_NAME', 'APP_URL', 'API_KEY', 'DB_PASSWORD', 'PORT', 'HOST', 'DEBUG', 'TITLE', 'LOG_LEVEL', 'SMTP_HOST',
  'CALLBACK', 'CONNECTION'], 0);
const broken = lines('A=hush', 'CONFIG="', 'hush_user=hush', "hush_motto=it's hush", '"', 'B=hush');
// Many backslash lines, and one very long quoted value, end in time.
check('env', 'A=x\\\n'.repeat(100000), [], 100000, 1);
check('env', `A="${'hush\n'.repeat(100000)}"\n`, ['A'], 0);
// The forms of an env line: each of these is read...
for (const form of ['A=', 'A= # hush', 'export A=hush', 'A=hush # hush', 'A=hush#hush', 'A=$HUSH/hush', 'A=${HUSH}', 'A=${HUSH:-hush/a.b:c@d,e}',
  'A=${H-hush}${H:+hush}${H+}', "A='hush \" ` $( \\ # hush'", "A='hush\nhush=hush\n' # hush", 'A="hush \' \\" \\\\ \\$( \\n $HUSH $ hush"',
  'A="${H:-hush}"  ', 'A="hush\nhush=hush\n" # hush',
  'A=hush # don\'t say "hush"', 'A="hush\\\\ hush"', "A='hush'\t# hush", 'A=hush;hush&hush|hush', 'A=hush # \u{1F3F3}️‍\u{1F308}', '# \u{1F9D1}\u{1F3FD}‍\u{1F4BB}\nA=']) {
  check('env', `${form}\n`, ['A'], 0);
}
// ...and each of these gives no name.
for (const form of [' A=hush', 'A =hush', 'A= hush', 'export  A=hush', 'A=hush hush', 'A=hush"hush"', 'A="hush"hush', "A='hush'\"hush\"",
  'A="hush"# hush', 'A=`hush`', 'A=hush\\ hush', 'A=(hush)', 'A={hush}', 'A=$(hush)', 'A=hush$', 'A=$1', 'A=${H:?hush}', 'A=${H:=hush}', 'A=${H:-hush hush}',
  'A="$(hush)"', 'A="$[1]"', 'A="$((1))"', 'A="hush\\x"', 'A="`hush`"', 'A="${H:-hush$}"', 'A="hush', "A='hush", 'A==hush', 'hush',
  'A=[hush]', 'A=hush<<EOF', 'A=hush # hush‍hush', 'A=hush‍', 'A=<hush','A=hush>', "A='hush\\'", 'A="hush\\\\"', 'A=hush # hush "', "A=hush # hushes' x",
  'A=hush # hush\\', 'A=hush\u00a0', 'A=hush #\u00a0', 'A="hush" \f', 'A=hush\u200b', 'A=hush\ufeff', 'A=hush #\u3000hush']) {
  const got = settingNames(`B=hush\n${form}\n`, 'env');
  assert.deepEqual([got.names, got.left, got.damagedFrom], [[], 2, 2], form);
}
const commented = lines('# it\'s "hush"', 'A=hush # don\'t hush', 'B=\'hush', "hush=hush' # 5\" by 7\" hush", 'C="hush', 'hush=hush" # say \'hush\'', 'D=hush');
check('env', commented, ['A', 'B', 'C', 'D'], 0);
// Every file of the fifth look: comments, line ends, blanks, and what was left over.
for (const all of [
  ['CONFIG=', 'hush_user=x', "# end of hush'", 'C=1'],
  ['CONFIG=', 'hush_user=x', 'hush_c=y # hush"', 'C=1'],
  ['A="hush', 'B="', 'hush_in=y', 'hush_c=z # hush"'],
  ["A='x\\'", "hush_two=y # '", 'C=1'],
  ['A="x\\\\"', 'hush_two=y # "', 'C=1'],
  ['A=x\rhush_two=y', 'C=1'],
  ['A=x\rhush=hush', 'B=2'],
  ['# note\rhush=hush', 'B=2'],
  ['A=x # note\rhush=hush', 'B=2'],
  ['A=x\u00a0#"', 'hush_two=y # "', 'C=1'],
  ['A=x\f#"', 'hush_two=y # "', 'C=1'],
  ['A="x"\u00a0#"', 'hush_two=y # "', 'C=1'],
  ['A=x\u00a0# hush\\', 'hush_two=y', 'C=1'],
  ['A=x\u00a0#"', 'hush=hush', '#"'],
  ['TEXT=', 'hush_user=hush # hush"'],
  ['TEXT=', 'hush_user=hush', '# hush"'],
  ['A=[x,', 'hush_two=y]'],
  ['A=x<<EOF', 'hush_two=y'],
]) {
  assert.deepEqual(settingNames(lines(...all), 'env').names, [], JSON.stringify(all));
}
const hashed = lines('A="hush', '# hush', 'hush_in=hush # hush', 'hush"', 'B=hush');
check('env', hashed, ['A', 'B'], 0);
// A character too many, at every place of an env file.
for (const text of [env, broken, commented, hashed]) {
  for (let i = 0; i <= text.length; i++) {
    for (const extra of ["'", '"', '\\', '\r', '\u00a0', '#']) {
      for (const name of settingNames(text.slice(0, i) + extra + text.slice(i), 'env').names) assert.doesNotMatch(name, LEAK, `${extra} at ${i}: a value came out`);
    }
  }
}

// The same content in all three structured formats gives the same count: every settings list by
// name, and entries with "name" under any other key.
const LISTS = ['environment', 'env', 'extraEnv', 'environmentVariables'];
const entries = [{ name: 'HUSH_A', value: 'hush' }, { name: 'HUSH_B', valueFrom: 'hush' }];
const plain = ['HUSH_C', 'HUSH_D=hush'];
const inline = (e) => `{ ${Object.entries(e).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(', ')} }`;
for (const [key, list, left] of [
  ...LISTS.flatMap((key) => [[key, entries, 2], [key, plain, 2]]),
  ['other', entries, 2], ['other', plain, 1],
]) {
  const each = list.map((e) => JSON.stringify(e));
  const counts = [
    settingNames(`{${JSON.stringify(key)}: [\n${each.join(',\n')}\n]}\n`, 'json'),
    settingNames(`${key}:\n${each.map((e) => `  - ${e.startsWith('{') ? e.replaceAll('":', '": ') : e}`).join('\n')}\n`, 'yaml'),
    settingNames(`${key} = [\n${list.map((e) => (typeof e === 'string' ? JSON.stringify(e) : inline(e))).join(',\n')}\n]\n`, 'toml'),
  // A compose "environment" list in YAML prints NAME=value instead of counting it.
  ].map((r) => r.left + r.names.filter((n) => n.endsWith('.HUSH_D')).length);
  assert.deepEqual(counts, [left, left, left], `${key}: ${each.join(' ')}`);
}
const tables = 'build:\n  args:\n    - HUSH_C\n';
assert.deepEqual([settingNames(tables, 'yaml').left, settingNames('{"build": {"args": [\n"HUSH_C"\n]}}', 'json').left,
  settingNames('[build]\nargs = ["HUSH_C"]\n', 'toml').left], [1, 1, 1]);
// Many uses of one alias are counted in good time.
check('yaml', `a: &a [HUSH=hush]\nb:\n${'  - *a\n'.repeat(20000)}`, ['a', 'b'], 20001);

// Damage everywhere: cut the file off, or drop one character, at every position.
const json = '{"a": "hush", "b": {"c": ["hush", {"d": "hush"}]}, "e": "hush\\"hush"}';
for (const [format, text] of [...Object.entries({ env, json, yaml, toml }), ['env', broken], ['env', example], ['env', commented], ['env', hashed]]) {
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
  assert.match(run(0, file('.env.damaged', 'hush\n')), /0 names; no name is given, line 1 is in doubt: it is not in a plain form\. Put the value in quotes; 1 line left out/);
  const half = run(0, file('half.env', 'A=hush\nB=hush\nhush\nC=hush\n'));
  assert.equal(half.trim(), '# 0 names; no name is given, line 3 is in doubt: it is not in a plain form. Put the value in quotes; 4 lines left out');
  // A value whose end is not certain: no name either.
  const open = run(0, file('open.env', "A=$'hush\nb=hush'\n"));
  assert.equal(open.trim().replaceAll('\r', ''), '# 0 names; no name is given, line 1 is in doubt: it is not in a plain form. Put the value in quotes; 2 lines left out');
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

