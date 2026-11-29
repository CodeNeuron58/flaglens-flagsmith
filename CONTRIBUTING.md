# Contributing to FlagLens

Thanks for helping! FlagLens is a small TypeScript VS Code extension, so getting
started takes a few minutes.

## Set up

You need Node.js 18+ (22 recommended), VS Code, and Docker if you want a local Flagsmith.

```bash
git clone https://github.com/CodeNeuron58/flaglens-flagsmith.git
cd flaglens-flagsmith
npm install
```

Start a local Flagsmith with demo data (optional but handy):

```bash
bash demo/start.sh
```

## Run the extension

Open the folder in VS Code and press **F5** ("Run FlagLens"). A second VS Code window
opens with the extension loaded; the "Run FlagLens (demo shop workspace)" launch
configuration opens `demo/shop` directly. Code changes rebuild automatically
(`npm run watch`); reload the window with **Developer: Reload Window**.

## Checks

| Command | What it does |
| --- | --- |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript, no emit |
| `npm test` | Vitest unit tests (pure modules) |
| `npm run test:smoke` | Launches VS Code and checks the extension activates (run `npm run build` first) |
| `npm run test:live` | Runs the extension against the demo server: connect, flag and event typos, quick fixes, hover, experiment card, references, CodeLens (needs `bash demo/start.sh` and `npm run build`) |
| `npm run package` | Builds the `.vsix` |

CI runs all of these on every push and pull request.

## How the code is organised

```
src/
  extension.ts          wires everything on activate
  config.ts             settings + secret storage
  session.ts            connect / sign out / refresh / active environment
  cache.ts              projects, environments, flags, states, metrics, experiments (pure)
  api/client.ts         the only module that calls Flagsmith (pure)
  detect/               flag-key patterns, the scanner, metric-event detection (pure)
  fuzzy.ts              "did you mean" suggestions (pure)
  format.ts             display helpers (pure)
  lifecycle/            clean-up engine, flag health, experiment results, splits (pure)
  features/             hover, diagnostics, quick fixes, wrap, A/B wrap, toggle, CodeLens,
                        workspace references, clean up, metrics, experiments
  views/                sidebar tree and status bar
test/unit/              Vitest tests for the pure modules
test/unit/fixtures/     real Flagsmith responses (no keys) for parser tests
test/smoke/             @vscode/test-electron smoke test and live suite
demo/                   Docker Compose Flagsmith (Experimentation on), seed, demo shop,
                        simulate.mjs traffic generator
```

Two rules keep the extension fast and safe:

1. **Editor features read only from the cache.** Hovers, diagnostics and CodeLens never
   call the network. Only `api/client.ts` talks to Flagsmith.
2. **The API key lives only in SecretStorage.** Never put it in settings, logs, error
   messages or test fixtures.

Pure modules (no `vscode` import) get unit tests. If you add logic, try to put it in a
pure module and test it there.

## Pull requests

- Keep each pull request focused on one change, and add or update tests.
- Use [Conventional Commits](https://www.conventionalcommits.org/) for messages,
  e.g. `feat(hover): show segment overrides`.
- Add a line under **Unreleased** in `CHANGELOG.md` for user-visible changes.
- Make sure `npm run lint && npm run typecheck && npm test` passes.

## Good first issues

Look for issues labelled `good first issue`. Ideas that are always welcome:

- Detection patterns for more SDKs (Go, Java, Ruby, .NET, Flutter).
- Wrap templates for more languages.
- Showing segment overrides in the hover card.

## Code of conduct

Be kind and assume good intent. Harassment of any kind isn't tolerated.

FlagLens is a community project and isn't affiliated with Flagsmith.
