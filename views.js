import {
  balance,
  byKey,
  operatorName,
  agents,
  operators,
  tasks,
  pools,
  classes,
  live,
  routeName,
  statusName,
  seats,
  desc,
  caps,
  policyFields,
  same,
} from './guard.js';
import { getRequest, canSign, impact, kinds } from './ledger.js';
import { presets, compare } from './scenarios.js';
const paths = {
  inbox: 'M3 14l3-9h12l3 9v5H3z M3 14h5l2 3h4l2-3h5',
  shield: 'M12 3l8 3v6q0 5-8 9-8-4-8-9V6z M9 12l2 2 4-4',
  book: 'M6 3h13v18H6q-3 0-3-3V6q0-3 3-3z M7 3v18 M11 9h5 M11 13h4',
  chart: 'M4 20V8m5 12V4m5 16v-6m5 6V9',
  add: 'M5 12h14M12 5v14',
  clock: 'M12 3a9 9 0 1 0 .01 0M12 7v5l4 2',
  up: 'M4 15v5h16v-5M12 16V3M7 8l5-5 5 5',
  down: 'M4 15v5h16v-5M12 3v13M7 11l5 5 5-5',
  close: 'M5 5l14 14M5 19L19 5',
  alert: 'M12 3L2 20h20z M12 9v5m0 3v.1',
  search: 'M10 3a7 7 0 1 0 .1 0 M15 15l6 6',
  agent: 'M3 6h18v14H3z M12 6V2 M8 12v2m8-2v2M1 10v5M23 10v5',
  help: 'M12 3a9 9 0 1 0 .1 0M9 9a3 3 0 1 1 4 3q-1 .5-1 2m0 3v.1',
  arrow: 'M4 12h15m-6-6l6 6-6 6',
  refresh: 'M5 8a8 8 0 1 1-1 7M4 3v6h6',
  box: 'M4 7l8-4 8 4v10l-8 4-8-4z M4 7l8 4 8-4M12 11v10',
  layers: 'M2 7l10-5 10 5-10 5z M2 12l10 5 10-5M2 17l10 5 10-5',
  play: 'M6 4v16l13-8z',
  check: 'M4 12l5 5 11-11',
  bars: 'M3 6h18M3 12h18M3 18h18',
  toggle: 'M8 6h8a6 6 0 1 1 0 12H8A6 6 0 1 1 8 6M9 10v4',
};
export const ico = (id, size = 17) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[id]}"/></svg>`;
export const h = (x) =>
  String(x ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
export const n = (x) => x.toLocaleString('en-US');
export const clock = (x) =>
  `${x >= 900 ? 'D+' + Math.floor((540 + x) / 1440) + ' ' : ''}${String((9 + Math.floor(x / 60)) % 24).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
export const button = (doit, text, cls = '', more = '') =>
  `<button type="button" class="${cls}" data-do="${doit}" ${more}>${text}</button>`;
const val = (x) => `data-val="${h(x)}"`;
export const select = (name, label, opts, cur) =>
  `<label>${label}<select name="${name}">${Object.entries(opts)
    .map(
      ([k, v]) =>
        `<option value="${h(k)}" ${String(cur) === k ? 'selected' : ''}>${h(v.name || v)}</option>`,
    )
    .join('')}</select></label>`;
const input = (key, label, value, [min, max]) =>
  `<label>${label}<input type="number" name="${key}" value="${value}" required min="${min}" max="${max}" step="1"></label>`;
const tag = (r) => `<span class="tag ${r.status}"><i></i>${statusName[r.status]}</span>`;
const num = (x) => `<span class="mono">${n(x)}</span>`;
const none = (text) => `<div class="empty">${ico('inbox', 26)}<p>${text}</p></div>`;
const avatar = (agent) => `<b class="avatar ${agent}">${operatorName(agent)[0]}</b>`;
const menu = {
  inbox: ['inbox', '授权队列'],
  policy: ['shield', '策略实验室'],
  agents: ['agent', '智能体'],
  log: ['book', '审计记录'],
};
const badge = (value, kind = '') => `<span class="pill ${kind}">${value}</span>`;
export function layout(s, ui) {
  const b = balance(s);
  const section = menu[ui.page][1];
  return `<header class="nav"><div class="wrap flex">
 <div class="brand"><img src="./logo.svg" alt="" width="32" height="32">行止 <strong>ScopeBrake</strong></div>
 <nav aria-label="工作区">${Object.entries(menu)
   .map(([k, [icon, title]]) =>
     button(
       'page',
       ico(icon) + title + (k === 'inbox' && b.pending ? `<em>${b.pending}</em>` : ''),
       'navbtn',
       val(k) + (ui.page === k ? ' aria-current="page"' : ''),
     ),
   )
   .join('')}</nav>
 <div class="end flex">${button('switch', ico('layers') + (ui.remote ? '共享账本' : ui.scenario === 'imported' ? '导入的副本' : presets[ui.scenario]?.name || '本地会话'), 'ghost')}${button('help', ico('help', 20), 'ghost', 'aria-label="使用说明"')}</div>
 </div></header>
 <main class="wrap" id="main" tabindex="-1">
 <div class="top flex"><div><small class="crumb">${ui.remote ? 'SQLite 本机协作' : '浏览器沙盒'}　/　智能体算力治理　/　P${s.revision}</small><h1>${section} ${badge(s.paused ? '已暂停' : '模拟环境', s.paused ? 'red' : '')}</h1></div>
 <div class="end flex tools"><span class="time">${ico('clock')} <b>${clock(s.clock)}</b></span>
 ${button('tick', '+5 分钟', '', 'data-val="5"')}${button('more', '更多')}${button('new', ico('add') + '新申请', 'primary')}</div></div>
 ${s.paused ? `<div class="banner danger">${ico('alert')} 全局暂停中。新任务将被拦截，历史许可已撤销。${button('stop', '恢复受理')}</div>` : ''}
 ${ui.page === 'inbox' ? dashboard(s, ui) : ui.page === 'agents' ? team(s) : ui.page === 'policy' ? lab(s, ui) : audit(s, ui)}
 <footer><span>ScopeBrake 1.0　·　虚构任务，时钟手动推进。不会调用真实集群。</span><span>${ui.remote ? button('refresh', '重新读取 SQLite', 'text') : '仅保存在当前标签页'}　 <a href="https://github.com/Lihuad421/scopebrake" target="_blank" rel="noopener">GitHub ↗</a></span></footer></main>`;
}
function trend(events, field) {
  const raw = [0, ...events.map((e) => e.balance[field])].slice(-46);
  const peak = Math.max(...raw, 1);
  const line = raw
    .map(
      (v, i) =>
        `${((i * 100) / Math.max(1, raw.length - 1)).toFixed(1)},${(27 - (24 * v) / peak).toFixed(1)}`,
    )
    .join(' ');
  return `<svg class="spark" role="img" aria-label="最近 ${raw.length - 1} 次操作的趋势，最高 ${peak}" viewBox="0 0 100 30" preserveAspectRatio="none"><polygon points="0,30 ${line} 100,30" fill="currentColor" opacity=".09"/><polyline points="${line}" fill="none" stroke-width="1.9" stroke="currentColor" stroke-linejoin="round"/></svg>`;
}
function numbers(s, ui) {
  const b = balance(s),
    budget = s.policy.budget;
  return `<section class="numbers" aria-label="配额概览">
 <div class="box budget"><div class="flex"><span>剩余配额</span><small class="end">GPU · min</small></div>
 <div class="big">${n(b.free)} <small>/ ${n(budget)}</small></div>
 <div class="meter"><i style="width:${(b.used / budget) * 100}%"></i><i style="width:${(b.held / budget) * 100}%"></i></div>
 <div class="legend"><span>已入账 ${num(b.used)}</span><span>预占 ${num(b.held)}</span></div></div>
 ${[
   ['pending', '待签批', '需要人工处理'],
   ['ready', '可执行', '等待原参数回传'],
   ['held', '预占额度', '尚未入账 · GPU 分钟'],
 ]
   .map(([k, label, sub]) =>
     button(
       'filter',
       `<div>${label}</div><div class="flex"><span class="big">${n(b[k])}</span>${trend(s.events, k)}</div><small>${sub} ↗</small>`,
       'box metric ' + k,
       val(k === 'held' ? 'live' : k),
     ),
   )
   .join('')}
 </section>`;
}
const filters = {
  all: '全部',
  pending: '待签批',
  ready: '可执行',
  live: '在途',
  issues: '异常',
  done: '已入账',
};
function dashboard(s, ui) {
  const rows = Object.values(s.requests).reverse();
  const focus = getRequest(s, ui.focus);
  return `${numbers(s, ui)}
 <div class="cols"><section class="box list"><div class="flex padded"><h2>任务请求 <small>${rows.length}</small></h2><label class="search end">${ico('search')}<input placeholder="编号 / 智能体" id="query" value="${h(ui.query)}" aria-label="查找请求"></label></div>
 <div class="tabs" role="group" aria-label="筛选请求">${Object.entries(filters)
   .map(([k, label]) => button('filter', label, 'tab', val(k) + ` aria-pressed="${ui.filter === k}"`))
   .join('')}</div>
 <div id="rows">${requestRows(s, ui)}</div></section>
 <section class="box detail" id="card" aria-label="请求详情">${focus ? detail(s, focus) : none('选择一条请求，或点击「新申请」。')}</section></div>`;
}
export function filtered(s, ui) {
  return Object.values(s.requests)
    .reverse()
    .filter(
      (r) =>
        (ui.filter === 'all' ||
          ui.filter === r.status ||
          (ui.filter === 'live' && live(r)) ||
          (ui.filter === 'issues' &&
            ['invalidated', 'blocked', 'expired', 'rejected'].includes(r.status))) &&
        (r.key + ' ' + r.agent + ' ' + agents[r.agent].description)
          .toLowerCase()
          .includes(ui.query.trim().toLowerCase()),
    );
}
export function requestRows(s, ui) {
  const rows = filtered(s, ui);
  if (!rows.length)
    return (
      none('没有符合条件的任务') +
      `<div class="center">${button('filter', '显示全部', 'text', val('all'))}</div>`
    );
  return `<div class="rhead"><span>申请 / 时间</span><span>智能体 · 任务</span><span>GPU 分钟</span><span>状态</span></div><div class="rowBody">${rows.map((r) => button('pick', `<span><strong class="mono">${h(r.key)}</strong><small>${clock(r.created)}</small></span><span class="flex">${avatar(r.agent)}<span>${agents[r.agent].name}<small>${tasks[r.job.task]}</small></span></span><b class="mono">${n(r.cost)}</b>${tag(r)}`, 'rline', val(r.key) + ` aria-pressed="${ui.focus === r.key}"`)).join('')}</div>`;
}
export function detail(s, r) {
  const entries = s.events.filter((e) => e.command.key === r.key || e.result.released?.includes(r.key));
  const drift = entries.filter((e) => e.result.code === 'DRIFT').at(-1);
  const needed = r.steps.filter((seat) => !r.signs.some((sig) => sig.seat === seat));
  const who = Object.keys(operators).filter((actor) => !canSign(r, actor));
  const info = [
    ['智能体', agents[r.agent].name + ' / ' + operatorName(agents[r.agent].owner)],
    ['任务类型', tasks[r.job.task]],
    ['数据等级', classes[r.job.data]],
    ['计算环境', pools[r.job.pool]],
    ['申请资源', r.job.cards + ' GPU × ' + r.job.minutes + ' 分'],
    ['到期时间', r.status === 'blocked' ? '未发放' : clock(r.until)],
  ];
  return `<div class="flex"><h2 class="mono">${h(r.key)}</h2>${tag(r)}<small class="end">策略 P${r.revision}</small></div>
 ${drift ? `<div class="banner amber"><b>${ico('alert', 15)} 执行参数变更已拦截</b><p>${h(difference(r.job, drift.command.job))}。历史尝试未扣减配额。</p></div>` : ''}
 ${r.reasons.length ? `<div class="banner danger">${r.reasons.map(desc).join(' · ')}</div>` : ''}
 <dl class="facts">${info.map(([k, v]) => `<div><dt>${k}</dt><dd>${h(v)}</dd></div>`).join('')}</dl>
 <div class="pay flex"><span>${r.status === 'done' ? '实际入账' : live(r) ? '当前预占' : '申请用量'}</span><strong class="end">${n(r.cost)} <small>GPU 分钟</small></strong></div>
 <h3>${routeName[r.route]}路径</h3>
 <div class="steps">${
   r.route === 'deny'
     ? `<p>申请时可用 ${n(r.free)}，未预占配额。</p>`
     : (r.steps.length
         ? r.steps
             .map((seat) => {
               const sign = r.signs.find((x) => x.seat === seat);
               return `<div class="flex"><i class="dot ${sign ? 'yes' : ''}">${sign ? ico('check', 13) : ''}</i>${seats[seat]}<span class="end">${sign ? operatorName(sign.actor) + ' · ' + clock(sign.at) : live(r) ? '待处理' : '未完成'}</span></div>`;
             })
             .join('')
         : '<div>无需人工签批，仍需核对执行参数。</div>') +
       `<div class="flex"><i class="dot ${r.status === 'done' ? 'yes' : ''}">${r.status === 'done' ? ico('check', 13) : ''}</i>模拟入账<span class="end">${r.end ? desc(r.end) : needed.length ? '待签齐' : '等待执行'}</span></div>`
 }</div>
 ${
   r.status === 'pending'
     ? `<form id="review"><div class="formpair">${select('actor', '模拟签批席位', Object.fromEntries(who.map((k) => [k, operatorName(k) + ' · ' + seats[operators[k].seat]])), who[0])}<label>处理意见<input name="note" required maxlength="120" value="已核对原始参数"></label></div>
 <div class="action"><button class="primary" type="submit" name="type" value="sign">${ico('check')}签批通过</button><button type="submit" name="type" value="decline">驳回</button></div></form>`
     : ''
 }
 <div class="action">${r.status === 'ready' || r.status === 'done' ? button('run', ico('play') + (r.status === 'done' ? '重放回执' : '按原参数执行'), 'primary') : ''}
 ${live(r) ? button('drift', '试改参数') + button('cancel', '撤回', 'text') : ''}${!live(r) ? button('copy', '复制成新申请') : ''}${button('trace', '查记录 ↗', 'text')}</div>`;
}
const readable = (k, v) => ({ pool: pools, task: tasks, data: classes })[k]?.[v] ?? v;
function difference(a, b) {
  return Object.keys(a)
    .filter((k) => a[k] !== b[k])
    .map(
      (k) =>
        ({ pool: '目标', data: '样本', task: '任务', cards: '卡数', minutes: '时长' })[k] +
        ' ' +
        readable(k, a[k]) +
        ' → ' +
        readable(k, b[k]),
    )
    .join('，');
}
export function labReport(s, ui) {
  const { candidate: p, cycle, seedNumber } = ui;
  const { a, b, changes } = compare(s.policy, p, seedNumber, cycle);
  const impactNow = impact(s, p);
  const losses = changes.filter((d) => d.from.status === 'done' && d.to.status !== 'done');
  const gains = changes.filter((d) => d.from.status !== 'done' && d.to.status === 'done');
  const pairs = [
    ['完成', 'served', '笔'],
    ['签批', 'signatures', '次'],
    ['到期', 'expired', '笔'],
    ['拦截', 'blocked', '笔'],
    ['峰值预占', 'peak', ''],
    ['总入账', 'used', ''],
    ['完成单平均等待', 'wait', '分'],
  ];
  const max = (k) => Math.max(a[k] || 0, b[k] || 0, 1);
  const f = (v) => (v === null ? '—' : n(Math.round(v * 10) / 10));
  return `<div class="flex"><h2>同源回放</h2>${badge('36 笔申请')}<small class="end">基线 P${s.revision}　/　候选</small></div>
 <p class="muted">每 3 分钟来一单，每 ${cycle * 3} 分钟处理一次最早到达的待签席位。签齐立即执行。两组从零开始，均不改变当前账本。</p>
 <div class="tally"><div class="flex"><span>指标</span><span>基线</span><span>候选</span><span>变化</span></div>
 ${pairs
   .map(
     ([label, k, unit]) => `<div><span>${label}<small> ${unit}</small></span>
 <span>${f(a[k])}</span><span>${f(b[k])}</span><b>${a[k] === null || b[k] === null ? '—' : (b[k] > a[k] ? '+' : '') + f(b[k] - a[k])}</b><div class="twin"><i style="width:${((a[k] || 0) / max(k)) * 100}%"></i><i style="width:${((b[k] || 0) / max(k)) * 100}%"></i></div></div>`,
   )
   .join('')}</div>
 <div class="banner ${losses.length ? 'amber' : ''}"><b>完成名单变化</b><p>新增完成 ${gains.length} 笔，原本能完成但现在失败 ${losses.length} 笔。</p>${losses.map(({ to: r }) => `<p><strong class="mono">${r.key}</strong> · ${operatorName(r.agent)} · ${n(r.cost)} GPU 分钟 · ${desc(r.end)}</p>`).join('')}</div>
 <details><summary>逐笔差异 · ${changes.length} 笔</summary>
 ${changes.map(({ from: a, to: b }) => `<p><b class="mono">${a.key}</b>　${a.cost} GPU 分钟　${routeName[a.route]} / ${statusName[a.status]} ${clock(a.closed)} → ${routeName[b.route]} / ${statusName[b.status]} ${clock(b.closed)}</p>`).join('') || '<p>两组一致</p>'}</details>
 <div class="banner ${impactNow.allowed ? 'amber' : 'danger'}"><b>发布前核对</b><p>${!impactNow.allowed ? '新配额小于已入账用量。禁止发布。' : same(s.policy, p) ? '与当前策略相同。' : `发布将撤销全部 ${impactNow.rows.length} 笔在途许可，释放 ${n(impactNow.released)} GPU 分钟。已入账用量不变。发布后可用 ${n(impactNow.after)}。`}</p></div>
 <div class="action">${button('publish', '发布候选策略', 'primary', same(s.policy, p) || !impactNow.allowed ? 'disabled' : '')}${button('exportLab', ico('down') + '导出对照')}</div>`;
}
function lab(s, ui) {
  const p = ui.candidate;
  return `<div class="cols lab"><form class="box padded" id="lab">
 <div class="flex"><h2>策略草案</h2>${button('base', '还原当前策略', 'text end')}</div>
 <p class="muted">配额与任务用量按 GPU 分钟计。改动阈值后请重新回放。</p>
 <div class="formpair">${Object.keys(caps)
   .map((k) =>
     input(
       k,
       policyFields[k] + (k === 'ttl' ? '（分钟）' : '') + ' · 当前 ' + n(s.policy[k]),
       p[k],
       caps[k],
     ),
   )
   .join('')}</div>
 <label class="checkbox"><input type="checkbox" name="burst" ${p.burst ? 'checked' : ''}>允许公开样本使用弹性集群（至少单签）</label>
 <h3>签批供给与工作量</h3>
 <div class="formpair">${input('seedNumber', '任务种子', ui.seedNumber, [1, 1000000])}${input('cycle', '每几笔任务签一次', ui.cycle, [1, 8])}</div>
 <div class="action"><button class="primary">${ico('refresh')} 重新回放</button></div>
 ${s.revision > 1 ? button('previous', `载入 P${s.revision - 1} 的阈值并重放`, 'text') : ''}
 <p class="muted">固定约束优先。受限样本必须进受控集群并双签。模型微调至少需单签。签批人不能是申请的业务责任人。</p></form>
 <section class="box padded" id="report">${labReport(s, ui)}</section></div>`;
}
function team(s) {
  return `<div class="banner flex"><span>按智能体收回所有在途许可，已入账记录保留。复权后需要重新申请。</span>${button('stop', s.paused ? '恢复受理' : '全局暂停', 'end warn')}</div>
 <div class="roster">${Object.entries(agents)
   .map(([k, a]) => {
     const rows = Object.values(s.requests).filter((r) => r.agent === k),
       active = rows.filter(live);
     const off = s.disabled.includes(k);
     return `<article class="box padded"><div class="flex">${avatar(k)}<h2>${a.name}</h2>${badge(off ? '停权' : s.paused ? '已暂停' : '可申请', off || s.paused ? 'red' : '')}<small class="end">${a.description}</small></div>
 <p class="muted">责任人 ${operatorName(a.owner)}　/　${a.tasks.map((t) => tasks[t]).join(' · ')}</p>
 <div class="flex limits"><div>在途许可<b>${active.length} / ${s.policy.concurrent}</b></div><div>预占 GPU 分钟<b>${n(active.reduce((t, r) => t + r.cost, 0))}</b></div><div>已入账<b>${n(rows.filter((r) => r.status === 'done').reduce((t, r) => t + r.cost, 0))}</b></div></div>
 <div class="action">${button('agentHistory', '查看任务', '', val(k))}${button('agentStop', off ? '恢复权限' : '暂停并撤销', 'text', val(k))}</div>
 </article>`;
   })
   .join('')}</div>
 <section class="box padded roles"><h2>模拟操作席位</h2>${Object.entries(operators)
   .map(([k, v]) => `<span>${v.name} <small>${v.title}</small></span>`)
   .join('')}</section>`;
}
function audit(s, ui) {
  const list = s.events
    .filter((e) => !ui.trace || e.command.key === ui.trace || e.result.released?.includes(ui.trace))
    .reverse();
  const picked = list.find((e) => e.id === ui.event) || list[0];
  return `<div class="cols"><section class="box list">
 <div class="flex padded"><h2>事件流 <small>${list.length}</small></h2>${ui.trace ? button('clearTrace', h(ui.trace) + ' ×', 'text') : ''}${button('download', ico('down') + '导出档案', 'end')}</div>
 <div class="events">${list.map((e) => button('event', `<span class="mono">#${e.id}<small>${clock(e.at)}</small></span><span><b>${kinds[e.command.type]}</b> ${h(e.command.key ?? e.command.target ?? '')}<small>${operatorName(e.command.actor)} · P${e.revision}</small></span><span class="${e.result.ok ? '' : 'bad'}">${desc(e.result.code)}</span>`, 'event', val(e.id) + ` aria-pressed="${picked.id === e.id}"`)).join('') || none('目前没有操作记录')}</div></section>
 <section class="box detail" id="card">${
   picked
     ? `<div class="flex"><h2>回执 #${picked.id}</h2>${badge(picked.result.ok ? '已记录' : '已阻止', picked.result.ok ? '' : 'red')}${picked.command.key && getRequest(s, picked.command.key) ? button('jump', '回到任务 ↗', 'text end', val(picked.command.key)) : ''}</div>
 <p class="muted">此时可用 ${n(picked.balance.free)}，预占 ${n(picked.balance.held)}，已入账 ${n(picked.balance.used)}。</p>
 <pre>${h(JSON.stringify(picked, null, 2))}</pre>${ui.remote ? `<small class="wrapText">当前全账本 SHA-256　${ui.head}</small>` : '<small>导出包含原始申请与备注。重演可检验规则一致性，不证明提交人身份。</small>'}`
     : none('选择一条事件')
 }</section></div>`;
}
export function jobForm(s, r, drift = false) {
  const j = r?.job || { task: 'eval', data: 'team', pool: 'shared', cards: 4, minutes: 60 };
  let next = s.events.length + 45;
  while (byKey(s.requests, 'SB-' + String(next).padStart(3, '0'))) next++;
  const key = 'SB-' + String(next).padStart(3, '0');
  return `<form id="job" data-drift="${drift}"><div class="formpair">
 ${drift ? `<p>${h(r.key)} · ${operatorName(r.agent)}</p><p>原申请 ${r.cost} GPU 分钟</p>` : select('actor', '智能体', agents, r?.agent || 'iris') + `<label>请求编号<input name="key" value="${key}" required maxlength="40"></label>`}
 ${select('task', '任务类型', tasks, j.task)}${select('data', '样本等级', classes, j.data)}
 ${input('cards', 'GPU 数量', j.cards, [1, 16])}${input('minutes', '预计分钟', j.minutes, [1, 720])}
 ${select('pool', '执行环境', pools, drift ? (j.pool === 'vault' ? 'shared' : 'vault') : j.pool)}</div>
 <div class="banner" id="preview"></div><div class="action"><button class="primary">${drift ? '提交执行尝试' : '提交申请'}</button>${button('close', '取消')}</div></form>`;
}
export function dialog(title, body) {
  return `<div class="flex"><h2 id="dialogTitle">${title}</h2>${button('close', ico('close'), 'text end', 'aria-label="关闭"')}</div>${body}<p id="error" role="alert" class="bad"></p>`;
}
export function sceneChoices(ui) {
  if (ui.remote)
    return `<p>当前与本机 MCP 进程共用 SQLite 账本。点击「刷新账本」读取外部提交。沙盒切换、导入与覆盖仅在单独的浏览器演示中提供。</p><a href="./" target="_blank" rel="noopener">打开独立沙盒 ↗</a>`;
  return `<p class="muted">选用场景会替换当前标签页的数据。可先导出存档。</p><div class="stack">${Object.entries(
    presets,
  )
    .map(([k, v]) => button('scene', `<b>${v.name}</b><small>${v.intro}</small>`, 'choice', val(k)))
    .join('')}</div>${button('download', '导出当前档案', 'text')}${button('upload', '导入 JSON', 'text')}`;
}
