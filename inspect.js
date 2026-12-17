import { readFileSync } from 'node:fs';
import { Vault, genesis, link } from './vault.js';
import { balance, defaultPolicy, requireThat } from './guard.js';
import { archive, restore } from './ledger.js';
import { compare } from './scenarios.js';

const [cmd, file] = process.argv.slice(2);
const out = (x) => console.log(JSON.stringify(x, null, 2));
if (cmd === '--bench') {
  const results = [];
  for (const seed of [17, 47, 83, 103, 223]) {
    const { a, b } = compare(defaultPolicy, { ...defaultPolicy, auto: 320, dual: 720 }, seed, 2);
    const summary = ({ rows, ...rest }) => rest;
    results.push({ seed, base: summary(a), candidate: summary(b) });
  }
  out(results);
} else if (cmd === '--verify') {
  const pack = JSON.parse(readFileSync(file, 'utf8'));
  const s = restore(pack);
  out({
    verified: s.events.length,
    revision: s.revision,
    balance: balance(s),
    lastEvent: s.events.at(-1)?.id ?? 0,
  });
} else {
  requireThat(
    !cmd || ['--export', '--pin'].includes(cmd),
    '使用 --bench、--verify <file>、--export 或 --pin <trusted-head>',
  );
  const vault = new Vault();
  try {
    const { state, head } = vault.read();
    if (cmd === '--export') out(archive(state));
    else {
      if (cmd === '--pin') {
        const heads = state.events.reduce(
          (a, e) => {
            a.push(link(a.at(-1), e));
            return a;
          },
          [genesis],
        );
        requireThat(heads.includes(file), '未找到受信任的历史摘要，请检查回滚或替换');
      }
      out({
        events: state.events.length,
        head,
        clock: state.clock,
        revision: state.revision,
        ...balance(state),
        pin: cmd === '--pin' ? 'matched' : undefined,
      });
    }
  } finally {
    vault.close();
  }
}
