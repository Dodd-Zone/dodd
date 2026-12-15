// Fixture for migrations.selftest.mjs (not a real migration): an automatic, journaled migration that adds
// a config key with comments kept (ctx.readDoc / ctx.writeDoc, with a backup) and writes one new file.
import fs from 'node:fs';
import path from 'node:path';

export const id = '0901-fixture-config-key';
export const title = 'Fixture: add fixtureKey to the config and write content/fixture-note.md';

const NOTE = 'content/fixture-note.md';

export function detect(ctx) {
  const doc = ctx.readDoc(ctx.configFile());
  const hasKey = doc.get('fixtureKey') === true;
  const hasNote = fs.existsSync(path.join(ctx.ws, NOTE));
  if (hasKey && hasNote) return { needed: false };
  return {
    needed: true,
    plan: `${hasKey ? '' : 'add fixtureKey: true to the config; '}${hasNote ? '' : `write ${NOTE}`}`.replace(/; $/, ''),
    writes: [{ op: 'write', path: ctx.rel(ctx.configFile()) }, { op: 'write', path: NOTE }],
  };
}

export function apply(ctx) {
  const doc = ctx.readDoc(ctx.configFile());
  if (doc.get('fixtureKey') !== true) {
    doc.set('fixtureKey', true);
    ctx.writeDoc(ctx.configFile(), doc);
  }
  const note = path.join(ctx.ws, NOTE);
  if (!fs.existsSync(note)) ctx.writeFile(note, '# Fixture note\n');
  return { changed: [ctx.rel(ctx.configFile()), NOTE] };
}
