// The workspace config's moduleRoots, written by `dodd setup` and `dodd packs install`. A file of its
// own, with few imports: packs.mjs also runs as `packs.mjs check` inside an update.
import fs from 'node:fs';
import path from 'node:path';
import { yamlLib } from './migrations.mjs';

/**
 * Add `entry` to moduleRoots, keeping the file's comments, its rights and, for a link, the link.
 * False when it is listed already. A thrown error has `failed`: 'read', 'written', or 'form' for
 * a file that is left alone because it cannot be changed without losing something.
 */
export function addModuleRoot(core, ws, entry) {
  const file = path.join(ws, 'dodd.config.yaml');
  let failed = 'read';
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const { parseDocument, isScalar, isSeq } = yamlLib(core);
    const doc = parseDocument(raw);
    if (doc.errors.length) throw new Error(`${file} is not valid YAML`);
    const listed = doc.toJS()?.moduleRoots;
    if (Array.isArray(listed) && listed.includes(entry)) return false;
    const node = doc.get('moduleRoots', true);
    // Only a list of its own, or no value at all: a text or a list shared by an anchor stays as it is.
    const empty = node === undefined || (isScalar(node) && node.value === null && !node.anchor);
    if (!empty && !(isSeq(node) && !node.anchor)) throw formError();
    if (empty) {
      const list = doc.createNode([entry]);
      // What stands under an empty key, such as switched-off entries, goes with the new list.
      if (node) Object.assign(list, { commentBefore: node.commentBefore, comment: node.comment });
      doc.set('moduleRoots', list);
    } else doc.addIn(['moduleRoots'], entry);
    doc.get('moduleRoots').flow = false;
    // A file with CRLF line ends keeps them.
    const text = raw.includes('\r\n') ? doc.toString().replace(/\r?\n/g, '\r\n') : doc.toString();
    if (losesComment(raw, text)) throw formError();
    failed = 'written';
    // The real file: a link stays a link, also a relative one below a folder that is a link.
    replaceFile(fs.realpathSync(file), text);
    return true;
  } catch (e) {
    e.failed ??= failed;
    throw e;
  }
}

const formError = () => Object.assign(new Error('this form of moduleRoots cannot be changed'), { failed: 'form' });

/** Whether a comment of the old text is missing from the new one. */
function losesComment(before, after) {
  const comments = before.split(/\r?\n/).map((l) => /(?:^|\s)(#.*?)\s*$/.exec(l)?.[1]).filter(Boolean);
  let rest = after;
  for (const c of comments.sort((a, b) => b.length - a.length)) {
    const at = rest.indexOf(c);
    if (at < 0) return true;
    rest = rest.slice(0, at) + rest.slice(at + c.length);
  }
  return false;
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
