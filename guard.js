/**
 * Shared policy evaluator. A request for N accelerators for T minutes
 * costs N*T credits. No wall clock, I/O or authority lives in this module.
 */
export const operators = Object.freeze({
  sage: { name: '林简', seat: 'service', title: '业务负责人' },
  pine: { name: '赵黎', seat: 'service', title: '业务负责人' },
  ember: { name: '吴桐', seat: 'control', title: '风险复核' },
  north: { name: '陈宁', seat: 'admin', title: '平台值班' },
});
export const agents = Object.freeze({
  iris: { name: 'Iris', owner: 'sage', tasks: ['eval', 'vector'], description: '知识评测' },
  kestrel: { name: 'Kestrel', owner: 'pine', tasks: ['eval', 'tune'], description: '模型训练' },
  moss: { name: 'Moss', owner: 'sage', tasks: ['vector', 'eval'], description: '文档处理' },
  dune: { name: 'Dune', owner: 'pine', tasks: ['eval', 'vector', 'tune'], description: '研究管线' },
});
export const pools = { vault: '受控集群', shared: '共享集群', burst: '弹性集群' };
export const classes = { open: '公开样本', team: '内部样本', sealed: '受限样本' };
export const tasks = { eval: '离线评测', vector: '向量构建', tune: '模型微调' };
export const seats = { service: '业务签批', control: '风险复核', admin: '平台值班' };
export const defaultPolicy = Object.freeze({
  budget: 4800,
  auto: 180,
  dual: 540,
  single: 1440,
  ttl: 30,
  concurrent: 3,
  burst: true,
});
export const policyFields = {
  budget: '总配额',
  auto: '自动上限',
  dual: '单签上限',
  single: '单任务上限',
  ttl: '许可有效期',
  concurrent: '每智能体在途数',
  burst: '弹性集群',
};
export const caps = {
  budget: [100, 1000000],
  auto: [0, 50000],
  dual: [0, 50000],
  single: [1, 50000],
  ttl: [1, 240],
  concurrent: [1, 20],
};
export const byKey = (obj, key) => typeof key === 'string' && Object.hasOwn(obj, key);
export function requireThat(ok, message, code = 'INVALID') {
  if (!ok) throw Object.assign(new Error(message), { code });
}
export function record(obj, keys, label = '对象') {
  requireThat(
    obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      [Object.prototype, null].includes(Object.getPrototypeOf(obj)),
    label + '格式不正确',
  );
  requireThat(
    keys.every((k) => Object.hasOwn(obj, k)) && Object.keys(obj).length === keys.length,
    label + '字段缺失或多余',
  );
}
export const int = (x, min, max, label) =>
  requireThat(Number.isSafeInteger(x) && x >= min && x <= max, `${label}须为 ${min}–${max} 的整数`);
export function validPolicy(p) {
  record(p, Object.keys(defaultPolicy), '策略');
  for (const [k, range] of Object.entries(caps)) int(p[k], ...range, policyFields[k]);
  requireThat(typeof p.burst === 'boolean', '弹性集群开关必须为布尔值');
  requireThat(
    p.auto <= p.dual && p.dual <= p.single && p.single <= p.budget,
    '请保持 自动上限 ≤ 单签上限 ≤ 单任务上限 ≤ 总配额',
  );
  return { ...p };
}
export function validKey(key) {
  requireThat(
    typeof key === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{1,39}$/.test(key),
    '请求编号为 2–40 位字母、数字、下划线或短横线，以字母或数字开头',
  );
}
export function validJob(job) {
  record(job, ['task', 'pool', 'data', 'cards', 'minutes'], '任务');
  requireThat(
    byKey(tasks, job.task) && byKey(pools, job.pool) && byKey(classes, job.data),
    '任务、集群或数据等级无效',
  );
  int(job.cards, 1, 16, 'GPU 数');
  int(job.minutes, 1, 720, '时长');
  return { ...job };
}
export function canonical(x) {
  if (Array.isArray(x)) return '[' + x.map(canonical).join(',') + ']';
  if (x !== null && typeof x === 'object')
    return (
      '{' +
      Object.keys(x)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical(x[k]))
        .join(',') +
      '}'
    );
  return JSON.stringify(x);
}
export const same = (a, b) => canonical(a) === canonical(b);
export const live = (r) => r.status === 'pending' || r.status === 'ready';
export function balance(s) {
  let held = 0,
    used = 0,
    pending = 0,
    ready = 0;
  for (const r of Object.values(s.requests)) {
    if (r.status === 'done') used += r.cost;
    if (live(r)) {
      held += r.cost;
      if (r.status === 'pending') pending++;
      else ready++;
    }
  }
  return { held, used, ready, pending, free: s.policy.budget - held - used };
}
export function evaluate(s, agent, job) {
  requireThat(byKey(agents, agent), '智能体不存在');
  validJob(job);
  const cost = job.cards * job.minutes,
    p = s.policy,
    active = Object.values(s.requests).filter((r) => r.agent === agent && live(r)).length;
  const { free } = balance(s),
    reasons = [];
  if (s.paused) reasons.push('PAUSE');
  if (s.disabled.includes(agent)) reasons.push('SUSPENDED');
  if (!agents[agent].tasks.includes(job.task)) reasons.push('CAPABILITY');
  if (job.data === 'sealed' && job.pool !== 'vault') reasons.push('CONFINEMENT');
  if (job.pool === 'burst' && (job.data !== 'open' || !p.burst)) reasons.push('EGRESS');
  if (cost > p.single) reasons.push('JOB_CAP');
  if (active >= p.concurrent) reasons.push('INFLIGHT');
  if (cost > free) reasons.push('NO_ROOM');
  const two = cost > p.dual || job.data === 'sealed';
  const steps = two
    ? ['service', 'control']
    : cost > p.auto || job.pool === 'burst' || job.task === 'tune'
      ? ['service']
      : [];
  return {
    cost,
    active,
    free,
    reasons,
    steps,
    route: reasons.length ? 'deny' : two ? 'dual' : steps.length ? 'single' : 'auto',
  };
}
export const routeName = { deny: '拒绝', dual: '双签', single: '单签', auto: '自动' };
export const statusName = {
  pending: '待签批',
  ready: '可执行',
  done: '已入账',
  blocked: '已拦截',
  rejected: '已驳回',
  cancelled: '已撤回',
  expired: '已到期',
  invalidated: '已失效',
};
export const reasonName = {
  PAUSE: '全局暂停',
  SUSPENDED: '智能体已停权',
  CAPABILITY: '超出任务权限',
  CONFINEMENT: '受限数据仅限受控集群',
  EGRESS: '弹性集群未放行或样本非公开',
  JOB_CAP: '超过单任务上限',
  INFLIGHT: '在途任务已满',
  NO_ROOM: '可用配额不足',
  DUPLICATE: '编号已使用且参数不同',
  RETRY: '幂等重试，沿用原记录',
  RESERVE: '预占成功',
  WAIT: '签批尚未完成',
  APPROVED: '签批通过',
  DRIFT: '参数与原申请不一致',
  NOT_OWNER: '智能体不匹配',
  EXPIRED: '已到期，预占释放',
  DENIED: '人工驳回',
  USED: '模拟执行成功',
  CLOSED: '请求已结束',
  RELEASED: '主动撤回',
  STOPPED: '全部在途许可作废',
  RESUMED: '已恢复，旧许可保持失效',
  REVISED: '策略已发布，旧许可作废',
  REVOKED: '智能体停权',
  ENABLED: '已恢复智能体',
  TICK: '推进沙盒时钟',
  SELF: '申请责任人不可签批',
  ROLE: '当前角色无权处理',
  SIGNED: '该席位已签批',
  MISSING: '未找到请求',
  DUP_USE: '已入账，未重复扣减',
};
export const desc = (code) => reasonName[code] ?? code;
export const jobName = (j) => tasks[j.task] + ' · ' + pools[j.pool] + ' · ' + classes[j.data];
export const operatorName = (a) =>
  byKey(operators, a) ? operators[a].name : byKey(agents, a) ? agents[a].name : a;
export function checkJobDiff(before, after) {
  validJob(after);
  return Object.keys(before).filter((k) => before[k] !== after[k]);
}
