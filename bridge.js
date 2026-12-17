/**
 * Minimal stdio tools profile, pinned to MCP 2025-11-25.
 * The server process binds the agent. Clients cannot select an operator,
 * issue a signature, change policy or execute a real cluster job here.
 */
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { record, validKey, byKey, agents, balance, tasks, pools, classes, desc } from './guard.js';
import { getRequest } from './ledger.js';
import { Vault } from './vault.js';

const stringEnum = (values) => ({ type: 'string', enum: Object.keys(values) });
const obj = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const key = { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{1,39}$' };
const job = obj({
  task: stringEnum(tasks),
  pool: stringEnum(pools),
  data: stringEnum(classes),
  cards: { type: 'integer', minimum: 1, maximum: 16 },
  minutes: { type: 'integer', minimum: 1, maximum: 720 },
});
const specs = [
  ['quota', 'Read aggregate available, reserved and charged GPU minutes.', {}],
  [
    'propose',
    'Ask for a reservation. Inspect status and required seats. A key is single-use.',
    { key, job },
  ],
  ['inspect', 'Read one of this agent’s requests.', { key }],
  [
    'commit_simulation',
    'Charge an approved reservation in the simulation only. Echo the original job exactly.',
    { key, job },
  ],
  ['withdraw', 'Release an active reservation belonging to this agent.', { key }],
];
export const tools = specs.map(([name, description, properties]) => ({
  name,
  description,
  inputSchema: obj(properties),
}));
const op = { propose: 'open', commit_simulation: 'run', withdraw: 'cancel' };
function result(value, isError = false) {
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value, isError };
}
function fault(code, message) {
  return Object.assign(new Error(message), { rpc: code });
}
function invoke(db, actor, p) {
  const tool = tools.find((t) => t.name === p?.name);
  if (!tool) throw fault(-32602, 'Unknown tool');
  try {
    const args = p.arguments === undefined ? {} : p.arguments;
    record(args, tool.inputSchema.required, '工具调用');
    if (tool.name === 'quota') {
      const { state: s } = db.read();
      return result({
        clock: s.clock,
        revision: s.revision,
        paused: s.paused,
        disabled: s.disabled.includes(actor),
        ...balance(s),
      });
    }
    validKey(args.key);
    const readOnly = tool.name === 'inspect';
    const { state, event } = readOnly ? db.read() : db.send({ ...args, type: op[tool.name], actor });
    const r = getRequest(state, args.key);
    if (!r || r.agent !== actor) return result({ error: '该编号不可用' }, true);
    const { key, status, job, cost, steps, signs, until, revision, route, reasons } = r;
    const outcome = event?.result;
    return result(
      {
        key,
        status,
        job,
        cost,
        until,
        revision,
        route,
        reasons,
        pendingSeats: steps.filter((seat) => !signs.some((x) => x.seat === seat)),
        clock: state.clock,
        ...(outcome ? { event: event.id, code: outcome.code, description: desc(outcome.code) } : {}),
      },
      !readOnly &&
        (!outcome.ok ||
          status === 'blocked' ||
          (tool.name === 'propose' &&
            ['expired', 'invalidated', 'cancelled', 'rejected'].includes(status))),
    );
  } catch (e) {
    return result({ error: ['INVALID', 'FULL'].includes(e.code) ? e.message : '账本暂不可用' }, true);
  }
}
export function session(vault, actor) {
  if (!byKey(agents, actor)) throw Error('请绑定 iris、kestrel、moss 或 dune 中的一个');
  let stage = 'new';
  const version = '2025-11-25';
  return (message) => {
    const id = message?.id,
      isId = typeof id === 'string' || Number.isSafeInteger(id);
    const failure = (code, message) => ({ jsonrpc: '2.0', id: isId ? id : null, error: { code, message } });
    if (
      !message ||
      message.jsonrpc !== '2.0' ||
      typeof message.method !== 'string' ||
      ('id' in message && !isId)
    )
      return failure(-32600, 'Invalid request');
    const { method, params } = message;
    if (!isId) {
      if (method === 'notifications/initialized' && stage === 'hello') stage = 'ready';
      return null;
    }
    try {
      let result;
      if (method === 'ping') result = {};
      else if (method === 'initialize') {
        if (
          stage !== 'new' ||
          typeof params?.protocolVersion !== 'string' ||
          !params.clientInfo ||
          !params.capabilities
        )
          throw fault(-32602, 'Invalid initialization');
        stage = 'hello';
        result = {
          protocolVersion: version,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'scopebrake', version: '1.0.0' },
          instructions:
            'Only simulates compute. Use a unique proposal key and inspect status. Humans review in the separate desk.',
        };
      } else if (stage !== 'ready') throw fault(-32002, 'Session not initialized');
      else if (method === 'tools/list') result = { tools };
      else if (method === 'tools/call') result = invoke(vault, actor, params);
      else throw fault(-32601, 'Method not found');
      return { jsonrpc: '2.0', id, result };
    } catch (e) {
      return failure(e.rpc || -32603, e.rpc ? e.message : 'Internal error');
    }
  };
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const vault = new Vault();
  const dispatch = session(vault, process.env.SCOPEBRAKE_AGENT || 'iris');
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    let reply;
    try {
      if (Buffer.byteLength(line) > 65536) throw Error();
      reply = dispatch(JSON.parse(line));
    } catch {
      reply = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid or oversized JSON' } };
    }
    if (reply) process.stdout.write(JSON.stringify(reply) + '\n');
  }
  vault.close();
}
