// Keyless demo entry point. Load only built-ins until the first install has finished.
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const windows = process.platform === 'win32';

function prerequisites() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 18)) throw new Error('Install Node.js 22.18 or newer.');

  const python = (windows ? ['py', 'python', 'python3'] : ['python3', 'python']).find(
    (cmd) => spawnSync(cmd, ['-c', 'import sys; sys.exit(sys.version_info < (3, 9))'], { stdio: 'ignore' }).status === 0,
  );
  if (!python) throw new Error('Install Python 3.9 or newer for the local accounting API.');

  // Match npm start's lockfile check without loading its live settings or launching its services.
  const installed = path.join(root, 'node_modules', '.package-lock.json');
  const missing = ['openai', 'pdfjs-dist'].some((name) => !existsSync(path.join(root, 'node_modules', name, 'package.json')));
  if (missing || !existsSync(installed) || statSync(path.join(root, 'package-lock.json')).mtimeMs > statSync(installed).mtimeMs) {
    console.log('Installing dependencies (npm ci)…');
    const result = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: root, stdio: 'inherit', shell: windows });
    if (result.status !== 0) throw new Error('Installation failed. Check npm and your connection, then run npm run demo again.');
  }
  return python;
}

async function demo() {
  const python = prerequisites();
  const { startMockApi, startTestApp } = await import('./harness.ts');
  const { createStubExtractor } = await import('./stub-extractor.ts');
  const reader = { ...createStubExtractor(), label: 'DEMO · Fixed sample readings · No AI calls or charges' };

  // Install handlers before starting the child so Ctrl+C during startup also cleans up.
  const stopped = new Promise<void>((resolve) => {
    process.on('SIGINT', () => resolve());
    process.on('SIGTERM', () => resolve());
  });
  const mock = await startMockApi(python);
  try {
    const session = await startTestApp(reader, { apiUrl: mock.url });
    try {
      if ((await session.app.accounting.invoices()).length !== 0) throw new Error('Expected an empty demo ledger.');
      console.log('\nInvoiceOps DEMO · Fixed sample readings · No API key or AI charges');
      console.log(`Open ${session.baseUrl}`);
      console.log('Upload the 12 files in invoices/ in filename order. Expect 7 ready, 4 held and 1 duplicate.');
      console.log('Open a row to compare it with the original. Confirmations go only to the empty demo ledger.');
      console.log('Press Ctrl+C to stop both services and discard the demo data.\n');
      await Promise.race([
        stopped,
        mock.exited.then(() => {
          throw new Error('The demo accounting API stopped unexpectedly.');
        }),
      ]);
    } finally {
      const closing = session.close();
      session.app.server.closeAllConnections();
      await closing;
    }
  } finally {
    mock.stop();
    await mock.exited;
  }
  console.log('Demo stopped. Temporary files and the demo ledger have been discarded.');
}

demo().catch((error) => {
  console.error('Cannot run the InvoiceOps demo.', error.message);
  process.exitCode = 1;
});
