// All settings come from the environment (.env is loaded by scripts/start.mjs).
// Defaults for the accounting API are the values given in the brief.

import path from 'node:path';

export interface Config {
  appPort: number;
  dataDir: string;
  accountingUrl: string;
  accountingKey: string;
  openaiApiKey: string | undefined;
  openaiModel: string;
  // Sent as reasoning.effort; null leaves the field out (for models without reasoning).
  openaiReasoningEffort: string | null;
  // Limits for uploaded files, set by this app: OpenAI accepts files under 50 MB (and 50 MB per
  // request); 20 MB leaves room for the base64 encoding. The page limit keeps one file to one
  // reasonable request. Images have no byte limit at OpenAI; they are resized to a patch budget.
  maxFileBytes: number;
  maxPdfPages: number;
  // How many files are read by the model at the same time.
  workers: number;
  // How many files may wait to be read; beyond this an upload is refused (each one costs a model call).
  maxQueuedFiles: number;
  // Most model calls (first readings and second looks together) per local calendar day (B2).
  modelCallsPerDay: number;
  // How long to wait for the accounting API before calling a registration "unknown".
  accountingTimeoutMs: number;
}

/** A setting that cannot be used; start-up stops with this plain message. */
export class ConfigError extends Error {}

/** A whole number of 1 or more, or the default when the setting is absent or empty (L7). */
function positiveInt(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  if (!/^[0-9]+$/.test(raw) || Number(raw) < 1 || !Number.isSafeInteger(Number(raw)))
    throw new ConfigError(
      `${name} must be a whole number of 1 or more; it is set to "${raw.slice(0, 40)}". Fix it in .env and start again.`,
    );
  return Number(raw);
}

/** OPENAI_REASONING_EFFORT: absent means medium; empty or "none" means the field is left out. */
function reasoningEffort(env: NodeJS.ProcessEnv): string | null {
  const raw = env.OPENAI_REASONING_EFFORT;
  if (raw === undefined) return 'medium';
  const value = raw.trim().toLowerCase();
  if (!value || value === 'none') return null;
  if (!/^[a-z]{1,20}$/.test(value))
    throw new ConfigError(`OPENAI_REASONING_EFFORT must be a single word such as low, medium or high, or empty or "none".`);
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const appPort = positiveInt(env, 'APP_PORT', 3100);
  if (appPort > 65535) throw new ConfigError(`APP_PORT must be a port number from 1 to 65535; it is set to "${appPort}".`);
  return {
    appPort,
    dataDir: path.resolve(env.DATA_DIR || 'data'),
    accountingUrl: (env.ACCOUNTING_API_URL || 'http://localhost:8080').replace(/\/+$/, ''),
    accountingKey: env.ACCOUNTING_API_KEY || 'demo-key-1234',
    openaiApiKey: env.OPENAI_API_KEY?.trim() || undefined,
    // Chosen by the user and supported by the first live run (D9); set OPENAI_MODEL to use another.
    openaiModel: env.OPENAI_MODEL?.trim() || 'gpt-6-luna',
    openaiReasoningEffort: reasoningEffort(env),
    maxFileBytes: 20 * 1024 * 1024,
    maxPdfPages: 20,
    workers: positiveInt(env, 'WORKERS', 2),
    maxQueuedFiles: positiveInt(env, 'MAX_QUEUED_FILES', 50),
    modelCallsPerDay: positiveInt(env, 'MODEL_CALLS_PER_DAY', 500),
    accountingTimeoutMs: positiveInt(env, 'ACCOUNTING_TIMEOUT_MS', 10000),
  };
}
