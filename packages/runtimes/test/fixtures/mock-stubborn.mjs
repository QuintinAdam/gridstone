#!/usr/bin/env node
const ignoreSigint = process.env.IGNORE_SIGINT === '1';
const ignoreSigterm = process.env.IGNORE_SIGTERM === '1';

if (ignoreSigint) {
  process.on('SIGINT', () => {
    process.stdout.write('ignored-sigint\n');
  });
}
if (ignoreSigterm) {
  process.on('SIGTERM', () => {
    process.stdout.write('ignored-sigterm\n');
  });
}

process.stdout.write('ready\n');
setInterval(() => {}, 1000);
