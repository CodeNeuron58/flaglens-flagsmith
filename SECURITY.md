# Security policy

## Reporting a vulnerability

Please **don't open a public issue** for security problems. Report them privately through
[GitHub's private vulnerability reporting](https://github.com/CodeNeuron58/flaglens-flagsmith/security/advisories/new)
(Security tab → Report a vulnerability). You'll get a reply within a few days.

Please include what you found, how to reproduce it, and which version of FlagLens you used.
**Never include a real Flagsmith API key** in a report.

## How FlagLens handles your data

- Your Flagsmith API key is stored in VS Code's secret storage (your OS keychain), per server,
  and is never written to settings, logs or error messages.
- FlagLens only talks to the Flagsmith server URL you enter, and collects no telemetry.
- In Restricted Mode (untrusted folders), FlagLens ignores the workspace's server URL, dashboard
  URL and custom detection patterns.

## Supported versions

Security fixes go into the latest release on the VS Code Marketplace and Open VSX.
