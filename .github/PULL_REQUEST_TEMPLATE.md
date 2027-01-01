## Summary

<!-- What changed and why? Link any related issue (`Fixes #123`). -->

## Package Scope

- [ ] `@gridstone/core`
- [ ] `@gridstone/runtimes`
- [ ] `@gridstone/pipeline`
- [ ] `@gridstone/progression`
- [ ] `@gridstone/server`
- [ ] `@gridstone/web`
- [ ] `@gridstone/cli`
- [ ] `@gridstone/desktop`
- [ ] `desktop/macos` *(legacy/experimental Swift shell)*
- [ ] `docs/` / `templates/` / `skills/` / `.github/`

## Security & Consistency Checklist

- [ ] No `shell: true` added; subprocess commands use `argv: string[]` + `--` separators.
- [ ] Trust Hash quarantine on `<repo>/.gridstone.json` and fail-closed `127.0.0.1` binding preserved.
- [ ] Any new log/diagnostic output passes through secret redaction.
- [ ] User-facing UI copy supports 1-click **Stealth Mode** (`Cmd+Shift+S` / `Ctrl+Shift+S`).
- [ ] Package dependencies remain strictly acyclic.
- [ ] Custom or updated themes pass WCAG AA contrast (`>= 4.5:1` on readable foreground pairs).

## Verification

<!-- Paste exact commands run and pass/fail counts. -->

```text
pnpm lint:
pnpm typecheck:
pnpm test:
pnpm build:
```
