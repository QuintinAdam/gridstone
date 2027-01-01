#!/usr/bin/env node
const args = process.argv.slice(2);

if (args.includes('--version')) {
  process.stdout.write('pi 1.4.2\n');
  process.exit(0);
}

if (args.includes('--list-models')) {
  process.stdout.write('provider model\nanthropic claude-sonnet-4-6\nollama qwen2.5-coder\n');
  process.exit(0);
}

if (args[0] === 'auth' && args[1] === 'check') {
  const pIdx = args.indexOf('--provider');
  const provider = pIdx >= 0 ? args[pIdx + 1] : '';
  const onlyProvider = process.env.MOCK_PI_AUTH_PROVIDER;
  if (onlyProvider && provider !== onlyProvider) {
    process.stdout.write(`${JSON.stringify({ ok: false, status: 'not_ready' })}\n`);
    process.exit(1);
  }
  process.stdout.write(
    `${JSON.stringify({
      ok: true,
      authMethod: 'oauth',
      account: 'dev@example.com',
    })}\n`,
  );
  process.exit(0);
}

const dashIdx = args.indexOf('--');
const prompt = dashIdx >= 0 ? args[dashIdx + 1] : '';
const offline = args.includes('--offline');

process.stdout.write(
  `${JSON.stringify({
    type: 'session',
    id: 'pi-sess-99',
    model: offline ? 'local-qwen' : 'claude-sonnet-4-6',
  })}\n`,
);
process.stdout.write(
  `${JSON.stringify({
    type: 'text_delta',
    text: `offline=${String(offline)} prompt=${prompt} PI_OFFLINE=${process.env.PI_OFFLINE ?? ''} proxy=${process.env.HTTPS_PROXY ?? ''}`,
  })}\n`,
);
process.stdout.write(
  `${JSON.stringify({
    type: 'agent_end',
    usage: { input: 100, output: 40, cost: { total: offline ? 0 : 0.002 } },
  })}\n`,
);
