// Launches a real VS Code with the built extension and runs the smoke suite.
// Usage: npm run build && npm run test:smoke   (on Linux CI wrap with xvfb-run -a)

const path = require('node:path');
const { runTests } = require('@vscode/test-electron');

async function main() {
  const root = path.resolve(__dirname, '../..');
  try {
    await runTests({
      extensionDevelopmentPath: root,
      extensionTestsPath: path.resolve(__dirname, 'suite.cjs'),
      launchArgs: [path.join(root, 'demo', 'shop'), '--disable-extensions', '--skip-welcome'],
    });
  } catch (err) {
    console.error('Smoke test failed:', err);
    process.exit(1);
  }
}

main();
