#!/usr/bin/env node
const args = process.argv.slice(2);

if (args.includes('--version')) {
  process.stdout.write('gemini 0.3.8\n');
  process.exit(0);
}

if (process.env.MOCK_GEMINI_AUTH_FAIL === '1') {
  process.stderr.write(
    'Warning: ~/.gemini/settings.json schema mismatch on property "experimental"\n',
  );
  process.stderr.write('FatalAuthenticationError: Please set an Auth method\n');
  process.exit(1);
}

process.stderr.write(
  'Warning: ~/.gemini/settings.json schema validation warning: unknown key "theme"\n',
);
process.stdout.write(
  `${JSON.stringify({
    type: 'init',
    session_id: 'gem-sess-7',
    model: 'gemini-2.5-flash',
  })}\n`,
);
process.stdout.write(
  `${JSON.stringify({
    type: 'message',
    role: 'assistant',
    content: 'Hello from Gemini fixture!',
  })}\n`,
);
process.stdout.write(
  `${JSON.stringify({
    type: 'result',
    status: 'success',
    stats: { input_tokens: 150, output_tokens: 30, cached: 20 },
  })}\n`,
);
