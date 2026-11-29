<p align="center">
  <img src="media/icon.png" width="96" alt="FlagLens icon">
</p>

<h1 align="center">FlagLens for Flagsmith</h1>

<p align="center">
  Live Flagsmith flag states, typo warnings and one-click flag creation, right inside VS Code.<br>
  Built for <b>self-hosted Flagsmith</b>; works with Flagsmith Cloud too.
</p>

<p align="center">
  <a href="https://github.com/CodeNeuron58/flaglens-flagsmith/actions/workflows/ci.yml"><img src="https://github.com/CodeNeuron58/flaglens-flagsmith/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-BSD--3--Clause-blue.svg" alt="BSD-3-Clause"></a>
</p>

<!-- Hero GIF: a typo being caught. Record and save as media/hero.gif (under 5 MB), then uncomment:
<p align="center"><img src="media/hero.gif" alt="FlagLens catching a flag-name typo" width="800"></p>
-->

A mistyped flag name doesn't crash anything. The SDK quietly returns `false`, and your new
feature never ships. FlagLens reads your flags from your Flagsmith server and checks every
flag key as you type:

```js
const flags = await flagsmith.getEnvironmentFlags();
if (flags.isFeatureEnabled('new_chekout')) {
//                          ~~~~~~~~~~~ Unknown Flagsmith flag "new_chekout". Did you mean "new_checkout"?
```

> FlagLens is a **community extension**. It isn't made, endorsed or supported by Flagsmith.

## Features

- **Flag explorer.** A sidebar listing your project's environments and flags, with on/off
  icons and values.
- **Hover card.** Hover any flag key to see its state and value in every environment, its
  description, the A/B split of multivariate flags, and a link to the dashboard.
- **Typo and unknown-flag warnings.** Flag keys that don't exist get a yellow squiggle. Quick
  fixes offer **Change to '…'** (closest match) and **Create flag in Flagsmith**.
- **Wrap selection in flag** (`Ctrl+Alt+F` / `Cmd+Alt+F`). Select code, type a flag name:
  FlagLens creates the flag (off everywhere) and wraps the code in the right SDK check for
  JavaScript, TypeScript, React (JSX) or Python.
- **Toggle from the editor.** Turn a flag on or off per environment from the sidebar, hover
  or CodeLens. It always asks first, and production asks twice.
- **CodeLens.** A line above each flag check, e.g. `new_checkout: on in dev · off in staging · off in prod`.
- **Status bar.** Shows the server and active environment, and turns into a warning if the
  server goes down. Cached data stays visible.

Hovers, warnings and CodeLens read from an in-memory cache that refreshes every 60 seconds,
so they never wait on the network.

<!-- Feature GIFs (each under 5 MB): media/sidebar.gif, media/hover.gif, media/quickfix.gif,
     media/wrap.gif, media/toggle.gif -->

## How FlagLens uses Flagsmith

Flagsmith is the source of truth for everything FlagLens shows and changes. It talks to the
**Flagsmith Admin API** (`/api/v1`) of the server you connect to, built and tested against a
**self-hosted Flagsmith** running in Docker, with an Organisation API key sent as
`Authorization: Api-Key …`.

| When | Admin API call |
| --- | --- |
| Connect (checks the key) | `GET /projects/` |
| Every refresh (on connect, on **Refresh**, every 60 s) | `GET /projects/`, `GET /environments/?project={id}`, `GET /projects/{id}/features/`, then `GET /environments/{env key}/featurestates/` for each environment |
| Create a flag (command, quick fix, wrap) | `POST /projects/{id}/features/` (created **off**) |
| Toggle a flag | `PATCH /environments/{env key}/featurestates/{id}/`, or, in environments with feature versioning, `POST /environments/{env id}/features/{feature id}/versions/` with `publish_immediately` |

Everything else (hover cards, typo warnings, CodeLens, the sidebar) reads FlagLens' in-memory
copy of that data, so typing never waits on the network. Lists are paginated and followed to
the end, so large projects load fully.

Your app still reads flags with the normal Flagsmith SDKs; FlagLens reads the same flag keys
out of your code so it can tell you when one doesn't exist in Flagsmith.

## Install

- **From a release:** download `flaglens-flagsmith-<version>.vsix` from
  [GitHub Releases](https://github.com/CodeNeuron58/flaglens-flagsmith/releases), then run
  **Extensions: Install from VSIX…** in VS Code, or:
  ```bash
  code --install-extension flaglens-flagsmith-0.1.0.vsix
  ```
- **VS Code Marketplace and Open VSX:** coming soon.

## Quick start

### Try the demo (one command)

Needs Docker and Node.js 18+. On Windows, run it in **Git Bash** or **WSL** (it's a Bash script).

```bash
git clone https://github.com/CodeNeuron58/flaglens-flagsmith.git
cd flaglens-flagsmith
bash demo/start.sh
```

This starts a self-hosted Flagsmith on <http://localhost:8000>, seeds a **Demo Shop** project
(Development, Staging and Production environments, five flags), creates an Organisation API
key, and runs the demo shop on <http://localhost:3000>. The API key is written to
`demo/.flaglens-demo.env` (git-ignored).

> The demo uses a fixed demo login and is meant for your own machine only. Don't expose it
> on a public network.

Then in VS Code:

1. Run **FlagLens: Connect to Flagsmith** from the Command Palette.
2. Server URL: `http://localhost:8000`. API key: the `FLAGSMITH_ORG_API_KEY` value from
   `demo/.flaglens-demo.env`.
3. Open `demo/shop/server.js` and find the typo.

Stop the server with `docker compose -f demo/docker-compose.yml down` (add `-v` to wipe its data).

### Use your own Flagsmith

1. In the Flagsmith dashboard, open **Organisation Settings → API Keys** and create a key.
2. Run **FlagLens: Connect to Flagsmith** and enter your server URL (for example
   `https://flagsmith.example.com`, or `https://api.flagsmith.com` for Flagsmith Cloud) and the key.
3. If your organisation has several projects, pick one. Switch later with
   **FlagLens: Select Project**.

## Commands

| Command | What it does |
| --- | --- |
| FlagLens: Connect to Flagsmith | Set the server URL and API key |
| FlagLens: Sign Out | Remove the stored API key |
| FlagLens: Refresh Flags | Reload flags now |
| FlagLens: Select Environment | Choose the environment shown in the status bar |
| FlagLens: Select Project | Choose the project to work with |
| FlagLens: Create Flag | Create a flag, off in every environment |
| FlagLens: Toggle Flag | Turn a flag on or off in one environment |
| FlagLens: Wrap Selection in Flag | Create a flag and wrap the selected code in it |
| FlagLens: Show Log | Open the FlagLens output channel |

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `flaglens.serverUrl` | `""` | Flagsmith server URL. Set by **Connect**. |
| `flaglens.dashboardUrl` | `""` | Dashboard URL for links. Empty = derived from the server URL. |
| `flaglens.refreshIntervalSeconds` | `60` | Auto-refresh interval; `0` turns it off. |
| `flaglens.productionEnvironmentPattern` | `prod\|live` | Regex for environments that need a second confirmation to toggle. |
| `flaglens.languages` | JS, JSX, TS, TSX, Python, Go, Java | Language IDs to scan. |
| `flaglens.detection.useDefaultPatterns` | `true` | Detect the standard SDK calls. |
| `flaglens.detection.customPatterns` | `[]` | Extra regexes for in-house wrappers. |
| `flaglens.diagnostics.enabled` | `true` | Warn about unknown flag keys. |
| `flaglens.diagnostics.requireFlagsmithReference` | `true` | Only warn in files that mention `flagsmith`. |
| `flaglens.codeLens.enabled` | `true` | Show the state summary above flag checks. |
| `flaglens.readOnly` | `false` | Look, don't touch: hides and blocks toggle, create and wrap. |

## Supported SDK calls

| SDK | Calls detected |
| --- | --- |
| JavaScript / React client | `flagsmith.hasFeature('key')`, `flagsmith.getValue('key')`, `useFlags(['key', …])` |
| Node.js server | `flags.isFeatureEnabled('key')`, `flags.getFeatureValue('key')`, `flags.getFlag('key')` |
| Python | `flags.is_feature_enabled("key")`, `flags.get_feature_value("key")`, `flags.get_flag("key")` |
| Go | `flags.IsFeatureEnabled("key")`, `flags.GetFeatureValue("key")`, `flags.GetFlag("key")` |
| Java | `flags.isFeatureEnabled("key")`, `flags.getFeatureValue("key")` |
| Experiments (any SDK) | `getExperimentFlag('key')`, `useExperiment('key')`, `get_experiment_flag("key")`, `GetExperimentFlag(ctx, "key", …)` |

Keys can use single quotes, double quotes or backticks, and contain letters, numbers, `_`,
`.` and `-`.

### Custom patterns

Wrap Flagsmith in your own helper? Add a regular expression with a named group `key`:

```jsonc
// settings.json
"flaglens.detection.customPatterns": [
  "isOn\\(\\s*[\"'](?<key>[\\w.-]+)[\"']"
]
```

Without a `key` group, the last capturing group is used. To match a list of keys, capture the
list contents in a group named `list` (each quoted string inside becomes a key).

## Security and privacy

- The API key is stored in VS Code **secret storage** (your OS keychain), per server. It is
  never written to `settings.json`, logs or error messages.
- FlagLens only talks to the server URL you enter, using the Flagsmith Admin API with an
  `Authorization: Api-Key …` header.
- FlagLens collects **no telemetry**.
- Changes (create, toggle) always go through a command you run, and toggles ask for
  confirmation.
- A repository can't weaken this: `flaglens.productionEnvironmentPattern` is read from
  your user settings only, and in Restricted Mode (an untrusted folder) FlagLens ignores
  the workspace's `serverUrl`, `dashboardUrl` and `detection.customPatterns`.

- Want to look without being able to change anything? Turn on **`flaglens.readOnly`**: hovers,
  warnings and the sidebar keep working, and every action that writes to Flagsmith is hidden
  and blocked.

FlagLens needs an **Organisation API key**, which can change anything in that organisation.
Create a dedicated key just for FlagLens (Organisation Settings → API Keys), preferably in an
organisation that holds only the projects you work on, and revoke it when you no longer need
it. Never paste it into a screenshot, a video or an issue.

## Known limitations

- Toggling in environments that use **v2 feature versioning** goes through the versioning API
  and publishes a new version immediately.
- Segment and identity overrides aren't shown or edited.
- Open-source self-hosted Flagsmith allows one project; FlagLens handles several for Cloud and
  Enterprise users.

## Roadmap

- Experiment results (win probability, lift, "roll out winner") in the hover card
- More SDKs: Go, Java, Ruby, .NET, Flutter
- Segment overrides in the hover card

Ideas and bug reports are welcome in [issues](https://github.com/CodeNeuron58/flaglens-flagsmith/issues).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, tests and the code layout. Issues labelled
`good first issue` are a good place to start.

## License

[BSD-3-Clause](LICENSE), the same licence as Flagsmith.

FlagLens is an independent community project, not affiliated with or endorsed by Flagsmith.
"Flagsmith" is used only to describe compatibility.
