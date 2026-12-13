// Entry point of the app. Started by scripts/start.mjs (npm start), which loads .env and makes
// sure the accounting API is running. The extractor is always the real model adapter.

import { mkdirSync } from 'node:fs';
import { createApp } from './app.ts';
import { type Config, ConfigError, loadConfig } from './config.ts';
import { createOpenAIExtractor } from './extraction/openai.ts';

let config: Config;
try {
  config = loadConfig();
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.error(`Cannot start: ${error.message}`);
  process.exit(1);
}
// Files this app creates are readable by this user only (security sanity test S8).
process.umask(0o077);
mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
const extractor = createOpenAIExtractor(config.openaiApiKey, config.openaiModel, config.openaiReasoningEffort);
const app = createApp(config, extractor);

app.server.listen(config.appPort, '127.0.0.1', () => {
  console.log(`InvoiceOps is running at http://localhost:${config.appPort}`);
  console.log(`  Accounting API: ${config.accountingUrl}`);
  console.log(`  Model: ${extractor.label}`);
  const missing = extractor.missingConfiguration();
  if (missing) console.log(`  NOTE: ${missing} Files can be uploaded, but each will end as "failed" until a key is set.`);
});

app.server.on('error', (error: NodeJS.ErrnoException) => {
  console.error(
    error.code === 'EADDRINUSE' ? `Port ${config.appPort} is already in use. Set APP_PORT in .env to another port.` : error.message,
  );
  process.exit(1);
});
