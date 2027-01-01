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

const approvalArg = args.find((a) => a.startsWith('--approval-mode='));
const validApprovalModes = new Set(['always-ask', 'always-ask-cached', 'write', 'yolo']);
if (approvalArg && !validApprovalModes.has(approvalArg.slice('--approval-mode='.length))) {
  process.stderr.write(`Invalid --approval-mode: ${approvalArg}\n`);
  process.exit(2);
}
if (args.some((a) => a === '--max-budget-usd' || a.startsWith('--max-budget-usd='))) {
  process.stderr.write('Unsupported flag --max-budget-usd; use --max-cost\n');
  process.exit(2);
}
if (args.includes('--fork')) {
  process.stderr.write('Unsupported flag --fork\n');
  process.exit(2);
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
if (process.env.MOCK_OMP_EMIT_AGENT_END === '1') {
  process.stdout.write(`${JSON.stringify({ type: 'agent_end' })}\n`);
}
process.stderr.write('Budget cap exceeded\n');
process.exit(3);
