// Open a SQLite file for the maintenance scripts. Prefers Node's built-in
// node:sqlite (Node 22.13+), so a script that moves the core never depends on
// the core's node_modules: pnpm links them with absolute junctions, which point
// nowhere once the folder is renamed. Falls back to the core's better-sqlite3
// on an older Node.
import path from 'node:path';
import { createRequire } from 'node:module';

let builtin;
async function nodeSqlite() {
  if (builtin !== undefined) return builtin;
  try {
    const silence = process.emitWarning;
    process.emitWarning = (w, ...a) => (String(w).includes('SQLite') ? undefined : silence.call(process, w, ...a));
    builtin = (await import('node:sqlite')).DatabaseSync;
    process.emitWarning = silence;
  } catch {
    builtin = null;
  }
  return builtin;
}

/** { all, get, run, transaction, close } over one file. `core` is the core
 *  checkout, used only for the better-sqlite3 fallback. */
export async function openSqlite(file, { readonly = false, core } = {}) {
  const DatabaseSync = await nodeSqlite();
  if (DatabaseSync) {
    const db = new DatabaseSync(file, { readOnly: readonly });
    return {
      all: (sql, ...p) => db.prepare(sql).all(...p),
      get: (sql, ...p) => db.prepare(sql).get(...p),
      run: (sql, ...p) => db.prepare(sql).run(...p),
      transaction(fn) {
        db.exec('BEGIN');
        try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      },
      close: () => db.close(),
    };
  }
  const Database = createRequire(path.join(core, 'packages', 'run-state', 'package.json'))('better-sqlite3');
  const db = new Database(file, { readonly });
  return {
    all: (sql, ...p) => db.prepare(sql).all(...p),
    get: (sql, ...p) => db.prepare(sql).get(...p),
    run: (sql, ...p) => db.prepare(sql).run(...p),
    transaction: (fn) => db.transaction(fn)(),
    close: () => db.close(),
  };
}
