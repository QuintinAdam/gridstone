#!/usr/bin/env node
import readline from 'node:readline';

const args = process.argv.slice(2);

if (args.includes('--version')) {
  process.stdout.write('claude 2.1.10\n');
  process.exit(0);
}

if (args[0] === 'auth' && args[1] === 'status') {
  process.stdout.write(
    `${JSON.stringify({
      loggedIn: true,
      authMethod: 'oauth',
      email: 'alice@example.com',
      subscriptionType: 'max',
      orgId: 'org_abc123def456',
    })}\n`,
  );
  process.exit(0);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });
let initialized = false;
let permissionResolved = false;

function writeRawChunks(text) {
  // Intentionally split a multi-byte UTF-8 emoji across two Buffer chunks
  const buf = Buffer.from(text, 'utf8');
  const mid = Math.floor(buf.length / 2);
  process.stdout.write(buf.subarray(0, mid));
  setTimeout(() => {
    process.stdout.write(buf.subarray(mid));
  }, 5);
}

rl.on('line', (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }

  if (msg.type === 'user' && !initialized) {
    initialized = true;
    process.stdout.write(
      `${JSON.stringify({
        type: 'system',
        subtype: 'init',
        session_id: 'claude-sess-42',
        model: 'claude-sonnet-4-6',
        tools: ['Read', 'Edit', 'Bash'],
      })}\n`,
    );

    const deltaLine = `${JSON.stringify({
      type: 'stream_event',
      event: {
        type: 'content_block_delta',
        delta: { type: 'text_delta', text: 'Working on it 🚀 ' },
      },
    })}\n`;
    writeRawChunks(deltaLine);

    setTimeout(() => {
      process.stdout.write(
        `${JSON.stringify({
          type: 'control_request',
          request_id: 'req-perm-1',
          request: {
            subtype: 'can_use_tool',
            tool_name: 'Bash',
            description: 'Run test suite',
            input: { command: 'pnpm test' },
          },
        })}\n`,
      );
    }, 15);
    return;
  }

  if (msg.type === 'user' && initialized && permissionResolved) {
    const steerText = msg?.message?.content?.[0]?.text ?? '';
    process.stdout.write(
      `${JSON.stringify({
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          delta: { type: 'text_delta', text: `Steered:${steerText}` },
        },
      })}\n`,
    );
    process.stdout.write(
      `${JSON.stringify({
        type: 'result',
        subtype: 'success',
        session_id: 'claude-sess-42',
        is_error: false,
        result: `Done (${steerText})`,
        total_cost_usd: 0.0123,
        usage: {
          input_tokens: 500,
          output_tokens: 120,
          cache_read_input_tokens: 100,
        },
      })}\n`,
    );
    process.exit(0);
  }

  if (msg.type === 'control_response' && msg.response?.request_id === 'req-perm-1') {
    permissionResolved = true;
    const behavior = msg.response?.response?.behavior ?? 'deny';
    process.stdout.write(
      `${JSON.stringify({
        type: 'assistant',
        message: {
          content: [
            {
              type: 'tool_use',
              id: 'tu-1',
              name: 'Bash',
              input: { command: 'pnpm test' },
            },
          ],
        },
      })}\n`,
    );
    process.stdout.write(
      `${JSON.stringify({
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'tu-1',
              is_error: behavior !== 'allow',
              content:
                behavior === 'allow' ? 'ok secret=sk-ant-api03-1234567890abcdef' : 'denied by user',
            },
          ],
        },
      })}\n`,
    );
    // Wait briefly for optional steer message before completing
    if (process.env.MOCK_CLAUDE_WAIT_STEER !== '1') {
      process.stdout.write(
        `${JSON.stringify({
          type: 'result',
          subtype: 'success',
          session_id: 'claude-sess-42',
          is_error: false,
          result: `Completed with ${behavior}`,
          total_cost_usd: 0.0123,
          usage: {
            input_tokens: 500,
            output_tokens: 120,
            cache_read_input_tokens: 100,
          },
        })}\n`,
      );
      process.exit(0);
    }
  }
});
