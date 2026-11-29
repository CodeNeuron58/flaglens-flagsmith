# Connect to Flagsmith

FlagLens works with any Flagsmith server: your own self-hosted one, or Flagsmith Cloud.

1. In the Flagsmith dashboard, open **Organisation Settings → API Keys** and create a key just for FlagLens.
2. Run **FlagLens: Connect to Flagsmith** and enter the server URL (for example `http://localhost:8000`) and the key.

The key is kept in VS Code's secret storage, never in your settings.

No server yet? From the FlagLens repository, `bash demo/start.sh` starts a self-hosted Flagsmith with demo flags.
