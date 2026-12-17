import {
  balance,
  validJob,
  validKey,
  validPolicy,
  byKey,
  caps,
  routeName,
  operatorName,
  desc,
  checkJobDiff,
  evaluate,
  live,
  requireThat as must,
} from './guard.js';
import { seed, compare, run, tick } from './scenarios.js';
import { step, archive, restore, getRequest, impact } from './ledger.js';
import {
  layout,
  requestRows,
  filtered,
  detail,
  dialog,
  jobForm,
  sceneChoices,
  button,
  n,
  h,
} from './views.js';
const $ = (id) => document.getElementById(id);
const shell = $('shell'),
  modal = $('modal');
const storageKey = 'scopebrake.sandbox.1';
const ui = {
  scenario: 'studio',
  page: 'inbox',
  focus: 'SB-042',
  filter: 'all',
  query: '',
  trace: '',
  event: 0,
  remote: location.hostname === '127.0.0.1' && new URLSearchParams(location.search).get('desk') === '1',
  head: '',
  cycle: 2,
  seedNumber: 47,
};
let state,
  confirmAction,
  noticeTimer,
  busy = false;
function toast(message) {
  $('notice').textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    $('notice').textContent = '';
  }, 4600);
}
const err = (e) => {
  if (modal.open && $('error')) $('error').textContent = e.message;
  else toast(e.message);
};
function resetDraft() {
  const p = state.policy;
  const dual = Math.min(p.single, 720);
  ui.candidate = { ...p, auto: Math.min(dual, 320), dual };
}
function save() {
  if (ui.remote) return;
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({ scenario: ui.scenario, archive: archive(state) }));
  } catch {
    toast('浏览器空间不足。关闭前请导出档案。');
  }
}
async function sync(command) {
  const res = await fetch(
    command ? '/api/commands' : '/api/ledger',
    command
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-ScopeBrake': 'desk' },
          body: JSON.stringify({ head: ui.head, command }),
        }
      : { cache: 'no-store' },
  );
  const payload = await res.json();
  must(res.ok, payload.message || '无法连接本机账本');
  const next = restore(payload.archive);
  state = next;
  ui.head = payload.head;
}
function render() {
  if (!getRequest(state, ui.focus)) ui.focus = filtered(state, ui)[0]?.key;
  shell.innerHTML = layout(state, ui);
}
function focusDetail() {
  if (matchMedia('(max-width: 960px)').matches) $('card')?.scrollIntoView({ block: 'start' });
}
function open(title, body) {
  confirmAction = null;
  modal.innerHTML = dialog(title, body);
  if (!modal.open) modal.showModal();
}
function confirm(title, text, fn, prompt = '确认', note = false) {
  open(
    h(title),
    `<form id="confirm"><p>${h(text)}</p>${note ? '<label>变更说明<input name="note" placeholder="本次改变了什么，为什么？" required maxlength="120"></label>' : ''}<div class="action"><button type="submit" class="primary">${h(prompt)}</button>${button('close', '取消')}</div></form>`,
  );
  confirmAction = fn;
}
function choose(s, scenario) {
  state = s;
  ui.scenario = scenario;
  ui.focus = byKey(s.requests, 'SB-042') ? 'SB-042' : Object.keys(state.requests).at(-1);
  Object.assign(ui, { page: 'inbox', filter: 'all', query: '', trace: '' });
  resetDraft();
  save();
  modal.close();
  render();
}
function jump(key) {
  Object.assign(ui, { page: 'inbox', focus: key, query: '', filter: 'all' });
  render();
  focusDetail();
}
async function send(command) {
  if (busy) return;
  busy = true;
  try {
    if (ui.remote) await sync(command);
    else {
      must(state.events.length < 2500, '已达 2500 条上限，请导出并新建场景');
      state = step(state, command);
      save();
    }
    const e = state.events.at(-1);
    if (command.type === 'publish') ui.candidate = { ...state.policy };
    modal.close();
    if (command.type === 'open' && getRequest(state, command.key)) jump(command.key);
    else render();
    toast(
      `#${e.id} · ${desc(e.result.code)}${e.result.released?.length ? '，释放 ' + e.result.released.length + ' 笔' : ''}`,
    );
  } finally {
    busy = false;
  }
}
function saveFile(name, body) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function jobInput() {
  const form = $('job'),
    fd = new FormData(form),
    r = getRequest(state, ui.focus);
  const job = validJob({
    cards: Number(fd.get('cards')),
    minutes: Number(fd.get('minutes')),
    task: fd.get('task'),
    data: fd.get('data'),
    pool: fd.get('pool'),
  });
  if (form.dataset.drift === 'true') return { ...run(r), job };
  const key = fd.get('key').trim();
  validKey(key);
  return { type: 'open', actor: fd.get('actor'), key, job };
}
function preview() {
  const host = $('preview');
  try {
    const cmd = jobInput();
    if (cmd.type === 'run') {
      const diff = checkJobDiff(getRequest(state, ui.focus).job, cmd.job);
      host.textContent = diff.length
        ? '预计拦截。' + diff.length + ' 个参数与已签快照不同。'
        : '参数相同。如已签齐，提交后会在沙盒中正式入账。';
    } else {
      const decision = evaluate(state, cmd.actor, cmd.job);
      host.textContent = getRequest(state, cmd.key)
        ? '该编号存在。参数一致只返回原记录，不同会被拒绝。'
        : n(decision.cost) +
          ' GPU 分钟 · ' +
          routeName[decision.route] +
          '。' +
          (decision.reasons.map(desc).join('，') || '许可在 ' + state.policy.ttl + ' 分钟后到期。');
    }
  } catch (e) {
    host.textContent = e.message;
  }
}
function changeFilter(filter) {
  ui.filter = filter;
  ui.query = '';
  ui.focus = filtered(state, ui)[0]?.key;
  render();
}
function openHelp() {
  open(
    '用一笔变更理解行止',
    `<ol><li>在交班现场点开 SB-042。原任务使用受控集群，有人尝试改为共享集群，系统拒绝了这次执行。</li>
 <li>核实原参数后切换到风险席位，点「签批通过」和「按原参数执行」。再点「重放回执」，确认配额不再扣减。</li>
 <li>进入策略实验室，比较提高自动上限带来的代价。检查当前会被撤销的许可后再决定是否发布。</li></ol>
 <p>1 张 GPU 使用 1 分钟记作 1 个单位。此处只将拟用量记入模拟账本。时钟由人推进。所有人名与数据为虚构，模拟切换的席位不代表身份认证。</p>
 <p>浏览器沙盒只在当前标签页保留进度。需要与 MCP 进程联动时，下载源码并运行 <code>npm start</code>，打开终端显示的本机地址。</p>
 <a href="https://github.com/Lihuad421/scopebrake/blob/main/OPERATIONS.md" target="_blank" rel="noopener">查看接入与恢复手册 ↗</a>`,
  );
}
async function action(name, v) {
  const r = getRequest(state, ui.focus);
  const admin = (type) => ({ type, actor: 'north' });
  switch (name) {
    case 'page':
      ui.page = v;
      ui.trace = '';
      ui.event = 0;
      render();
      window.scrollTo({ top: 0 });
      break;
    case 'filter':
      changeFilter(v);
      break;
    case 'pick':
      ui.focus = v;
      render();
      focusDetail();
      break;
    case 'help':
      openHelp();
      break;
    case 'trace':
      ui.trace = r.key;
      ui.event = 0;
      ui.page = 'log';
      render();
      window.scrollTo({ top: 0 });
      break;
    case 'clearTrace':
      ui.trace = '';
      ui.event = 0;
      render();
      break;
    case 'event':
      ui.event = +v;
      render();
      focusDetail();
      break;
    case 'jump':
      jump(v);
      break;
    case 'more':
      open(
        '账本操作',
        `<div class="stack">${button('switch', ico('layers') + (ui.remote ? '连接说明' : '切换演练场景'))}
   ${ui.remote ? button('refresh', ico('refresh') + '刷新账本') : button('upload', ico('up') + '导入 JSON 档案')}
   ${button('download', ico('down') + '导出全部事件')}${button('tick', ico('clock') + '推进 1 分钟', '', 'data-val="1"')}${button('tick', ico('clock') + '推进 30 分钟', '', 'data-val="30"')}${button('stop', ico('alert') + (state.paused ? '恢复受理' : '全局暂停'), 'warn')}</div>`,
      );
      break;
    case 'new':
    case 'copy':
    case 'drift':
      open(
        name === 'drift' ? '更改参数后尝试执行' : '新建算力申请',
        jobForm(state, name === 'new' ? null : r, name === 'drift'),
      );
      preview();
      break;
    case 'run':
      await send(run(r));
      break;
    case 'cancel':
      confirm(
        '撤回 ' + r.key,
        '将释放 ' + n(r.cost) + ' GPU 分钟。当前编号不再用于新申请。',
        () => send({ ...admin('cancel'), key: r.key }),
        '撤回申请',
      );
      break;
    case 'tick': {
      const count = Object.values(state.requests).filter(
        (r) => live(r) && r.until <= state.clock + Number(v),
      ).length;
      if (count)
        confirm(
          '推进 ' + v + ' 分钟',
          '会有 ' + count + ' 笔许可到期并释放预占。该操作不可回退。',
          () => send(tick(+v)),
          '推进时钟',
        );
      else await send(tick(+v));
      break;
    }
    case 'previous': {
      const rules = [
        state.base,
        ...state.events
          .filter((e) => e.command.type === 'publish' && e.result.ok)
          .map((e) => e.command.policy),
      ];
      ui.candidate = { ...rules.at(-2) };
      render();
      toast('已恢复上版阈值到草案，需再次确认才会发布');
      break;
    }
    case 'base':
      ui.candidate = { ...state.policy };
      render();
      break;
    case 'publish': {
      const p = ui.candidate,
        b = impact(state, p);
      confirm(
        '发布 P' + (state.revision + 1),
        '将撤销 ' +
          b.rows.length +
          ' 笔许可并释放 ' +
          n(b.released) +
          ' GPU 分钟。恢复旧阈值也无法复活这些许可。',
        (note) => send({ ...admin('publish'), policy: p, note }),
        '确认发布',
        true,
      );
      break;
    }
    case 'exportLab':
      saveFile('scopebrake-comparison.json', {
        format: 'scopebrake/diff-v1',
        base: state.policy,
        candidate: ui.candidate,
        arrivalMinutes: 3,
        reviewEvery: ui.cycle,
        seed: ui.seedNumber,
        ...compare(state.policy, ui.candidate, ui.seedNumber, ui.cycle),
      });
      break;
    case 'agentStop': {
      const en = state.disabled.includes(v);
      confirm(
        (en ? '复权 ' : '停权 ') + operatorName(v),
        en ? '该智能体可重新提交任务。旧许可维持失效。' : '立即撤销此智能体的在途任务，保留已入账操作。',
        () => send({ ...admin(en ? 'enable' : 'suspend'), target: v }),
      );
      break;
    }
    case 'stop':
      confirm(
        state.paused ? '恢复受理' : '暂停所有智能体',
        state.paused ? '历史失效许可需重新提交。' : '撤销全部在途许可，暂停接受新任务。',
        () => send(admin(state.paused ? 'resume' : 'pause')),
      );
      break;
    case 'agentHistory':
      Object.assign(ui, { page: 'inbox', filter: 'all', query: v });
      ui.focus = filtered(state, ui)[0]?.key;
      render();
      break;
    case 'switch':
      open(ui.remote ? '本机共享账本' : '选择演练现场', sceneChoices(ui));
      break;
    case 'scene':
      if (!ui.remote)
        confirm(
          '切换演练现场',
          '会替换当前标签页上的账本。建议先导出需要保留的进度。',
          () => choose(seed(v), v),
          '载入场景',
        );
      break;
    case 'refresh':
      if (ui.remote) {
        await sync();
        resetDraft();
        modal.close();
        render();
        toast('已读取 ' + state.events.length + ' 条事件');
      }
      break;
    case 'close':
      modal.close();
      break;
    case 'download':
      saveFile('scopebrake-' + state.events.length + '.json', archive(state));
      break;
    case 'upload':
      if (!ui.remote) $('upload').click();
      break;
  }
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('button[data-do]');
  if (el && !el.disabled && !busy) action(el.dataset.do, el.dataset.val).catch(err);
});
document.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy) return;
  const form = e.target,
    fd = new FormData(form);
  try {
    switch (form.id) {
      case 'confirm':
        await confirmAction(fd.get('note')?.trim());
        break;
      case 'job':
        await send(jobInput());
        break;
      case 'review':
        await send({
          type: e.submitter?.value === 'decline' ? 'decline' : 'sign',
          key: ui.focus,
          actor: fd.get('actor'),
          note: fd.get('note').trim(),
        });
        break;
      case 'lab': {
        const p = Object.fromEntries(Object.keys(caps).map((k) => [k, Number(fd.get(k))]));
        p.burst = fd.has('burst');
        const seedNumber = Number(fd.get('seedNumber')),
          cycle = Number(fd.get('cycle'));
        validPolicy(p);
        ui.candidate = p;
        ui.seedNumber = seedNumber;
        ui.cycle = cycle;
        render();
        toast('已按同一批次完成两轮回放');
        if (matchMedia('(max-width:960px)').matches) $('report').scrollIntoView({ block: 'start' });
        break;
      }
    }
  } catch (e) {
    err(e);
  }
});
document.addEventListener('input', (e) => {
  if (e.target.closest('#job')) preview();
  if (e.target.closest('#lab')) {
    if (!$('dirty'))
      $('report').insertAdjacentHTML(
        'afterbegin',
        '<p class="banner amber" id="dirty">草案已修改。下方为上次结果，请重新回放。</p>',
      );
    for (const b of $('report').querySelectorAll('button')) b.disabled = true;
  }
  if (e.target.id === 'query') {
    ui.query = e.target.value;
    const rows = filtered(state, ui);
    if (!rows.some((r) => r.key === ui.focus)) ui.focus = rows[0]?.key;
    $('rows').innerHTML = requestRows(state, ui);
    $('card').innerHTML = ui.focus ? detail(state, getRequest(state, ui.focus)) : '没有匹配的申请。';
  }
});
$('upload').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file || ui.remote) return;
  try {
    must(file.size < 8 * 1024 * 1024, '档案不能超过 8 MiB');
    const imported = restore(JSON.parse(await file.text()));
    confirm(
      '档案重演通过',
      '已核对 ' +
        imported.events.length +
        ' 条事件，余额 ' +
        n(balance(imported).free) +
        '。替换当前标签页的账本？',
      () => choose(imported, 'imported'),
      '导入',
    );
  } catch (e) {
    err(e instanceof SyntaxError ? new Error('无法解析 JSON 文件') : e);
  }
});
async function boot() {
  try {
    if (ui.remote) await sync();
    else {
      state = seed();
      try {
        const raw = JSON.parse(sessionStorage.getItem(storageKey));
        if (raw) {
          state = restore(raw.archive);
          ui.scenario = raw.scenario;
        }
      } catch {
        toast('存档不可用，已载入内置演练');
      }
    }
    resetDraft();
    render();
    $('boot').remove();
  } catch (e) {
    $('boot').textContent = '加载失败。请确认本机服务正在运行，或直接打开在线沙盒。' + e.message;
  }
}
boot();
