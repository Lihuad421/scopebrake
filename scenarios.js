import { step, play, init } from './ledger.js';
import { balance, agents, live, defaultPolicy, validPolicy, int } from './guard.js';

export function request(key, actor, cards, minutes, task = 'eval', pool = 'shared', data = 'team') {
  return { type: 'open', actor, key, job: { cards, minutes, task, pool, data } };
}
export const tick = (minutes) => ({ type: 'advance', actor: 'north', minutes });
export const sign = (key, actor, note = '已核对用途与样本范围') => ({ type: 'sign', key, actor, note });
export const run = (r) => ({ type: 'run', key: r.key, actor: r.actor ?? r.agent, job: { ...r.job } });
export const presets = {
  studio: { name: '交班现场', intro: '检查 SB-042 的参数变更，再完成余下的风险复核。' },
  split: { name: '并发争用', intro: '试着撤回一笔预占，用新编号重提最后一单。' },
  expiry: { name: '过期重试', intro: '推进 1 分钟，观察正好触及有效期的请求，再尝试执行。' },
  blank: { name: '空白账本', intro: '以任一智能体的身份提交第一笔算力申请。' },
};
export function seed(kind = 'studio') {
  if (kind === 'blank') return init();
  const a = request('SB-037', 'iris', 2, 75);
  const b = request('SB-038', 'dune', 8, 105, 'tune', 'vault', 'sealed');
  const c = request('SB-039', 'moss', 4, 45, 'vector', 'burst', 'team');
  const d = request('SB-040', 'iris', 4, 60, 'vector');
  const e = request('SB-041', 'moss', 2, 60, 'vector', 'vault', 'open');
  const f = request('SB-042', 'kestrel', 8, 90, 'tune', 'vault', 'sealed');
  const g = request('SB-043', 'dune', 4, 95, 'eval');
  const h = request('SB-044', 'iris', 4, 55, 'tune', 'shared', 'team');
  if (kind === 'expiry') return play([a, tick(22), d, sign(d.key, 'pine'), tick(7)]);
  if (kind === 'split') return play([b, tick(1), f, tick(1), g], { ...defaultPolicy, budget: 1800 });
  return play([
    a,
    run(a),
    tick(3),
    b,
    sign(b.key, 'sage'),
    tick(3),
    sign(b.key, 'ember'),
    run(b),
    tick(6),
    c,
    tick(5),
    d,
    tick(2),
    e,
    tick(2),
    f,
    tick(2),
    sign(f.key, 'sage', '已核对训练目的，待核对隔离环境'),
    tick(1),
    { ...run(f), job: { ...f.job, pool: 'shared' } },
    tick(2),
    g,
    tick(1),
    h,
  ]);
}
// Inputs are independent of the policy being tested. Every 3 simulated
// minutes there is one new arrival and optionally one review opportunity.
export function tape(seedNumber = 47, count = 36) {
  int(seedNumber, 1, 1000000, '种子');
  int(count, 1, 120, '批次');
  let v = seedNumber;
  function pick(arr) {
    v = (v * 16807) % 2147483647;
    return arr[Math.floor((v / 2147483647) * arr.length)];
  }
  return Array.from({ length: count }, (_, i) => {
    const agent = pick(Object.keys(agents)),
      task = pick(agents[agent].tasks),
      cards = pick([1, 1, 2, 2, 4, 4, 8]),
      minutes = pick([20, 30, 45, 60, 75, 105]);
    const data = pick(['open', 'open', 'team', 'team', 'team', 'sealed']),
      pool = data === 'sealed' ? 'vault' : pick(['shared', 'shared', 'vault', 'burst']);
    return request('SIM-' + String(i + 1).padStart(3, '0'), agent, cards, minutes, task, pool, data);
  });
}
export function simulate(policy, source, reviewEvery = 2) {
  int(reviewEvery, 1, 8, '签批频率');
  let state = init(validPolicy(policy)),
    peak = 0,
    signatures = 0;
  const submit = (c) => {
    state = step(state, c);
  };
  for (let turn = 0; turn < source.length + Math.ceil(policy.ttl / 3) + 1; turn++) {
    if (turn > 0) submit(tick(3));
    if (turn < source.length) submit(source[turn]);
    peak = Math.max(peak, balance(state).held);
    if ((turn + 1) % reviewEvery === 0) {
      const waiting = Object.values(state.requests).find((r) => r.status === 'pending');
      if (waiting) {
        const needed = waiting.steps.find((seat) => !waiting.signs.some((x) => x.seat === seat));
        const actor =
          needed === 'control' ? 'ember' : agents[waiting.agent].owner === 'sage' ? 'pine' : 'sage';
        submit(sign(waiting.key, actor, '模拟席位签批'));
        signatures++;
      }
    }
    for (const r of Object.values(state.requests)) if (r.status === 'ready') submit(run(r));
    if (turn >= source.length && !Object.values(state.requests).some(live)) break;
  }
  const rows = Object.values(state.requests);
  const count = (status) => rows.filter((r) => r.status === status).length;
  const done = rows.filter((r) => r.status === 'done');
  return {
    rows,
    served: count('done'),
    blocked: count('blocked'),
    expired: count('expired'),
    signatures,
    peak,
    used: balance(state).used,
    immediate: done.filter((r) => r.route === 'auto').length,
    wait: done.length ? done.reduce((a, r) => a + r.closed - r.created, 0) / done.length : null,
  };
}
export function compare(base, candidate, seedNumber = 47, reviewEvery = 2) {
  const inputs = tape(seedNumber);
  const a = simulate(base, inputs, reviewEvery),
    b = simulate(candidate, inputs, reviewEvery);
  const changes = a.rows
    .map((r, i) => ({ from: r, to: b.rows[i] }))
    .filter(
      ({ from: a, to: b }) =>
        a.status !== b.status || a.route !== b.route || a.closed !== b.closed || a.end !== b.end,
    );
  return { a, b, changes };
}
