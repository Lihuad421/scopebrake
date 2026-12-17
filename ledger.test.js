import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  byKey,
  agents,
  validPolicy,
  defaultPolicy,
  validJob,
  evaluate,
  balance,
  live,
  canonical,
} from './guard.js';
import { init, step, play, restore, archive, impact, assertInvariants } from './ledger.js';
import { presets, seed, request, sign, tick, run, compare, simulate, tape } from './scenarios.js';

const q = request('ka', 'iris', 4, 100);
const big = request('kb', 'kestrel', 8, 90, 'tune', 'vault', 'sealed');
const done = () => play([q, sign('ka', 'pine'), run(q)]);
const latest = (s) => s.events.at(-1).result.code;
const admin = (type) => ({ type, actor: 'north' });
const alter = (changes = {}) => ({
  ...admin('publish'),
  note: '收紧在途额度',
  policy: { ...defaultPolicy, ...changes },
});
const status = (s, key = q.key) => s.requests[key].status;
test('all packs have reproducible projections, original history and stable canonicalization', () => {
  for (const name of Object.keys(presets)) {
    const s = seed(name);
    assert.deepEqual(restore(JSON.parse(JSON.stringify(archive(s)))), s);
    assert.equal(canonical({ a: 1, b: [2, 3] }), canonical({ b: [2, 3], a: 1 }));
  }
});
test('reject extra job parameters, fractional cards, arrays and unknown actors', () => {
  for (const job of [
    { ...q.job, secret: 'x' },
    { ...q.job, cards: 2.1 },
    { ...q.job, minutes: 0 },
    [],
    null,
    { ...q.job, pool: 'constructor' },
  ])
    assert.throws(() => validJob(job));
  assert.throws(() => step(init(), { ...q, actor: 'constructor' }));
  assert.throws(() => step(init(), { ...q, key: '__proto__' }));
  assert.throws(() => step(init(), { ...q, admin: true }));
  assert.throws(() => validPolicy({ ...defaultPolicy, auto: 600 }));
  assert.equal(byKey(agents, '__proto__'), false);
});
test('a legal key equal to an inherited object name never returns that inherited value', () => {
  const s = play([{ ...q, key: 'toString' }]);
  assert.equal(s.requests.toString.cost, 400);
});
test('policy cutoffs are inclusive, except the next unit', () => {
  assert.deepEqual(
    [180, 181, 540, 541, 720].map(
      (minutes) => evaluate(init(), 'iris', { ...q.job, cards: 1, minutes }).route,
    ),
    ['auto', 'single', 'single', 'dual', 'dual'],
  );
  assert.equal(evaluate(init(), 'iris', { ...q.job, cards: 3, minutes: 481 }).route, 'deny');
});
test('restricted jobs require two seats even on one card for one minute', () => {
  const j = { ...big.job, cards: 1, minutes: 1 };
  assert.equal(evaluate(init(), 'kestrel', j).route, 'dual');
  assert.ok(evaluate(init(), 'iris', { ...j, pool: 'burst' }).reasons.length === 3);
  assert.equal(
    evaluate(init(), 'iris', { ...q.job, cards: 1, pool: 'burst', data: 'open' }).route,
    'single',
  );
  assert.equal(
    evaluate(init({ ...defaultPolicy, burst: false }), 'iris', { ...q.job, pool: 'burst', data: 'open' })
      .route,
    'deny',
  );
});
test('owner cannot approve, one signature per seat, wrong actor cannot run', () => {
  const s = play([big]);
  assert.equal(latest(step(s, sign('kb', 'pine'))), 'SELF');
  const first = step(s, sign('kb', 'ember'));
  assert.equal(latest(step(first, sign('kb', 'ember'))), 'SIGNED');
  assert.equal(latest(step(first, run(big))), 'WAIT');
  const second = step(first, sign('kb', 'sage'));
  assert.equal(status(second, 'kb'), 'ready');
  assert.equal(latest(step(second, { ...run(big), actor: 'moss' })), 'NOT_OWNER');
  assert.equal(latest(step(second, run(big))), 'USED');
  assert.equal(s.requests.kb.signs.length, 0);
});
test('equal-cost parameter changes are detected and do not poison the original request', () => {
  const s = play([q, sign('ka', 'pine')]),
    altered = { ...q.job, minutes: 200, cards: 2 };
  const bad = step(s, { ...run(q), job: altered });
  assert.equal(latest(bad), 'DRIFT');
  assert.equal(status(bad), 'ready');
  assert.equal(latest(step(bad, run(q))), 'USED');
  assert.equal(latest(step(s, { ...q, job: altered })), 'DUPLICATE');
});
test('double submit and double execution debit exactly once', () => {
  const s = play([q, q, sign('ka', 'pine'), run(q), run(q), q]);
  assert.equal(s.events[1].result.code, 'RETRY');
  assert.equal(s.events[4].result.code, 'DUP_USE');
  assert.deepEqual(balance(s), { used: 400, held: 0, pending: 0, ready: 0, free: 4400 });
});
test('reservations include pending requests. Cancelling does not resurrect denied keys', () => {
  let s = seed('split');
  assert.equal(status(s, 'SB-043'), 'blocked');
  assert.equal(s.requests['SB-043'].end, 'NO_ROOM');
  const original = s.events.at(-1).command;
  s = step(s, { type: 'cancel', actor: 'north', key: 'SB-038' });
  assert.equal(status(step(s, original), original.key), 'blocked');
  assert.equal(status(step(s, { ...original, key: 'SB-045' }), 'SB-045'), 'pending');
});
test('agent concurrency limit applies until a hold is released', () => {
  const s = play([q, { ...q, key: 'k2' }, { ...q, key: 'k3' }, { ...q, key: 'k4' }]);
  assert.equal(latest(s), 'INFLIGHT');
  assert.equal(balance(s).held, 1200);
});
test('expiry includes the boundary, frees units and does not authorize later execution', () => {
  let s = play([q, sign('ka', 'pine'), tick(29)]);
  assert.equal(latest(step(s, run(q))), 'USED');
  s = step(s, tick(1));
  assert.equal(status(s), 'expired');
  assert.equal(balance(s).held, 0);
  assert.equal(latest(step(s, run(q))), 'CLOSED');
});
test('decline is terminal, requires an eligible reviewer and frees held units', () => {
  const decline = { ...sign('ka', 'pine'), type: 'decline' };
  assert.equal(latest(play([q, { ...decline, actor: 'sage' }])), 'SELF');
  const s = play([q, decline]);
  assert.equal(status(s), 'rejected');
  assert.equal(balance(s).held, 0);
  assert.throws(() => play([q, { ...decline, note: '  ' }]));
});
test('a hard stop fails closed even after a restart and never reverts past use', () => {
  const s = play([
    q,
    sign('ka', 'pine'),
    run(q),
    big,
    admin('pause'),
    { ...big, key: 'cc' },
    admin('resume'),
  ]);
  assert.equal(balance(s).used, 400);
  assert.equal(status(s, 'kb'), 'invalidated');
  assert.equal(status(s, 'cc'), 'blocked');
  assert.equal(status(step(s, { ...big, key: 'dd' }), 'dd'), 'pending');
});
test('per-agent suspension releases only the affected reservations', () => {
  const s = play([q, big, { ...admin('suspend'), target: 'iris' }]);
  assert.equal(status(s), 'invalidated');
  assert.ok(live(s.requests.kb));
  assert.equal(latest(step(s, { ...q, key: 'kl' })), 'SUSPENDED');
  assert.equal(latest(step(s, { ...admin('enable'), target: 'iris' })), 'ENABLED');
});
test('policy preview matches actual invalidations. Version edits cannot erase usage', () => {
  const s = step(done(), big),
    cmd = alter({ auto: 80 }),
    preview = impact(s, cmd.policy);
  const after = step(s, cmd);
  assert.equal(preview.after, balance(after).free);
  assert.equal(preview.released, 720);
  assert.equal(after.revision, 2);
  assert.equal(status(after, 'kb'), 'invalidated');
  assert.throws(() => step(s, alter({ budget: 300, auto: 100, dual: 200, single: 300 })));
  assert.equal(latest(step(s, { ...cmd, actor: 'iris' })), 'ROLE');
  assert.throws(() => step(s, alter()));
});
test('archived balance and result are reproduced, not trusted', () => {
  for (const change of [
    (e) => e.balance.free++,
    (e) => e.id++,
    (e) => (e.result.ok = false),
    (e) => e.at++,
  ]) {
    const pack = structuredClone(archive(done()));
    change(pack.events[0]);
    assert.throws(() => restore(pack));
  }
});
test('same stimulus, same rule, no differences. The 47 fixture exposes distinct costs', () => {
  const p = defaultPolicy;
  assert.deepEqual(compare(p, p).changes, []);
  const { a, b, changes } = compare(p, { ...p, auto: 320, dual: 720 });
  assert.deepEqual([a.served, a.blocked, a.expired, a.signatures], [23, 8, 5, 18]);
  assert.deepEqual([b.served, b.blocked, b.expired, b.signatures], [25, 9, 2, 16]);
  assert.equal(changes.length, 12);
});
test('simulation conservation across 40 generated cohorts and changing review capacity', () => {
  for (let i = 1; i <= 40; i++) {
    const r = simulate({ ...defaultPolicy, ttl: 1 + i }, tape(i, 26), (i % 7) + 1);
    assert.equal(r.served + r.expired + r.blocked, 26);
    assert.ok(r.used <= defaultPolicy.budget);
    assert.ok(r.rows.every((x) => !live(x)));
  }
});
test('randomized interleaving remains replayable through policy, suspension and duplicate commands', () => {
  let s = init(),
    v = 555;
  const pick = (arr) => {
    v = (v * 16807) % 2147483647;
    return arr[v % arr.length];
  };
  const jobs = tape(93, 45);
  for (let i = 0; i < 350; i++) {
    const j = pick(jobs);
    const candidates = [
      j,
      run(j),
      tick(pick([1, 2, 7])),
      sign(j.key, pick(['sage', 'pine', 'ember'])),
      { ...admin('suspend'), target: j.actor },
      { ...admin('enable'), target: j.actor },
      admin('pause'),
      admin('resume'),
      alter({ auto: s.policy.auto === 180 ? 160 : 180 }),
    ];
    s = step(s, pick(candidates));
    assertInvariants(s);
  }
  assert.deepEqual(restore(archive(s)), s);
});
