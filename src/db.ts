// Storage: SQLite (Node's built-in node:sqlite, so nothing needs compiling) plus the original
// files on disk. Everything survives a restart.

import { createHash } from 'node:crypto';
import { chmodSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { InvoicePayload } from './accounting.ts';
import type { Issue } from './checks.ts';
import type { Draft } from './convert.ts';
import { normInvoiceNumber } from './normalise.ts';
import { redact } from './redact.ts';

export type Status = 'processing' | 'ready' | 'held' | 'duplicate' | 'registered' | 'registration_unknown' | 'failed';
/** Final statuses: nothing moves a document out of them. */
export const FINAL_STATUSES: ReadonlySet<Status> = new Set(['registered', 'registration_unknown']);
export const STATUSES: Status[] = ['processing', 'ready', 'held', 'duplicate', 'registered', 'registration_unknown', 'failed'];

export interface DocumentRow {
  id: number;
  fingerprint: string;
  file_name: string;
  media_type: string;
  /** 'text_pdf' | 'scan_pdf' | 'image', decided from the file's content. */
  kind: string | null;
  size: number;
  pages: number | null;
  stored_path: string;
  text_layer: string | null;
  status: Status;
  reason: string | null;
  issues: string; // JSON Issue[]
  partner_code: string | null;
  supplier: string | null;
  invoice_number: string | null;
  total: number | null;
  duplicate_key: string | null;
  similar_key: string | null;
  /** Raw model output that did not fit the expected structure, kept for inspection. */
  failed_output: string | null;
  /** Why the PDF's embedded text was or was not taken as the document's own text. */
  text_layer_note: string | null;
  /** JSON PdfMark[]: annotations found on a PDF's pages at intake. */
  pdf_marks: string | null;
  second_look_failure: string | null;
  /** When the first extraction finished; decides which of two copies came first. */
  extracted_at: string | null;
  second_look_done: number;
  processing_ms: number | null;
  accounting_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface VersionRow {
  id: number;
  document_id: number;
  version: number;
  source: 'model' | 'second_look' | 'reviewer';
  draft: string; // JSON Draft
  model_output: string | null;
  model: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  duration_ms: number | null;
  reason: string | null;
  changes: string | null; // JSON string[]
  created_at: string;
}

export interface RegistrationRow {
  id: number;
  document_id: number;
  version: number;
  payload: string;
  outcome: 'pending' | 'registered' | 'rejected' | 'unknown';
  http_status: number | null;
  response: string | null;
  accounting_id: string | null;
  error_code: string | null;
  comparison: string | null;
  sent_at: string;
  finished_at: string | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY,
  fingerprint TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  media_type TEXT NOT NULL,
  kind TEXT,
  size INTEGER NOT NULL,
  pages INTEGER,
  stored_path TEXT NOT NULL,
  text_layer TEXT,
  status TEXT NOT NULL,
  reason TEXT,
  issues TEXT NOT NULL DEFAULT '[]',
  partner_code TEXT,
  supplier TEXT,
  invoice_number TEXT,
  total INTEGER,
  duplicate_key TEXT,
  similar_key TEXT,
  failed_output TEXT,
  text_layer_note TEXT,
  pdf_marks TEXT,
  second_look_failure TEXT,
  extracted_at TEXT,
  second_look_done INTEGER NOT NULL DEFAULT 0,
  processing_ms INTEGER,
  accounting_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS versions (
  id INTEGER PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES documents(id),
  version INTEGER NOT NULL,
  source TEXT NOT NULL,
  draft TEXT NOT NULL,
  model_output TEXT,
  model TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  duration_ms INTEGER,
  reason TEXT,
  changes TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (document_id, version)
);
CREATE TABLE IF NOT EXISTS registrations (
  id INTEGER PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES documents(id),
  version INTEGER NOT NULL,
  payload TEXT NOT NULL,
  outcome TEXT NOT NULL,
  http_status INTEGER,
  response TEXT,
  accounting_id TEXT,
  error_code TEXT,
  comparison TEXT,
  sent_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE TABLE IF NOT EXISTS model_calls (
  id INTEGER PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES documents(id),
  kind TEXT NOT NULL,
  day TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS model_calls_day ON model_calls(day);`;

const now = () => new Date().toISOString();

/** The local calendar day, YYYY-MM-DD, used to count model calls per day (B2). */
export function localDay(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
/** Every stored string passes through redact(), so a credential can never be written to disk. */
const clean = <T>(value: T): T => (typeof value === 'string' ? (redact(value) as T) : value);

export class Store {
  readonly db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
    // Column added after the first release; older databases get it here.
    const columns = this.db.prepare('PRAGMA table_info(documents)').all() as { name: string }[];
    if (!columns.some((c) => c.name === 'text_layer_note')) this.db.exec('ALTER TABLE documents ADD COLUMN text_layer_note TEXT');
    if (!columns.some((c) => c.name === 'pdf_marks')) this.db.exec('ALTER TABLE documents ADD COLUMN pdf_marks TEXT');
    if (!columns.some((c) => c.name === 'second_look_failure')) this.db.exec('ALTER TABLE documents ADD COLUMN second_look_failure TEXT');
    // The database holds every reading and payload: readable by this user only (S8).
    for (const f of [file, `${file}-wal`, `${file}-shm`]) if (existsSync(f)) chmodSync(f, 0o600);
  }

  close() {
    this.db.close();
  }

  // --- model calls (daily ceiling, B2): every attempted call is recorded before it is made ---

  recordModelCall(documentId: number, kind: 'model' | 'second_look', day = localDay()) {
    this.db.prepare('INSERT INTO model_calls (document_id, kind, day, created_at) VALUES (?, ?, ?, ?)').run(documentId, kind, day, now());
  }

  modelCallsOn(day = localDay()): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM model_calls WHERE day = ?').get(day) as { n: number }).n;
  }

  // --- documents ---

  insertDocument(d: Pick<DocumentRow, 'fingerprint' | 'file_name' | 'media_type' | 'size' | 'stored_path'>): number {
    const t = now();
    const result = this.db
      .prepare(
        `INSERT INTO documents (fingerprint, file_name, media_type, size, stored_path, status, reason, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'processing', 'waiting to be read', ?, ?)`,
      )
      .run(d.fingerprint, d.file_name, d.media_type, d.size, d.stored_path, t, t);
    return Number(result.lastInsertRowid);
  }

  byFingerprint(fingerprint: string): DocumentRow | undefined {
    return this.db.prepare('SELECT * FROM documents WHERE fingerprint = ?').get(fingerprint) as DocumentRow | undefined;
  }

  document(id: number): DocumentRow | undefined {
    return this.db.prepare('SELECT * FROM documents WHERE id = ?').get(id) as DocumentRow | undefined;
  }

  documents(): DocumentRow[] {
    return this.db.prepare('SELECT * FROM documents ORDER BY id').all() as unknown as DocumentRow[];
  }

  /**
   * Updates a document. A status change never moves a document out of a final status:
   * "registered" and "registration unknown" are permanent, whatever the caller asks. This rule is
   * here, in the database layer, because it must hold for every writer, including the few that
   * run outside the per-document lock (the error handler of the processing queue, restart
   * recovery). Returns false if nothing was written.
   */
  updateDocument(id: number, fields: Partial<Omit<DocumentRow, 'id'>>): boolean {
    const keys = Object.keys(fields);
    if (!keys.length) return true;
    const sets = keys.map((k) => `${k} = ?`).join(', ');
    const values = keys.map((k) => clean((fields as Record<string, unknown>)[k] ?? null)) as (string | number | null)[];
    const finalGuard = 'status' in fields ? ` AND status NOT IN ('registered', 'registration_unknown')` : '';
    const result = this.db.prepare(`UPDATE documents SET ${sets}, updated_at = ? WHERE id = ?${finalGuard}`).run(...values, now(), id);
    return Number(result.changes) === 1;
  }

  /** Sets the status (and reason, issues). See updateDocument for the final-status rule. */
  setStatus(id: number, status: Status, reason: string | null, issues?: Issue[]): boolean {
    return this.updateDocument(id, { status, reason, ...(issues ? { issues: JSON.stringify(issues) } : {}) });
  }

  /**
   * Moves a document from one status to another only if it is still in the first one.
   * Returns false if someone else got there first; this is what stops a double click
   * from sending the same invoice twice.
   */
  claim(id: number, from: Status, to: Status, reason: string): boolean {
    const result = this.db
      .prepare('UPDATE documents SET status = ?, reason = ?, updated_at = ? WHERE id = ? AND status = ?')
      .run(to, reason, now(), id, from);
    return Number(result.changes) === 1;
  }

  // --- versions (the first extraction is never changed; later ones are added) ---

  addVersion(v: Omit<VersionRow, 'id' | 'version' | 'created_at' | 'draft'> & { draft: Draft }): number {
    const latest = this.latestVersion(v.document_id);
    const version = (latest?.version ?? 0) + 1;
    this.db
      .prepare(
        `INSERT INTO versions (document_id, version, source, draft, model_output, model, input_tokens, output_tokens, duration_ms, reason, changes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        v.document_id,
        version,
        v.source,
        JSON.stringify(v.draft, (_key, value) => clean(value)),
        clean(v.model_output),
        v.model,
        v.input_tokens,
        v.output_tokens,
        v.duration_ms,
        clean(v.reason),
        clean(v.changes),
        now(),
      );
    return version;
  }

  /** The values and evidence actually displayed, including rechecks that add no draft version. */
  revision(doc: DocumentRow): string {
    return this.approval(doc).revision;
  }

  approval(doc: DocumentRow) {
    const row = this.db
      .prepare(`SELECT version AS v, json_extract(draft,'$.issueDate.value') AS issued,
      json_extract(draft,'$.dueDate.value') AS due FROM versions WHERE document_id = ? ORDER BY version DESC LIMIT 1`)
      .get(doc.id);
    const revision = createHash('sha256')
      .update(
        JSON.stringify([doc.fingerprint, row?.v, doc.status, doc.partner_code, doc.supplier, doc.invoice_number, doc.total, doc.issues]),
      )
      .digest('hex');
    return { revision, issueDate: row?.issued ?? null, dueDate: row?.due ?? null };
  }

  /** Publish the new draft and withdraw the former approval in the same transaction.
   * Recovery rechecks processing rows without making a new extraction. */
  saveReviewVersion(id: number, draft: Draft, reason: string | null, changes: string[]) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.addVersion({
        document_id: id,
        source: 'reviewer',
        draft,
        model_output: null,
        model: null,
        input_tokens: null,
        output_tokens: null,
        duration_ms: null,
        reason,
        changes: JSON.stringify(changes),
      });
      if (
        !this.updateDocument(id, {
          status: 'processing',
          reason: 'Checking the saved correction',
          issues: '[]',
          supplier: draft.supplierName,
          partner_code: null,
          invoice_number: draft.invoiceNumber,
          total: draft.total.value,
          duplicate_key: null,
          similar_key: null,
        })
      )
        throw new Error('Document is already final.');
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  latestVersion(documentId: number): VersionRow | undefined {
    return this.db.prepare('SELECT * FROM versions WHERE document_id = ? ORDER BY version DESC LIMIT 1').get(documentId) as
      | VersionRow
      | undefined;
  }

  versions(documentId: number): VersionRow[] {
    return this.db.prepare('SELECT * FROM versions WHERE document_id = ? ORDER BY version').all(documentId) as unknown as VersionRow[];
  }

  // --- registrations ---

  /** The exact payload sent survives restarts, even when accounting has no visible receipt. */
  registrationBlock(key: Pick<InvoicePayload, 'partner_code' | 'invoice_number'>): Issue | null {
    const number = normInvoiceNumber(key.invoice_number);
    const attempt = this.db
      .prepare(`SELECT document_id, outcome, json_extract(payload,'$.invoice_number') AS number
      FROM registrations WHERE outcome IN ('pending','unknown','registered')
        AND json_extract(payload,'$.partner_code') = ? ORDER BY id DESC`)
      .all(key.partner_code)
      .find((row) => typeof row.number === 'string' && normInvoiceNumber(row.number) === number);
    if (!attempt) return null;
    const peer = `Document #${attempt.document_id} has the same supplier and invoice number.`;
    if (attempt.outcome === 'registered')
      return { code: 'REGISTERED_COPY', severity: 'duplicate', message: `${peer} It was already registered. Check its receipt.` };
    return {
      code: 'UNRESOLVED_SEND',
      severity: 'hold',
      message:
        attempt.outcome === 'pending'
          ? `${peer} Registration is in progress. Check again when it finishes.`
          : `${peer} Registration is uncertain. Ask accounting to reconcile the attempt. Do not resend.`,
    };
  }

  /** Document locks are independent. Reserve the shared business identity before releasing
   * the SQLite write lock. Never keep a transaction open during the HTTP request. */
  startRegistration(documentId: number, version: number, payload: InvoicePayload): number | Issue {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const block = this.registrationBlock(payload);
      const result =
        block ??
        Number(
          this.db
            .prepare(`INSERT INTO registrations (document_id, version, payload, outcome, sent_at) VALUES (?, ?, ?, 'pending', ?)`)
            .run(documentId, version, JSON.stringify(payload), now()).lastInsertRowid,
        );
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  finishRegistration(
    id: number,
    r: Pick<RegistrationRow, 'outcome' | 'http_status' | 'response' | 'accounting_id' | 'error_code' | 'comparison'>,
  ) {
    this.db
      .prepare(
        `UPDATE registrations SET outcome = ?, http_status = ?, response = ?, accounting_id = ?, error_code = ?, comparison = ?, finished_at = ? WHERE id = ?`,
      )
      .run(r.outcome, r.http_status, clean(r.response), r.accounting_id, r.error_code, r.comparison, now(), id);
  }

  registrations(documentId: number): RegistrationRow[] {
    return this.db.prepare('SELECT * FROM registrations WHERE document_id = ? ORDER BY id').all(documentId) as unknown as RegistrationRow[];
  }

  /**
   * Records an attempt's outcome and the document's resulting status (with its accounting ID) in
   * one transaction (principal review B1): a crash leaves either the pending attempt and the
   * "processing" document, which restart recovery turns into "registration unknown", or both
   * written. Never a registered attempt beside a document that can go back to ready.
   */
  completeRegistration(
    registrationId: number,
    attempt: Pick<RegistrationRow, 'outcome' | 'http_status' | 'response' | 'accounting_id' | 'error_code' | 'comparison'>,
    doc: { id: number; status: Status; reason: string; issues: Issue[]; accountingId?: string },
  ) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.finishRegistration(registrationId, attempt);
      this.updateDocument(doc.id, {
        status: doc.status,
        reason: doc.reason,
        issues: JSON.stringify(doc.issues),
        ...(doc.accountingId ? { accounting_id: doc.accountingId } : {}),
      });
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Attempts the accounting system answered with success. */
  successfulRegistrations(): RegistrationRow[] {
    return this.db.prepare("SELECT * FROM registrations WHERE outcome = 'registered' ORDER BY id").all() as unknown as RegistrationRow[];
  }

  pendingRegistrations(): RegistrationRow[] {
    return this.db.prepare(`SELECT * FROM registrations WHERE outcome = 'pending'`).all() as unknown as RegistrationRow[];
  }
}
