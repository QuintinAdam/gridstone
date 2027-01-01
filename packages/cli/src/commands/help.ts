import type { CliIo } from '../utils/format.js';
import { createStyler } from '../utils/format.js';

export const CLI_VERSION = '0.1.0';

export function printHelp(io: CliIo): void {
  const s = createStyler(io.isTty);
  const text = `${s.bold(s.gold('gridstone'))} ${s.dim(`v${CLI_VERSION}`)} — Local-first multi-repo AI agent command center

${s.bold('Usage:')}
  gridstone <command> [options]

${s.bold('Commands:')}
  start, up        Start the local daemon (default: 127.0.0.1:4370)
  dev              Start daemon with --demo mock seeding enabled
  add <path|url>   Detect stack & register a git repository (--scan, --name, --trust)
  doctor           Probe all 9 AI runtimes safely (--json, --redact, --ping, --timeout <ms>)
  presets          Manage pipeline presets: list | export <id> | import <file.yml>
  run <repo>       Launch or dry-run a pipeline (--preset, --prompt, --runtime, --model, --ironman, --dry-run)
  pair             Print a terminal QR code to pair a mobile device (--port, --tailscale)
  export-card      Render self-contained 520x220 SVG skill card (--out, --theme, --stealth, --handle)

${s.bold('Global Options:')}
  --home <dir>     Override ~/.gridstone state directory
  -h, --help       Show this help message
  -v, --version    Print CLI version

${s.bold('Start / Up Flags:')}
  --port <num>     Bind port (default: 4370)
  --host <addr>    Bind address (default: 127.0.0.1)
  --tailscale      Bind strictly to local Tailscale IPv4 (100.64.0.0/10)
  --stealth        Launch UI in neutral engineering mode
  --desktop        Emit GRIDSTONE_READY JSON line for the native desktop shell
  --demo           Seed deterministic mock demo data
  --no-open        Do not open the browser automatically

${s.bold('Examples:')}
  gridstone dev --no-open
  gridstone add . --trust
  gridstone add ~/Code --scan
  gridstone doctor --json --redact
  gridstone presets list
  gridstone export-card --out card.svg --theme dark --handle octocat
`;
  io.stdout(text);
}

export function printVersion(io: CliIo): void {
  io.stdout(`${CLI_VERSION}\n`);
}
