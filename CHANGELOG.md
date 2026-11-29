# Changelog

All notable changes to FlagLens are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-11-29

### Added

- **Connect** to any Flagsmith server (self-hosted or Flagsmith Cloud) with a URL and an
  Organisation API key. The key is kept in VS Code secret storage.
- **Flag explorer** sidebar: project → environments → flags with on/off icons and values,
  plus a **Flag health** row for unused and missing flags.
- **Status bar** showing the server and active environment, with a warning when the
  server can't be reached (cached data stays visible).
- **Hover card** on flag keys: state and value in every environment, description, A/B split,
  the experiment card, and links to toggle, find references, clean up or open the dashboard.
- **Typo and unknown-flag warnings** with "Did you mean …?" and "Create flag in Flagsmith"
  quick fixes.
- **Metric-event warnings** for `trackEvent` / `track_event` / `TrackEvent`: case-only
  mismatches (which never count) as errors, near misses with "Did you mean", and quick fixes
  to rename the event or create a metric for it.
- **Wrap selection in flag**: creates a flag (off by default) and wraps the code in the SDK
  check for JavaScript, TypeScript, React (JSX) or Python.
- **Wrap as A/B test**: creates a multivariate flag with a keyed variant and writes the
  experiment check (`getExperimentFlag`, `get_experiment_flag`) around both versions.
- **Create Experiment Metric** and **Start Experiment** (flag, metric, rollout and split).
- **Experiment card** with users, conversions, lift and chance to beat control per variant,
  honest "collecting data" and sample-ratio-mismatch states, **Refresh results** and
  **Roll out the winner**.
- **Find references** across the workspace (Shift+F12 on a flag key).
- **Clean up flag**: removes a flag's checks and keeps the chosen side (on, off, or one
  variation of an A/B check), through VS Code's Refactor Preview, then offers to archive the
  flag. Rolling out an experiment winner offers it straight away.
- **Experiment panel** (charts per variant, credible interval), an **Experiments** list and
  beaker icons in the sidebar, and a status bar item while experiments run.
- **Stale flags** (`flaglens.staleAfterDays`): marked in the sidebar, Flag health and with a
  clean-up CodeLens.
- CodeLens above `trackEvent` calls naming the metric that counts the event.
- **Toggle from the editor** with a confirmation, and a second one for production.
- **CodeLens** above flag checks, e.g. `on in dev · off in prod`.
- **Read-only mode** (`flaglens.readOnly`) and a **Get Started** walkthrough.
- Detection of Go and Java SDK calls and the experiment calls; custom detection patterns.
- One-command demo kit: self-hosted Flagsmith with Experimentation via Docker Compose, a seed
  script (flags, metric, running experiment), the demo shop and a traffic simulator.

### Security

- `flaglens.productionEnvironmentPattern` is user-settings only, and Restricted Mode ignores
  the workspace's server URL, dashboard URL and custom patterns.
- Writes keep the connection they started with, so a sign-out or reconnect mid-dialog never
  sends a change to the wrong server.

[Unreleased]: https://github.com/CodeNeuron58/flaglens-flagsmith/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/CodeNeuron58/flaglens-flagsmith/releases/tag/v0.1.0
