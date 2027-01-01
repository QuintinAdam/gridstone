#!/usr/bin/env node
const args = process.argv.slice(2);

if (args.includes('--version')) {
  process.stdout.write('pi 1.4.2\n');
  process.exit(0);
}

if (args[0] === 'auth' && args[1] === 'check') {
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
