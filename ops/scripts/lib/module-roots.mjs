// The workspace config's moduleRoots, written by `dodd setup` and `dodd packs install`. A file of its
// own, with few imports: packs.mjs also runs as `packs.mjs check` inside an update.
import fs from 'node:fs';
import path from 'node:path';
import { resolveWriteTarget } from './codex-toml.mjs';
import { yamlLib } from './migrations.mjs';

/**
 * Add `entry` to moduleRoots, keeping the file's comments, its rights and, for a link, the link.
 * False when it is listed already. A thrown error has `failed`: 'read' or 'written'.
 */
export function addModuleRoot(core, ws, entry) {
  const file = path.join(ws, 'dodd.config.yaml');
  let failed = 'read';
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const doc = yamlLib(core).parseDocument(raw);
    if (doc.errors.length) throw new Error(`${file} is not valid YAML`);
    const roots = doc.get('moduleRoots');
    if (roots?.items?.some((i) => (i.value ?? i) === entry)) return false;
    // No key, or a key with nothing under it: a new list.
    if (roots === undefined || roots === null) doc.set('moduleRoots', doc.createNode([entry]));
    else doc.addIn(['moduleRoots'], entry);
    doc.get('moduleRoots').flow = false;
    // A file with CRLF line ends keeps them.
    const text = raw.includes('\r\n') ? doc.toString().replace(/\r?\n/g, '\r\n') : doc.toString();
    failed = 'written';
    replaceFile(resolveWriteTarget(file), text);
    return true;
  } catch (e) {
    e.failed = failed;
    throw e;
  }
}

/** Atomic, with the old file's rights. */
function replaceFile(target, text) {
  const mode = fs.statSync(target).mode & 0o777;
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, text, { mode });
    fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, target);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}
