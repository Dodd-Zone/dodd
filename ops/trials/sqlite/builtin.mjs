// Trial-only adapter for the methods used by content-index and its existing Drizzle adapter.
import { DatabaseSync, backup } from 'node:sqlite';

export default class TrialDatabase {
  constructor(file, { readonly = false } = {}) {
    this.db = new DatabaseSync(file, { readOnly: readonly });
    this.exec('PRAGMA busy_timeout = 5000');
    this.depth = 0;
  }
  close() { this.db.close(); }
  exec(sql) { this.db.exec(sql); }
  pragma(sql) { return this.db.prepare('PRAGMA ' + sql).all(); }
  backup(target, { progress }) { return backup(this.db, target, { rate: 1, progress }); }
  prepare(sql) {
    const stmt = this.db.prepare(sql);
    return {
      run: (...params) => {
        // Content rows use undefined for absent optional frontmatter.
        const row = params[0];
        if (params.length === 1 && row && Object.getPrototypeOf(row) === Object.prototype) {
          return stmt.run(Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value ?? null])));
        }
        return stmt.run(...params);
      },
      get: (...params) => stmt.get(...params),
      all: (...params) => stmt.all(...params),
      raw() {
        stmt.setReturnArrays(true);
        return stmt;
      },
      pluck() {
        stmt.setReturnArrays(true);
        return {
          get: (...params) => stmt.get(...params)?.[0],
          all: (...params) => stmt.all(...params).map(row => row[0]),
        };
      },
    };
  }
  transaction(fn) {
    const wrap = mode => (...args) => {
      const nested = this.depth > 0;
      const savepoint = 'trial_' + this.depth;
      this.exec(nested ? 'SAVEPOINT ' + savepoint : 'BEGIN ' + mode);
      this.depth++;
      try {
        const result = fn(...args);
        this.exec(nested ? 'RELEASE ' + savepoint : 'COMMIT');
        return result;
      } catch (error) {
        if (nested) this.exec('ROLLBACK TO ' + savepoint);
        this.exec(nested ? 'RELEASE ' + savepoint : 'ROLLBACK');
        throw error;
      } finally {
        this.depth--;
      }
    };
    const deferred = wrap('DEFERRED');
    deferred.deferred = deferred;
    deferred.immediate = wrap('IMMEDIATE');
    return deferred;
  }
}
