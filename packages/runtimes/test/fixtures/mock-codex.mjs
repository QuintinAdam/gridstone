#!/usr/bin/env node
const args = process.argv.slice(2);

if (args.includes('--version')) {
  process.stdout.write('codex-cli 0.42.0\n');
  process.exit(0);
}

if (args[0] === 'login' && args[1] === 'status') {
  process.stdout.write('Logged in using ChatGPT (user@example.com)\n');
  process.exit(0);
}

process.stdout.write(`${JSON.stringify({ type: 'thread.started', thread_id: 'thread-abc-1' })}\n`);
process.stdout.write(
  `${JSON.stringify({
    type: 'item.started',
    item: { id: 'cmd-1', type: 'command_execution', command: 'ls' },
  })}\n`,
);
process.stdout.write(
  `${JSON.stringify({
    type: 'item.completed',
    item: {
      id: 'cmd-1',
      type: 'command_execution',
      status: 'completed',
      exit_code: 0,
      aggregated_output: 'package.json\nsrc',
    },
  })}\n`,
);
process.stdout.write(
  `${JSON.stringify({
    type: 'item.completed',
    item: { id: 'msg-1', type: 'agent_message', text: `Codex processed ${args.join(' ')}` },
  })}\n`,
);
process.stdout.write(
  `${JSON.stringify({
    type: 'turn.completed',
    usage: { input_tokens: 400, output_tokens: 90, cached_input_tokens: 50 },
  })}\n`,
);
