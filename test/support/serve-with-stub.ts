// TEST ONLY. Serves the screens with the stub in place of the model, to click through them
// without a model key. Every reading it shows is hand-written test data, and the page header
// says so ("TEST STUB"). Never use its output as evidence of what the model does.
//
//   node --disable-warning=ExperimentalWarning test/support/serve-with-stub.ts
//
// Needs the accounting API running (python3 accounting_api.py). Data goes to a temporary folder.

import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../../src/app.ts';
import { loadConfig } from '../../src/config.ts';
import { createStubExtractor } from './stub-extractor.ts';

const port = Number(process.env.STUB_PORT || 3200);
const config = loadConfig({ ...process.env, DATA_DIR: mkdtempSync(path.join(os.tmpdir(), 'invoiceops-stub-')), WORKERS: '1' });
const app = createApp(config, createStubExtractor());
app.server.listen(port, '127.0.0.1', () => {
  console.log(`TEST STUB server at http://localhost:${port} (data in ${config.dataDir}; accounting API ${config.accountingUrl})`);
});
