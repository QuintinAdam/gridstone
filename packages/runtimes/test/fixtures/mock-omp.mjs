#!/usr/bin/env node
const args = process.argv.slice(2);

if (args.includes('--version')) {
  process.stdout.write('omp 0.9.4\n');
  process.exit(0);
}

if (args[0] === 'usage' && args[1] === 'accounts') {
  process.stdout.write(
    `${JSON.stringify({
      accounts: [{ email: 'builder@example.com', plan: 'pro' }],
    })}\n`,
  );
  process.exit(0);
}

process.stdout.write(
  `${JSON.stringify({
    type: 'session',
    id: 'omp-sess-1',
    model: 'claude-sonnet-4-6',
  })}\n`,
);
process.stdout.write(
  `${JSON.stringify({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: 'Partial output before cap' },
  })}\n`,
);
process.stdout.write(
  `${JSON.stringify({
    type: 'message_end',
    message: {
      usage: { input: 2000, output: 800, cost: { total: 0.25 } },
    },
  })}\n`,
);
process.stderr.write('Budget cap exceeded\n');
process.exit(3);
