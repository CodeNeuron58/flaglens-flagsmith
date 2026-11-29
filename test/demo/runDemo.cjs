// Runs the demo director in a clean VS Code window and (with --record) records the screen.
// Usage: node test/demo/runDemo.cjs <out-dir> [--record]

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { runTests } = require('@vscode/test-electron');

const root = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(root, '.demo-out'));
const record = process.argv.includes('--record');
fs.mkdirSync(out, { recursive: true });

const env = Object.fromEntries(
  fs
    .readFileSync(path.join(root, 'demo', '.flaglens-demo.env'), 'utf8')
    .split(/\r?\n/)
    .map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l.trim()))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);

// A clean profile: large text, no welcome page, no AI side panels, no update prompts.
const userData = path.join(root, '.vscode-test', 'demo-user-data');
fs.rmSync(userData, { recursive: true, force: true });
fs.mkdirSync(path.join(userData, 'User'), { recursive: true });
fs.writeFileSync(
  path.join(userData, 'User', 'settings.json'),
  JSON.stringify(
    {
      'window.zoomLevel': 1,
      'editor.fontSize': 15,
      'editor.minimap.enabled': false,
      'editor.inlineSuggest.enabled': false,
      'editor.hover.delay': 200,
      'workbench.startupEditor': 'none',
      'workbench.tips.enabled': false,
      'workbench.secondarySideBar.defaultVisibility': 'hidden',
      'workbench.colorTheme': 'Default Dark Modern',
      'window.commandCenter': false,
      'workbench.layoutControl.enabled': false,
      'chat.disableAIFeatures': true,
      'chat.commandCenter.enabled': false,
      'security.workspace.trust.enabled': false,
      'update.mode': 'none',
      'telemetry.telemetryLevel': 'off',
      'extensions.ignoreRecommendations': true,
      'git.enabled': false,
      'files.autoSave': 'off',
      'flaglens.refreshIntervalSeconds': 0,
    },
    null,
    2,
  ),
);

let ffmpeg;
function startRecording() {
  const started = Date.now();
  ffmpeg = spawn(
    'ffmpeg',
    ['-y', '-loglevel', 'error', '-f', 'gdigrab', '-framerate', '30', '-draw_mouse', '0', '-i', 'desktop',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '16', '-pix_fmt', 'yuv420p', path.join(out, 'raw.mp4')],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  );
  fs.writeFileSync(path.join(out, 'recording.json'), JSON.stringify({ started }));
}

function stopRecording() {
  return new Promise((resolve) => {
    if (!ffmpeg) return resolve();
    ffmpeg.on('close', resolve);
    ffmpeg.stdin.write('q');
    ffmpeg.stdin.end();
  });
}

async function main() {
  if (record) startRecording();
  try {
    await runTests({
      extensionDevelopmentPath: root,
      extensionTestsPath: path.resolve(__dirname, 'director.cjs'),
      launchArgs: [path.join(root, 'demo', 'shop'), '--disable-extensions', '--skip-welcome', '--skip-release-notes', `--user-data-dir=${userData}`],
      extensionTestsEnv: {
        DEMO_OUT: out,
        FLAGLENS_LIVE_URL: env.FLAGSMITH_URL || 'http://localhost:8000',
        FLAGLENS_LIVE_KEY: env.FLAGSMITH_ORG_API_KEY,
      },
    });
    console.log('Demo finished.');
  } catch (err) {
    console.error('Demo failed:', err);
    process.exitCode = 1;
  } finally {
    await stopRecording();
  }
}

main();
