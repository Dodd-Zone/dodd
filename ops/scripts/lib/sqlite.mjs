// Open a SQLite file for the maintenance scripts with Node's built-in node:sqlite, so a
// script that moves the core never depends on the core's node_modules: pnpm links them
// with absolute junctions, which point nowhere once the folder is renamed.
let builtin;
async function nodeSqlite() {
  if (builtin) return builtin;
  const silence = process.emitWarning;
  process.emitWarning = (w, ...a) => (String(w).includes('SQLite') ? undefined : silence.call(process, w, ...a));
  try { builtin = (await import('node:sqlite')).DatabaseSync; } finally { process.emitWarning = silence; }
  return builtin;
}

/** { all, get, run, transaction, close } over one file. */
export async function openSqlite(file, { readonly = false } = {}) {
  const db = new (await nodeSqlite())(file, { readOnly: readonly });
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
