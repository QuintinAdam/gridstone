#!/usr/bin/env node
import readline from 'node:readline';

const args = process.argv.slice(2);

if (args.includes('--version')) {
  process.stdout.write('agy 1.2.3\n');
  process.exit(0);
}

if (args[0] === 'login' && args[1] === '--status') {
  process.stdout.write('Signed in as engineer@example.com\n');
  process.exit(0);
}

if (args[0] === 'models') {
  process.stdout.write('agy-pro\nagy-flash\n');
  process.exit(0);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });
rl.once('line', () => {
  process.stdout.write(
    `${JSON.stringify({ type: 'init', conversation_id: 'agy-conv-1', model: 'agy-pro' })}\n`,
  );
  process.stdout.write(`${JSON.stringify({ type: 'text_delta', text: 'Agy ready.' })}\n`);
  process.stdout.write(
    `${JSON.stringify({
      type: 'result',
      result: 'Agy ready.',
      usage: { input_tokens: 80, output_tokens: 20 },
    })}\n`,
  );
  process.exit(0);
});
