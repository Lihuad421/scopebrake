import {
  agents,
  operators,
  requireThat as must,
  int,
  validPolicy,
  validKey,
  validJob,
  record,
  defaultPolicy,
  same,
  evaluate,
  balance,
  byKey,
  live,
  checkJobDiff,
} from './guard.js';
export const kinds = {
  open: '申请',
  sign: '签批',
  decline: '驳回',
  run: '模拟执行',
  cancel: '撤回',
  publish: '发布策略',
  advance: '推进时钟',
  pause: '全局暂停',
  resume: '解除暂停',
  suspend: '停权',
  enable: '复权',
};
const shape = {
  open: ['key', 'job'],
  run: ['key', 'job'],
  cancel: ['key'],
  sign: ['key', 'note'],
  decline: ['key', 'note'],
  advance: ['minutes'],
  publish: ['policy', 'note'],
  suspend: ['target'],
  enable: ['target'],
  pause: [],
  resume: [],
};
export function validateCommand(c) {
  must(c && byKey(shape, c.type), '未识别的操作');
  record(c, ['type', 'actor', ...shape[c.type]], '操作');
  must(byKey(agents, c.actor) || byKey(operators, c.actor), '操作人无效');
  if ('job' in c) validJob(c.job);
  if ('key' in c) validKey(c.key);
  if ('note' in c)
    must(typeof c.note === 'string' && c.note.trim().length && c.note.length <= 120, '请写 1–120 字的理由');
  if ('target' in c) must(byKey(agents, c.target), '目标无效');
  if ('minutes' in c) int(c.minutes, 1, 1440, '推进分钟');
  if ('policy' in c) validPolicy(c.policy);
  return structuredClone(c);
}
export function init(policy = defaultPolicy) {
  return {
    base: validPolicy(policy),
    policy: validPolicy(policy),
    revision: 1,
    clock: 0,
    disabled: [],
    paused: false,
    requests: {},
    events: [],
  };
}
export const getRequest = (s, key) => (byKey(s.requests, key) ? s.requests[key] : null);
export function canSign(r, actor) {
  const seat = operators[actor]?.seat;
  if (r.status !== 'pending') return 'CLOSED';
  if (agents[r.agent].owner === actor) return 'SELF';
  if (!r.steps.includes(seat)) return 'ROLE';
  if (r.signs.some((x) => x.seat === seat)) return 'SIGNED';
  return null;
}
function reduce(s, c, id) {
  const { type, actor } = c,
    admin = actor === 'north',
    agent = byKey(agents, actor);
  const reject = (code, extra = {}) => ({ ok: false, code, ...extra });
  const ok = (code, extra = {}) => ({ ok: true, code, ...extra });
  const close = (r, status, reason) => {
    r.status = status;
    r.closed = s.clock;
    r.end = reason;
    r.last = id;
  };
  function withdraw(reason, match = () => true) {
    const keys = [];
    for (const r of Object.values(s.requests))
      if (live(r) && match(r)) {
        close(r, reason === 'EXPIRED' ? 'expired' : 'invalidated', reason);
        keys.push(r.key);
      }
    return keys;
  }
  if (['publish', 'pause', 'resume', 'advance', 'suspend', 'enable'].includes(type)) {
    if (!admin) return reject('ROLE');
    switch (type) {
      case 'advance':
        s.clock += c.minutes;
        return ok('TICK', { released: withdraw('EXPIRED', (r) => r.until <= s.clock) });
      case 'pause':
        s.paused = true;
        return ok('STOPPED', { released: withdraw('STOPPED') });
      case 'resume':
        s.paused = false;
        return ok('RESUMED');
      case 'suspend':
        if (!s.disabled.includes(c.target)) s.disabled.push(c.target);
        return ok('REVOKED', { released: withdraw('REVOKED', (r) => r.agent === c.target) });
      case 'enable':
        s.disabled = s.disabled.filter((k) => k !== c.target);
        return ok('ENABLED');
      case 'publish': {
        must(!same(s.policy, c.policy), '策略没有变化');
        must(c.policy.budget >= balance(s).used, '总配额不能低于已入账用量');
        const released = withdraw('REVISED');
        s.policy = { ...c.policy };
        s.revision++;
        return ok('REVISED', { released });
      }
    }
  }
  const r = getRequest(s, c.key);
  if (type === 'open') {
    if (!agent) return reject('ROLE');
    if (r)
      return r.agent === actor && same(r.job, c.job)
        ? ok('RETRY', { original: r.origin })
        : reject('DUPLICATE');
    const decision = evaluate(s, actor, c.job);
    const status = decision.route === 'deny' ? 'blocked' : decision.steps.length ? 'pending' : 'ready';
    s.requests[c.key] = {
      key: c.key,
      agent: actor,
      job: { ...c.job },
      created: s.clock,
      revision: s.revision,
      until: s.clock + s.policy.ttl,
      origin: id,
      last: id,
      status,
      signs: [],
      ...decision,
    };
    if (status === 'blocked') {
      close(s.requests[c.key], status, decision.reasons[0]);
      return reject(decision.reasons[0], { reasons: decision.reasons });
    }
    return ok('RESERVE', { route: decision.route });
  }
  if (!r) return reject('MISSING');
  if (type === 'cancel') {
    if (actor !== r.agent && !admin) return reject('NOT_OWNER');
    if (!live(r)) return reject('CLOSED');
    close(r, 'cancelled', 'RELEASED');
    return ok('RELEASED', { released: [r.key] });
  }
  if (type === 'decline' || type === 'sign') {
    const reason = canSign(r, actor);
    if (reason) return reject(reason);
    if (type === 'decline') {
      close(r, 'rejected', 'DENIED');
      return ok('DENIED', { released: [r.key] });
    }
    r.signs.push({ actor, seat: operators[actor].seat, at: s.clock, note: c.note });
    r.last = id;
    if (r.steps.length === r.signs.length) r.status = 'ready';
    return ok('APPROVED');
  }
  if (type === 'run') {
    if (actor !== r.agent) return reject('NOT_OWNER');
    const diff = checkJobDiff(r.job, c.job);
    if (diff.length) return reject('DRIFT', { diff });
    if (r.status === 'done') return ok('DUP_USE', { original: r.last });
    if (!live(r)) return reject('CLOSED', { reason: r.end });
    if (s.paused || s.disabled.includes(actor) || r.revision !== s.revision || r.until <= s.clock)
      return reject('CLOSED');
    if (r.status !== 'ready' || r.steps.some((seat) => !r.signs.some((x) => x.seat === seat)))
      return reject('WAIT');
    close(r, 'done', 'USED');
    return ok('USED', { charged: r.cost });
  }
  throw Error('不可达操作');
}
export function assertInvariants(s) {
  const b = balance(s);
  must(b.held >= 0 && b.free >= 0 && b.used + b.held + b.free === s.policy.budget, '账目未守恒', 'BROKEN');
  for (const [key, r] of Object.entries(s.requests)) {
    must(r.key === key && r.cost === r.job.cards * r.job.minutes, '任务计量错误', 'BROKEN');
    if (live(r)) {
      must(
        r.until > s.clock && !s.paused && !s.disabled.includes(r.agent) && r.revision === s.revision,
        '出现过期许可',
        'BROKEN',
      );
      must(
        r.route !== 'deny' && (r.steps.length === r.signs.length) === (r.status === 'ready'),
        '许可状态异常',
        'BROKEN',
      );
    }
    const seen = new Set();
    for (const sign of r.signs) {
      must(
        operators[sign.actor].seat === sign.seat &&
          r.steps.includes(sign.seat) &&
          !seen.has(sign.seat) &&
          agents[r.agent].owner !== sign.actor,
        '签批席位冲突',
        'BROKEN',
      );
      seen.add(sign.seat);
    }
    if (r.status === 'done')
      must(r.steps.every((x) => seen.has(x)) && r.closed < r.until, '执行缺少授权', 'BROKEN');
  }
  return b;
}
// A transition is atomic even for invalid commands. Historical event objects
// are append-only. Active rows use copy-on-write, including bulk revocation.
export function step(state, input) {
  const c = validateCommand(input);
  const rows = { ...state.requests };
  for (const [key, r] of Object.entries(rows)) if (live(r)) rows[key] = { ...r, signs: [...r.signs] };
  const s = { ...state, disabled: [...state.disabled], requests: rows, events: [...state.events] };
  const id = s.events.length + 1;
  const result = reduce(s, c, id);
  const event = { id, at: s.clock, revision: s.revision, command: c, result, balance: assertInvariants(s) };
  s.events.push(event);
  return s;
}
export const play = (commands, base) => commands.reduce(step, init(base));
export function archive(s) {
  return { format: 'scopebrake/1', policy: s.base, events: s.events };
}
export function restore(pack) {
  record(pack, ['format', 'policy', 'events'], '档案');
  must(
    pack.format === 'scopebrake/1' && Array.isArray(pack.events) && pack.events.length <= 2500,
    '档案版本错误或超过 2500 个事件',
  );
  let s = init(validPolicy(pack.policy));
  for (const e of pack.events) {
    s = step(s, e?.command);
    must(same(s.events.at(-1), e), '重演结果不一致，事件 #' + s.events.length, 'BROKEN');
  }
  return s;
}
export function impact(s, policy) {
  const p = validPolicy(policy),
    b = balance(s);
  const rows = Object.values(s.requests).filter(live);
  return { allowed: p.budget >= b.used, rows, released: b.held, after: p.budget - b.used };
}
