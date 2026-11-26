// Launches VS Code and runs the live suite against the server in demo/.flaglens-demo.env.
// Start it with: bash demo/start.sh (or docker compose + node demo/seed.mjs) first.

const fs = require('node:fs');
const path = require('node:path');
const { runTests } = require('@vscode/test-electron');

function readEnv(file) {
  const values = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match) values[match[1]] = match[2];
  }
  return values;
}

async function main() {
  const root = path.resolve(__dirname, '../..');
  const envFile = path.join(root, 'demo', '.flaglens-demo.env');
  if (!fs.existsSync(envFile)) {
    console.error('demo/.flaglens-demo.env not found. Run node demo/seed.mjs first.');
    process.exit(1);
  }
  const demo = readEnv(envFile);
  try {
    await runTests({
      extensionDevelopmentPath: root,
      extensionTestsPath: path.resolve(__dirname, 'live.cjs'),
      launchArgs: [
        path.join(root, 'demo', 'shop'),
        '--disable-extensions',
        '--skip-welcome',
        `--user-data-dir=${path.join(root, '.vscode-test', 'live-user-data')}`,
      ],
      extensionTestsEnv: {
        FLAGLENS_LIVE_URL: demo.FLAGSMITH_URL || 'http://localhost:8000',
        FLAGLENS_LIVE_KEY: demo.FLAGSMITH_ORG_API_KEY,
      },
    });
  } catch (err) {
    console.error('Live test failed:', err);
    process.exit(1);
  }
}

main();
