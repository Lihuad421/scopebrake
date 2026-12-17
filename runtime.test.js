import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { Vault } from './vault.js';
import { balance } from './guard.js';
import { createDesk } from './service.js';
import { request, run, sign } from './scenarios.js';
import { session } from './bridge.js';
const cwd = fileURLToPath(new URL('.', import.meta.url));
const node = process.execPath;
function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'scopebrake-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 4 }));
  return join(dir, 'desk.sqlite');
}
const req = request('AA-001', 'iris', 2, 60);
const call = (id, method, params = {}) => ({ jsonrpc: '2.0', id, method, params });
const hello = call(1, 'initialize', {
  clientInfo: { name: 'test', version: '1' },
  capabilities: {},
  protocolVersion: '2025-11-25',
});
const ready = { jsonrpc: '2.0', method: 'notifications/initialized' };
const tool = (name, args) => call(3, 'tools/call', { name, arguments: args });
test('two independent writers cannot both commit against the same expected head', (t) => {
  const path = scratch(t),
    a = new Vault(path),
    b = new Vault(path);
  try {
    const before = b.read().head;
    a.send(req, before);
    assert.throws(() => b.send(request('other', 'dune', 1, 9), before), { code: 'STALE' });
    assert.equal(b.read().state.events.length, 1);
    assert.equal(b.send(run(req)).head, a.read().head);
  } finally {
    a.close();
    b.close();
  }
});
test('eight simultaneous processes contend for 4,800 credits without oversubscription', async (t) => {
  const path = scratch(t);
  new Vault(path).close();
  const worker =
    "import {Vault} from './vault.js';const db=new Vault(process.env.SCOPEBRAKE_DB);try{let a=db.send(JSON.parse(process.env.JOB));console.log(a.event.result.code)}finally{db.close()}";
  const jobs = Array.from({ length: 8 }, (_, n) =>
    request('race-' + n, ['iris', 'kestrel', 'moss', 'dune'][n % 4], 10, 100),
  );
  const out = await Promise.all(
    jobs.map((job) =>
      promisify(execFile)(node, ['--input-type=module', '-e', worker], {
        cwd,
        env: { ...process.env, SCOPEBRAKE_DB: path, JOB: JSON.stringify(job) },
      }),
    ),
  );
  assert.equal(out.filter((r) => r.stdout.trim() === 'RESERVE').length, 4);
  assert.equal(out.filter((r) => r.stdout.trim() === 'NO_ROOM').length, 4);
  const db = new Vault(path);
  try {
    const { state } = db.read();
    assert.equal(balance(state).free, 800);
    assert.equal(state.events.length, 8);
  } finally {
    db.close();
  }
});
test('invalid write rolls back. Seeding an existing desk never overwrites data', (t) => {
  const path = scratch(t),
    a = new Vault(path);
  const { head } = a.send(req);
  assert.throws(() => a.send({ ...req, actor: 'unbound' }));
  a.close();
  const b = new Vault(path, true);
  try {
    assert.equal(b.read().head, head);
  } finally {
    b.close();
  }
});
test('stored witness mismatch blocks reads and further writes', (t) => {
  const path = scratch(t),
    a = new Vault(path);
  a.send(req);
  a.close();
  const edit = new DatabaseSync(path);
  edit.exec("UPDATE scope_events_v1 SET witness = 'missing' WHERE id=1");
  edit.close();
  const b = new Vault(path);
  try {
    assert.throws(() => b.read(), { code: 'BROKEN' });
    assert.throws(() => b.send(req), { code: 'BROKEN' });
  } finally {
    b.close();
  }
});
test('a saved external head detects truncated history even when the retained prefix is valid', (t) => {
  const path = scratch(t),
    db = new Vault(path);
  const first = db.send(req).head,
    second = db.send(run(req)).head;
  db.close();
  const edit = new DatabaseSync(path);
  edit.exec('DELETE FROM scope_events_v1 WHERE id=2');
  edit.close();
  const pin = (h) =>
    spawnSync(node, ['inspect.js', '--pin', h], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, SCOPEBRAKE_DB: path },
    }).status;
  assert.equal(pin(first), 0);
  assert.notEqual(pin(second), 0);
});
test('MCP lifecycle, permissions, explicit execution and retry receipts', (t) => {
  const db = new Vault(':memory:');
  t.after(() => db.close());
  const send = session(db, 'iris');
  assert.equal(send(call(0, 'tools/list')).error.code, -32002);
  assert.equal(send(hello).result.protocolVersion, '2025-11-25');
  assert.equal(send(ready), null);
  assert.deepEqual(
    send(call(2, 'tools/list')).result.tools.map((t) => t.name),
    ['quota', 'propose', 'inspect', 'commit_simulation', 'withdraw'],
  );
  assert.equal(send(tool('sign', {})).error.code, -32602);
  const a = { key: req.key, job: req.job };
  assert.ok(send(tool('propose', { ...a, actor: 'north' })).result.isError);
  assert.equal(send(tool('propose', a)).result.structuredContent.status, 'ready');
  assert.equal(send(tool('inspect', { key: req.key })).result.structuredContent.cost, 120);
  assert.equal(send(tool('commit_simulation', a)).result.structuredContent.code, 'USED');
  assert.equal(send(tool('commit_simulation', a)).result.structuredContent.code, 'DUP_USE');
  assert.equal(send(tool('quota', {})).result.structuredContent.used, 120);
  assert.equal(send(call(8, 'ping')).result instanceof Object, true);
});
test('a second MCP client must not inspect another agent’s records or sign for them', (t) => {
  const db = new Vault(':memory:');
  t.after(() => db.close());
  db.send(req);
  const send = session(db, 'moss');
  send(hello);
  send(ready);
  for (const name of ['inspect', 'withdraw']) {
    const result = send(tool(name, { key: req.key })).result;
    assert.ok(result.isError);
    assert.equal(result.structuredContent.job, undefined);
  }
  assert.equal(db.read().state.requests[req.key].status, 'ready');
});
test('real stdio process handles an invalid frame and shares the ledger with the operator', (t) => {
  const path = scratch(t),
    job = request('AI-009', 'iris', 4, 70);
  const lines = [
    '{',
    ...[hello, ready, tool('propose', { key: job.key, job: job.job })].map((x) => JSON.stringify(x)),
  ];
  const proc = spawnSync(node, ['bridge.js'], {
    cwd,
    input: lines.join('\n') + '\n',
    encoding: 'utf8',
    env: { ...process.env, SCOPEBRAKE_DB: path, SCOPEBRAKE_AGENT: 'iris' },
  });
  assert.equal(proc.status, 0);
  const replies = proc.stdout
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x));
  assert.equal(replies.length, 3);
  assert.equal(replies[0].error.code, -32700);
  assert.equal(replies[2].result.structuredContent.status, 'pending');
  const db = new Vault(path);
  try {
    assert.equal(db.send(sign(job.key, 'pine')).state.requests[job.key].status, 'ready');
  } finally {
    db.close();
  }
});
test('desk accepts same-origin commands, rejects stale or cross-origin writes and hides server sources', async (t) => {
  const db = new Vault(':memory:'),
    app = createDesk(db);
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => {
    app.close();
    db.close();
  });
  const url = 'http://127.0.0.1:' + app.address().port;
  const head = (await (await fetch(url + '/api/ledger')).json()).head;
  const write = (origin, command = req) =>
    fetch(url + '/api/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ScopeBrake': 'desk', origin },
      body: JSON.stringify({ head, command }),
    });
  assert.equal((await write('https://example.org')).status, 403);
  assert.equal((await write(url, { ...req, pad: '*'.repeat(9000) })).status, 413);
  assert.equal((await write(url, { ...req, key: '0' })).status, 400);
  assert.equal((await write(url)).status, 200);
  assert.equal((await write(url)).status, 409);
  assert.equal((await fetch(url + '/vault.js')).status, 404);
  assert.equal((await fetch(url + '/api/commands', { method: 'POST' })).status, 415);
  assert.equal(db.read().state.events.length, 1);
});
