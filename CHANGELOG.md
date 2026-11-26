# Changelog

All notable changes to FlagLens are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-11-26

### Added

- **Connect** to any Flagsmith server (self-hosted or Flagsmith Cloud) with a URL and an
  Organisation API key. The key is kept in VS Code secret storage.
- **Flag explorer** sidebar: project → environments → flags with on/off icons and values.
- **Status bar** showing the server and active environment, with a warning when the
  server can't be reached (cached data stays visible).
- **Hover card** on flag keys: state and value in every environment, description,
  A/B split for multivariate flags, and a link to the dashboard.
- **Typo and unknown-flag warnings** with "Did you mean …?" and "Create flag in Flagsmith"
  quick fixes.
- **Wrap selection in flag**: creates a flag (off by default) and wraps the code in the SDK
  check for JavaScript, TypeScript, React (JSX) or Python.
- **Toggle from the editor** with a confirmation, and a second one for production.
- **CodeLens** above flag checks, e.g. `on in dev · off in prod`.
- Custom detection patterns for in-house wrapper functions.
- One-command demo kit: self-hosted Flagsmith via Docker Compose, seed script and demo shop.

[Unreleased]: https://github.com/CodeNeuron58/flaglens-flagsmith/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/CodeNeuron58/flaglens-flagsmith/releases/tag/v0.1.0
