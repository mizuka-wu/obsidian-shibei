# Contributing to Shibei

Thanks for helping improve Shibei! This file covers how to report issues, propose features, and get a development environment running.

## Reporting bugs / 提 Bug

Please use the **Bug report** issue template and include:

1. **Version** (Settings → community plugins, or the release tag) and **OS**.
2. Whether you installed from the community store or manually.
3. **Steps to reproduce** — as concrete as possible (what you typed/clicked).
4. What you expected vs what actually happened.
5. **Console logs** if any (Help → Toggle developer tools → Console). Redact API keys — never paste secrets into an issue.

## Feature requests / 功能建议

Use the **Feature request** template. The most useful part is *the problem you are trying to solve* — proposals follow naturally. Shibei keeps a deliberate scope: it stays a vault-local assistant (no accounts, no telemetry, no paid tiers), so features that require a hosted service are unlikely to land.

## Development setup

```sh
pnpm install
pnpm dev            # esbuild watch → main.js
pnpm build          # tsc + core-isolation check + production bundle
pnpm install:vault  # build + copy the 3 files into <vault>/.obsidian/plugins/shibei/
pnpm smoke          # sandbox direct-backend smoke tests
```

Then enable the plugin in Obsidian. For automated UI verification the project drives the real Obsidian window over CDP (`--remote-debugging-port=9222`); see `docs/ACCEPTANCE.md` for the acceptance style (every change lands with structured assertions, not just eyeballing).

Lint with the official Obsidian rule set:

```sh
npx eslint src        # must exit clean (0 problems)
```

## Architecture in 60 seconds

| Layer | Responsibility | Rule |
| --- | --- | --- |
| `src/core/` | sessions, context assembly, skill matching, model orchestration, write-back plans, snapshots | **never imports `obsidian`** (CI enforces) |
| `src/adapters/` | vault I/O, editor write-back, snapshot store, HTTP/streaming, providers, sandbox backends, MCP/ACP | implements core ports |
| `src/ui/` | sidebar view, settings, commands, editor extensions | talks to `plugin.service` only |

Directory conventions and release rules live in `AGENTS.md` (in-repo, authoritative for maintainers).

## Pull requests

- Keep PRs focused; one feature/fix per PR.
- Update `docs/CHANGES.md` (a `C-NNN` entry: what/why/pitfalls/verification) — this project keeps an explicit change ledger.
- UI changes need a screenshot in the PR description; behavior changes need test/acceptance evidence.
- Releases are cut by maintainers via `npm run release` only (the script asserts bare version tags and asset health — never hand-tag).

## Releasing (maintainers)

`npm run release -- "title"` — bumps nothing by itself; before running, bump `manifest.json` + `package.json` + `versions.json` together. See `AGENTS.md` for the full checklist.

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).
