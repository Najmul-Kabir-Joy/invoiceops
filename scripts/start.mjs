// The one start command: `npm start`.
// Uses only Node's built-in modules, so it runs before dependencies are installed.
//  1. Checks the Node version and loads .env if present.
//  2. Installs dependencies if they are missing or out of date.
//  3. Uses an accounting API that already answers at ACCOUNTING_API_URL, or starts the bundled
//     accounting_api.py (which always listens on port 8080).
//  4. Starts the app.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIN_NODE = [22, 18];
const isWindows = process.platform === 'win32';
const children = [];

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  stopChildren();
  process.exit(1);
}

function stopChildren() {
  for (const child of children) if (child.exitCode === null) child.kill();
}

// 1. Node version and settings
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < MIN_NODE[0] || (major === MIN_NODE[0] && minor < MIN_NODE[1])) {
  fail(`Node ${MIN_NODE.join('.')} or newer is required (this is ${process.versions.node}).`);
}
const envFile = path.join(ROOT, '.env');
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
  // .env holds the model key. Only its permissions are checked; nothing from it is printed.
  if (!isWindows && (statSync(envFile).mode & 0o077) !== 0) {
    console.warn('Warning: .env can be read by other users on this computer. Make it private with: chmod 600 .env');
  }
}
const apiUrl = (process.env.ACCOUNTING_API_URL || 'http://localhost:8080').replace(/\/+$/, '');

// 2. Dependencies. npm writes node_modules/.package-lock.json on every install, so if
// package-lock.json is newer than it, the installed packages are out of date.
const installed = path.join(ROOT, 'node_modules', '.package-lock.json');
const lock = path.join(ROOT, 'package-lock.json');
if (!existsSync(installed) || statSync(lock).mtimeMs > statSync(installed).mtimeMs) {
  console.log('Installing dependencies (npm ci)…');
  const result = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: ROOT, stdio: 'inherit', shell: isWindows });
  if (result.status !== 0) fail('Installing dependencies failed; see the npm output above.');
}

// 3. Accounting API
async function apiAnswers() {
  try {
    const res = await fetch(`${apiUrl}/health`, { signal: AbortSignal.timeout(2000) });
    const body = await res.json();
    return body?.success === true;
  } catch {
    return false;
  }
}

function findPython() {
  for (const cmd of isWindows ? ['py', 'python', 'python3'] : ['python3', 'python']) {
    const r = spawnSync(cmd, ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])'], { encoding: 'utf8', shell: isWindows });
    if (r.status === 0) {
      const [maj, min] = r.stdout.trim().split('.').map(Number);
      if (maj > 3 || (maj === 3 && min >= 9)) return cmd;
    }
  }
  return null;
}

if (await apiAnswers()) {
  console.log(`Using the accounting API already running at ${apiUrl}.`);
} else {
  const u = new URL(apiUrl);
  const isBundledAddress = ['localhost', '127.0.0.1'].includes(u.hostname) && (u.port || '80') === '8080';
  if (!isBundledAddress) {
    fail(
      `No accounting API answers at ${apiUrl}. Start it there, or remove ACCOUNTING_API_URL from .env to use the bundled one on port 8080.`,
    );
  }
  const python = findPython();
  if (!python) fail('Python 3.9 or newer is needed to run the bundled accounting API (accounting_api.py).');
  console.log('Starting the bundled accounting API (accounting_api.py) on 127.0.0.1:8080…');
  // accounting_api.py is used unchanged, but its own main() listens on every network interface.
  // scripts/serve_accounting_api.py imports the module and serves its Handler on 127.0.0.1 only,
  // so other machines on the same network cannot reach it (security sanity test S7).
  const api = spawn(python, [path.join(ROOT, 'scripts', 'serve_accounting_api.py')], {
    cwd: ROOT,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  });
  children.push(api);
  let exitCode = null;
  api.on('exit', (code) => {
    exitCode = code ?? -1;
  });
  // Why it could not start, from the wrapper's exit code (Lead QA A1).
  const BIND_ERRORS = {
    3: 'Port 8080 is already in use by another program, which is not the accounting API. Stop that program, or run the accounting API elsewhere and set ACCOUNTING_API_URL in .env.',
    4: 'Permission to open port 8080 was refused (by the operating system or a sandbox). Allow this program to listen on 127.0.0.1:8080, or run the accounting API elsewhere and set ACCOUNTING_API_URL in .env.',
  };
  for (let i = 0; i < 50 && !(await apiAnswers()); i++) {
    if (exitCode !== null)
      fail(BIND_ERRORS[exitCode] ?? `The bundled accounting API stopped at once (Python exit code ${exitCode}); see any message above.`);
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!(await apiAnswers())) fail('The bundled accounting API did not start answering on port 8080.');
  console.log('Note: the bundled accounting API keeps registrations in memory; restarting it clears them.');
}

// 4. The app
const app = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/main.ts'], {
  cwd: ROOT,
  stdio: 'inherit',
  env: process.env,
});
children.push(app);
app.on('exit', (code) => {
  stopChildren();
  process.exit(code ?? 0);
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopChildren();
    process.exit(0);
  });
}
