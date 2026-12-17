/**
 * Local SQLite event store. Each writer verifies the committed prefix under
 * a write lock before evaluating a command. No cached balance can overspend.
 */
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { canonical, defaultPolicy, requireThat as must, same } from './guard.js';
import { step, init } from './ledger.js';
import { seed } from './scenarios.js';

export function databasePath() {
  const base = process.env.LOCALAPPDATA || process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
  return resolve(process.env.SCOPEBRAKE_DB || join(base, 'scopebrake', 'console.sqlite'));
}
export function digest(value) {
  return createHash('sha256').update(canonical(value), 'utf8').digest('hex');
}
export const genesis = digest({ type: 'scopebrake/1', policy: defaultPolicy });
export const link = (before, event) => digest({ before, event });
export class Vault {
  #db;
  #add;
  constructor(path = databasePath(), example = false) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path);
    const db = this.#db;
    try {
      db.exec('PRAGMA busy_timeout = 8000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
      db.exec(
        'CREATE TABLE IF NOT EXISTS scope_events_v1 (id INTEGER PRIMARY KEY, payload TEXT NOT NULL, witness TEXT NOT NULL) STRICT',
      );
      this.#add = db.prepare('INSERT INTO scope_events_v1(id,payload,witness) VALUES(?,?,?)');
      if (example)
        this.#locked(() => {
          let { state, head } = this.read();
          if (state.events.length) return;
          for (const e of seed().events) {
            head = link(head, e);
            this.#add.run(e.id, canonical(e), head);
          }
        });
    } catch (e) {
      db.close();
      throw e;
    }
  }
  #locked(fn) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const response = fn();
      this.#db.exec('COMMIT');
      return response;
    } catch (e) {
      this.#db.exec('ROLLBACK');
      throw e;
    }
  }
  read() {
    const records = this.#db.prepare('SELECT id,payload,witness FROM scope_events_v1 ORDER BY id').all();
    let state = init(),
      head = genesis;
    for (const record of records) {
      const event = JSON.parse(record.payload);
      head = link(head, event);
      must(event.id === record.id && record.witness === head, '日志连续性异常 #' + record.id, 'BROKEN');
      state = step(state, event.command);
      must(same(state.events.at(-1), event), '重放结果不匹配 #' + record.id, 'BROKEN');
    }
    return { state, head };
  }
  send(command, baseHead) {
    return this.#locked(() => {
      const { state, head } = this.read();
      must(baseHead === undefined || baseHead === head, '账本已被其他席位更新，请核对后重试', 'STALE');
      must(state.events.length < 2500, '演示账本达到 2500 条上限，请先导出再切换数据库', 'FULL');
      const next = step(state, command),
        event = next.events.at(-1),
        hash = link(head, event);
      this.#add.run(event.id, canonical(event), hash);
      return { state: next, head: hash, event };
    });
  }
  close() {
    this.#db.close();
  }
}
