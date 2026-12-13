// HTTP server: a small JSON API plus the static screens in public/. No framework; the routes
// are few enough to read in one place.

import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AccountingClient } from './accounting.ts';
import type { Config } from './config.ts';
import { type DocumentRow, STATUSES, Store } from './db.ts';
import type { Extractor } from './extraction/extractor.ts';
import { Pipeline, QueueFullError } from './pipeline.ts';
import { redact } from './redact.ts';
import { Registrar } from './registration.ts';
import { ReviewError, type ReviewInput, saveReview } from './review.ts';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const STATIC: Record<string, string> = { '/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css' };
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};
// Upload bodies above this are refused outright; anything up to it is stored and then checked
// against the real limits, so an oversized file still gets a recorded outcome.
const MAX_BODY = 50 * 1024 * 1024;

export interface App {
  store: Store;
  pipeline: Pipeline;
  registrar: Registrar;
  accounting: AccountingClient;
  server: ReturnType<typeof createServer>;
}

export function createApp(config: Config, extractor: Extractor): App {
  const store = new Store(path.join(config.dataDir, 'invoiceops.sqlite'));
  const accounting = new AccountingClient(config.accountingUrl, config.accountingKey, config.accountingTimeoutMs);
  const pipeline = new Pipeline(store, extractor, accounting, config);
  const registrar = new Registrar(store, pipeline, accounting);
  recoverAfterRestart(store, pipeline);

  const server = createServer(async (req, res) => {
    try {
      checkRequest(req);
      await route(req, res);
    } catch (error) {
      if (error instanceof RequestError) return send(res, error.status, { error: error.message });
      // Internal details go to the server log, not to the browser.
      console.error(redact(String(error instanceof Error ? error.stack : error)));
      send(res, 500, { error: 'Something went wrong in the app. See the server log.' });
    }
  });

  async function route(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const p = url.pathname;
    const docMatch = p.match(/^\/api\/documents\/(\d+)(\/[a-z]+)?$/);

    if (req.method === 'GET' && STATIC[p]) {
      const file = path.join(PUBLIC_DIR, STATIC[p]);
      res.writeHead(200, { ...PAGE_HEADERS, 'Content-Type': CONTENT_TYPES[path.extname(file)], 'Cache-Control': 'no-store' });
      return res.end(readFileSync(file));
    }

    if (req.method === 'GET' && p === '/api/status') {
      const reachable = await accounting.healthy();
      const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
      for (const d of store.documents()) counts[d.status]++;
      return send(res, 200, {
        model: {
          label: extractor.label,
          problem: extractor.missingConfiguration(),
          callsPerDay: config.modelCallsPerDay,
          callsLeftToday: pipeline.modelCallsLeftToday(),
        },
        accounting: { url: config.accountingUrl, reachable },
        counts,
      });
    }

    if (req.method === 'GET' && p === '/api/documents') {
      return send(
        res,
        200,
        store.documents().map((d) => summary(d, store.approval(d))),
      );
    }

    if (req.method === 'POST' && p === '/api/documents') {
      let name: string;
      try {
        name = decodeURIComponent(String(req.headers['x-file-name'] ?? 'upload'));
      } catch {
        throw new RequestError(400, 'The file name header is not valid URL encoding.');
      }
      const body = await readBody(req, MAX_BODY);
      if (!body) return send(res, 413, { error: `File is larger than ${MAX_BODY / 1024 / 1024} MB and was not accepted.` });
      try {
        return send(res, 200, pipeline.accept(name, body));
      } catch (error) {
        if (error instanceof QueueFullError) return send(res, 429, { error: error.message });
        throw error;
      }
    }

    if (req.method === 'GET' && p === '/api/partners') {
      try {
        return send(res, 200, await accounting.partners());
      } catch (error) {
        return send(res, 502, { error: error instanceof Error ? error.message : String(error) });
      }
    }

    if (req.method === 'POST' && p === '/api/register') {
      const { ids, revisions } = ((await readJson(req, 1024 * 1024)) ?? {}) as { ids?: unknown; revisions?: Record<number, string> };
      if (!Array.isArray(ids) || !ids.length || !ids.every((i) => Number.isInteger(i) && i > 0)) {
        throw new RequestError(400, 'Expected {"ids": [document numbers]}.');
      }
      return send(res, 200, await registrar.registerMany(ids, revisions ?? {}));
    }

    if (docMatch) {
      const id = Number(docMatch[1]);
      const action = docMatch[2];
      const doc = store.document(id);
      if (!doc) return send(res, 404, { error: 'No such document.' });

      if (req.method === 'GET' && !action) return send(res, 200, detail(doc));

      if (req.method === 'GET' && action === '/file') {
        // Served inline so the browser's own PDF or image viewer shows it.
        res.writeHead(200, { ...FILE_HEADERS, 'Content-Type': doc.media_type, 'Content-Disposition': 'inline' });
        return res.end(readFileSync(doc.stored_path));
      }

      if (req.method === 'POST' && action === '/review') {
        const input = (await readJson(req, 5 * 1024 * 1024)) as ReviewInput;
        const okShape =
          input &&
          typeof input === 'object' &&
          input.draft &&
          typeof input.draft === 'object' &&
          Array.isArray(input.draft.lines) &&
          Array.isArray(input.draft.taxRows) &&
          (input.reason === undefined || typeof input.reason === 'string') &&
          (input.acknowledge === undefined || Array.isArray(input.acknowledge)) &&
          (input.partnerCode == null || typeof input.partnerCode === 'string');
        if (!okShape) throw new RequestError(400, 'Expected {"draft": {...}, "reason": "...", "acknowledge": [...], "partnerCode": null}.');
        try {
          await saveReview(store, pipeline, id, input);
          return send(res, 200, detail(store.document(id) ?? doc));
        } catch (error) {
          if (error instanceof ReviewError) return send(res, error.status, { error: error.message });
          throw error;
        }
      }

      if (req.method === 'POST' && action === '/retry') {
        if (doc.status !== 'failed') return send(res, 400, { error: 'Only a failed document can be read again.' });
        try {
          pipeline.retry(id);
        } catch (error) {
          if (error instanceof QueueFullError) return send(res, 429, { error: error.message });
          throw error;
        }
        return send(res, 200, { queued: true });
      }

      if (req.method === 'POST' && action === '/recheck') {
        if (!['held', 'ready', 'duplicate'].includes(doc.status))
          return send(res, 400, { error: `A "${doc.status}" document is not re-checked.` });
        await pipeline.withLock(id, () => pipeline.evaluate(id, { persist: true }));
        return send(res, 200, detail(store.document(id) ?? doc));
      }
    }

    send(res, 404, { error: 'Not found' });
  }

  function detail(doc: DocumentRow) {
    const versions = store.versions(doc.id);
    const latest = versions.at(-1);
    const approval = store.approval(doc);
    return {
      ...summary(doc, approval),
      textLayer: doc.text_layer,
      pdfMarks: doc.pdf_marks ? JSON.parse(doc.pdf_marks) : [],
      failedOutput: doc.failed_output,
      draft: latest ? { ...JSON.parse(latest.draft), revision: approval.revision } : null,
      // The first converted draft with any defaults and masking. Used for comparison with references.
      firstReading: versions[0] ? JSON.parse(versions[0].draft) : null,
      versions: versions.map((v) => ({
        version: v.version,
        source: v.source,
        model: v.model,
        inputTokens: v.input_tokens,
        outputTokens: v.output_tokens,
        durationMs: v.duration_ms,
        reason: v.reason,
        changes: v.changes ? JSON.parse(v.changes) : null,
        createdAt: v.created_at,
      })),
      registrations: store.registrations(doc.id).map((r) => ({
        ...r,
        payload: JSON.parse(r.payload),
        response: r.response ? JSON.parse(r.response) : null,
        comparison: r.comparison ? JSON.parse(r.comparison) : null,
      })),
    };
  }

  return { store, pipeline, registrar, accounting, server };
}

function summary(d: DocumentRow, approval: ReturnType<Store['approval']>) {
  return {
    ...approval,
    id: d.id,
    fileName: d.file_name,
    mediaType: d.media_type,
    kind: d.kind,
    pages: d.pages,
    size: d.size,
    fingerprint: d.fingerprint,
    status: d.status,
    reason: d.reason,
    issues: JSON.parse(d.issues),
    supplier: d.supplier,
    partnerCode: d.partner_code,
    invoiceNumber: d.invoice_number,
    total: d.total,
    accountingId: d.accounting_id,
    processingMs: d.processing_ms,
    secondLookDone: !!d.second_look_done,
    createdAt: d.created_at,
    updatedAt: d.updated_at,
  };
}

/**
 * After a restart: files that were being read are read again (scope section 5 accepts a rerun),
 * and a registration that was sent but never answered becomes "registration unknown", never resent.
 */
function recoverAfterRestart(store: Store, pipeline: Pipeline) {
  const settled = new Set<number>();
  // 1. A document with a successful attempt is registered, whatever its status says (B1). Since the
  // fix both are written in one transaction; this also repairs a database written before it.
  for (const r of store.successfulRegistrations()) {
    settled.add(r.document_id);
    const doc = store.document(r.document_id);
    if (doc && doc.status !== 'registered')
      store.updateDocument(r.document_id, {
        status: 'registered',
        accounting_id: r.accounting_id,
        reason: `Registered as ${r.accounting_id} (restored after a restart from the recorded reply of the accounting system).`,
      });
  }
  // 2. An attempt sent (or about to be) with no recorded reply: it may or may not be in accounting.
  for (const r of store.pendingRegistrations()) {
    settled.add(r.document_id);
    const reason =
      "The app stopped while this was being sent. It may or may not have been registered. Check the accounting system's list; this app will not send it again.";
    store.completeRegistration(
      r.id,
      { outcome: 'unknown', http_status: null, response: null, accounting_id: null, error_code: null, comparison: null },
      {
        id: r.document_id,
        status: 'registration_unknown',
        reason,
        issues: [{ code: 'REGISTRATION_UNKNOWN', severity: 'hold', message: reason }],
      },
    );
  }
  // 3. Only then is anything still "processing" read or checked again.
  for (const d of store.documents()) {
    if (d.status === 'processing' && !settled.has(d.id)) pipeline.enqueue(d.id);
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { ...API_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

// Security headers (security sanity test S6). Every response: no MIME sniffing, no referrer.
const BASE_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
// The screens: only the app's own scripts, styles, images and frames; never framed by others.
const PAGE_HEADERS = {
  ...BASE_HEADERS,
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; frame-src 'self'; connect-src 'self'; " +
    "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
};
// A stored invoice file may be shown only inside the app's own review screen.
const FILE_HEADERS = { ...BASE_HEADERS, 'Content-Security-Policy': "frame-ancestors 'self'", 'X-Frame-Options': 'SAMEORIGIN' };
const API_HEADERS = { ...BASE_HEADERS, 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" };

/**
 * Refuses requests that did not come from the app's own screens (security sanity test S1, S2).
 * - Host must be 127.0.0.1, localhost or [::1] on this port: a page that rebinds its own domain
 *   to 127.0.0.1 (DNS rebinding) still sends its own name as Host, so it is refused.
 * - A state-changing request (anything but GET or HEAD) must carry X-InvoiceOps-Request: 1. A web
 *   page on another origin cannot add a custom header without the browser first asking this server
 *   (a CORS preflight), which the app never allows; plain forms cannot add headers at all.
 * - If such a request says where it comes from (Origin), it must be the app itself.
 * JSON bodies must also be sent as application/json (see readJson).
 */
function checkRequest(req: IncomingMessage) {
  const port = req.socket.localPort;
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`];
  if (!hosts.includes((req.headers.host ?? '').toLowerCase())) {
    throw new RequestError(421, 'This app only answers requests addressed to 127.0.0.1 or localhost on its own port.');
  }
  if (req.method === 'GET' || req.method === 'HEAD') return;
  const origin = req.headers.origin;
  if (origin !== undefined && !hosts.some((h) => origin.toLowerCase() === `http://${h}`)) {
    throw new RequestError(403, 'Requests from other web pages are refused.');
  }
  if (req.headers['x-invoiceops-request'] !== '1') {
    throw new RequestError(403, "Refused: this request did not come from the app's own screens.");
  }
}

/** A client error with a plain message, returned as 400 or 413 instead of 500. */
class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function readJson(req: IncomingMessage, limit: number): Promise<unknown> {
  // A browser sends text/plain across sites without asking first; JSON must say it is JSON.
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) {
    throw new RequestError(415, 'Request body must be sent as application/json.');
  }
  const body = await readBody(req, limit);
  if (!body) throw new RequestError(413, `Request body is larger than ${Math.round(limit / 1024)} KB.`);
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw new RequestError(400, 'Request body is not valid JSON.');
  }
}

async function readBody(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
