// Processing of uploaded files: validate, read with the model, convert, check, decide status.
// Each file is processed on its own; one failure never stops the others.

import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AccountingClient, AccountingRecord, InvoicePayload, Partner, TaxCode } from './accounting.ts';
import { AccountingAuthorizationError } from './accounting.ts';
import { type Issue, runChecks } from './checks.ts';
import type { Config } from './config.ts';
import { type Draft, toDraft } from './convert.ts';
import { type DocumentRow, FINAL_STATUSES, type Status, type Store } from './db.ts';
import { accountingDuplicates, applyDuplicateReview, duplicateKey, inAppDuplicates, type OtherDocument, similarKey } from './duplicates.ts';
import type { DocumentInput, Extractor, FieldQuery, ModelCall } from './extraction/extractor.ts';
import { ExtractionError } from './extraction/extractor.ts';
import { EXTRACTION_SCHEMA, type ModelExtraction, type ModelReread, REREAD_SCHEMA, validate } from './extraction/schema.ts';
import { normKey } from './normalise.ts';
import { buildPayload } from './payload.ts';
import { classifyTextLayer, readPdf } from './pdf.ts';
import { chooseReading } from './readings.ts';
import { redact } from './redact.ts';
import { matchSupplier } from './supplier.ts';

/** Too many files are already waiting to be read. */
export class QueueFullError extends Error {
  constructor(limit: number) {
    super(`${limit} files are already waiting to be read. Wait for them to finish, then upload the rest.`);
  }
}

/** The sentence stored when the daily ceiling on model calls is reached (B2). */
export function dailyLimitMessage(limit: number): string {
  return `The daily limit of ${limit} model calls has been reached (MODEL_CALLS_PER_DAY), so this file was not sent to the model. Read it again tomorrow, or raise MODEL_CALLS_PER_DAY in .env and restart the app.`;
}

/** Non-blocking note that a second look was needed but not completed (L5). */
function secondLookFailedIssue(reason: string): Issue {
  return {
    code: 'SECOND_LOOK_FAILED',
    severity: 'info',
    message: `A second look was needed but not completed: ${reason} The first reading stands; its holds remain for a person.`,
  };
}

/**
 * Why a file that is not a PDF, JPEG or PNG cannot be read (QA D04): an empty file, a file named
 * as one of the accepted types whose content is not, or any other type.
 */
export function unusableFileReason(fileName: string, bytes: Buffer): string {
  if (bytes.length === 0) return 'The file is empty (0 bytes). Upload the invoice file again.';
  const named = fileName.match(/\.(pdf|jpe?g|png)$/i)?.[1].toLowerCase();
  if (named) {
    const kind = named === 'pdf' ? 'PDF' : named === 'png' ? 'PNG' : 'JPEG';
    return `The file name ends in .${named}, but its content is not a PDF, JPEG or PNG file (it is not a valid ${kind}). It may be damaged or renamed; upload the original file again.`;
  }
  return 'Unsupported file type. Accepted: PDF, JPEG, PNG.';
}

type FileType = { mediaType: 'application/pdf' | 'image/jpeg' | 'image/png'; ext: string };

/** File type from the first bytes ("magic numbers"), never from the file name. */
export function detectType(bytes: Buffer): FileType | null {
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') return { mediaType: 'application/pdf', ext: 'pdf' };
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { mediaType: 'image/jpeg', ext: 'jpg' };
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return { mediaType: 'image/png', ext: 'png' };
  return null;
}

export interface Evaluation {
  status: Status;
  reason: string;
  issues: Issue[];
  payload: InvoicePayload | null;
  partnerCode: string | null;
}

export class Pipeline {
  private readonly queue: number[] = [];
  private running = 0;
  private idleWaiters: (() => void)[] = [];
  private readonly locks = new Map<number, Promise<void>>();
  private readonly peerRefreshPending = new Set<number>();
  private readonly store: Store;
  private readonly extractor: Extractor;
  private readonly accounting: AccountingClient;
  private readonly config: Config;

  constructor(store: Store, extractor: Extractor, accounting: AccountingClient, config: Config) {
    this.store = store;
    this.extractor = extractor;
    this.accounting = accounting;
    this.config = config;
    // Invoices hold supplier and bank details: readable by this user only (security sanity test S8).
    mkdirSync(this.filesDir, { recursive: true, mode: 0o700 });
    chmodSync(this.config.dataDir, 0o700);
    chmodSync(this.filesDir, 0o700);
  }

  get filesDir() {
    return path.join(this.config.dataDir, 'files');
  }

  // ---------- intake ----------

  /** Stores the file unchanged and queues it. The same bytes uploaded again return the first document. */
  accept(fileName: string, bytes: Buffer): { id: number; alreadyUploaded: boolean } {
    const fingerprint = createHash('sha256').update(bytes).digest('hex');
    const existing = this.store.byFingerprint(fingerprint);
    if (existing) return { id: existing.id, alreadyUploaded: true };

    // Each new file costs a model call: refuse uploads once too many are waiting (S5).
    if (this.queue.length + this.running >= this.config.maxQueuedFiles) throw new QueueFullError(this.config.maxQueuedFiles);

    const type = detectType(bytes);
    const storedPath = path.join(this.filesDir, `${fingerprint}.${type?.ext ?? 'bin'}`);
    writeFileSync(storedPath, bytes, { mode: 0o600 });
    const id = this.store.insertDocument({
      fingerprint,
      file_name: fileName,
      media_type: type?.mediaType ?? 'application/octet-stream',
      size: bytes.length,
      stored_path: storedPath,
    });
    this.enqueue(id);
    return { id, alreadyUploaded: false };
  }

  enqueue(id: number) {
    this.queue.push(id);
    this.pump();
  }

  /** "Read again" for a failed file: the same queue cap as uploads (B1). A file already waiting is not queued twice. */
  retry(id: number) {
    if (this.queue.includes(id)) return;
    if (this.queue.length + this.running >= this.config.maxQueuedFiles) throw new QueueFullError(this.config.maxQueuedFiles);
    this.enqueue(id);
  }

  /** Model calls left today under MODEL_CALLS_PER_DAY, counted from the stored records (survives a restart). */
  modelCallsLeftToday(): number {
    return Math.max(0, this.config.modelCallsPerDay - this.store.modelCallsOn());
  }

  /**
   * Takes one model call from today's allowance, or returns false if none is left. Checking and
   * recording happen in one synchronous step, so two files read at once cannot both take the last call.
   */
  private reserveModelCall(documentId: number, kind: 'model' | 'second_look'): boolean {
    if (this.modelCallsLeftToday() <= 0) return false;
    this.store.recordModelCall(documentId, kind);
    return true;
  }

  /** Resolves when nothing is queued or running. Used by tests and the evidence script. */
  idle(): Promise<void> {
    if (!this.running && !this.queue.length) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private pump() {
    while (this.running < this.config.workers && this.queue.length) {
      const id = this.queue.shift();
      if (id === undefined) break;
      this.running++;
      this.process(id)
        .catch((error) => {
          // The error's own text is logged (redacted), never stored or shown.
          console.error(redact(String(error instanceof Error ? error.stack : error)));
          this.store.setStatus(id, 'failed', 'Unexpected error while processing this file; see the server log.');
        })
        .finally(() => {
          this.running--;
          this.pump();
          if (!this.running && !this.queue.length) for (const resolve of this.idleWaiters.splice(0)) resolve();
        });
    }
  }

  /**
   * Runs operations on one document one at a time: processing, "check again", a review save and
   * a registration all take this lock. What it uniquely prevents: an operation that worked from
   * data read before another one changed it (a re-check started before a review save, say)
   * writing its stale result afterwards, even when the status value itself would be the same.
   * A registration also always sends the version a reviewer last saved, never one being saved.
   * The final-status rule in Store.updateDocument covers writers outside this lock.
   * Different documents run in parallel.
   */
  async withLock<T>(id: number, operation: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(id) ?? Promise.resolve();
    let release!: () => void;
    const mine = previous.then(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    this.locks.set(id, mine);
    await previous;
    try {
      return await operation();
    } finally {
      try {
        // Drain requests even when the original operation was rejected. Never
        // wait on another busy lock, and never let a failed refresh keep ours.
        while (this.peerRefreshPending.delete(id)) await this.refreshPeer(id);
      } finally {
        release();
        if (this.locks.get(id) === mine) this.locks.delete(id);
      }
    }
  }

  private async refreshPeer(id: number) {
    const peer = this.store.document(id);
    if (peer && ['ready', 'duplicate', 'held'].includes(peer.status)) await this.evaluate(id, { persist: true, refreshPeers: false });
  }

  // ---------- processing ----------

  process(id: number): Promise<void> {
    return this.withLock(id, () => this.processLocked(id));
  }

  private async processLocked(id: number): Promise<void> {
    const doc = this.store.document(id);
    if (!doc || FINAL_STATUSES.has(doc.status)) return;
    const started = Date.now();
    this.store.setStatus(id, 'processing', 'reading the file');

    // A document that already has an extraction (e.g. interrupted after reading) is only re-checked.
    if (!this.store.latestVersion(id)) {
      const input = await this.prepare(doc);
      if (!input) return;
      const ok = await this.extract(doc, input);
      if (!ok) return;
    }
    await this.evaluate(id, { persist: true, allowSecondLook: true });
    this.store.updateDocument(id, { processing_ms: Date.now() - started });
  }

  /** Validates the file and builds what is sent to the model. Records a failure and returns null if unusable. */
  private async prepare(doc: DocumentRow): Promise<DocumentInput | null> {
    const fail = (reason: string) => {
      this.store.setStatus(doc.id, 'failed', reason, []);
      return null;
    };
    const bytes = readFileSync(doc.stored_path);
    const type = detectType(bytes);
    if (!type) return fail(unusableFileReason(doc.file_name, bytes));
    if (bytes.length > this.config.maxFileBytes) return fail(`File is larger than the ${this.config.maxFileBytes / 1024 / 1024} MB limit.`);

    if (type.mediaType === 'application/pdf') {
      const pdf = await readPdf(bytes, this.config.maxPdfPages);
      if (!pdf.ok) return fail(pdf.reason);

      // The route depends on the file's content, decided here before the model sees anything.
      const decision = classifyTextLayer(pdf.text);
      const textLayer = decision.isText ? pdf.text : null;
      this.store.updateDocument(doc.id, {
        pages: pdf.pages,
        kind: textLayer ? 'text_pdf' : 'scan_pdf',
        text_layer: textLayer,
        text_layer_note: decision.reason,
        pdf_marks: JSON.stringify(pdf.marks),
      });
      return { kind: 'pdf', bytes, textLayer };
    }
    if (bytes.length < 24) return fail('Image file is truncated. Upload the original file again.');
    this.store.updateDocument(doc.id, { pages: 1, kind: 'image' });
    return { kind: 'image', mediaType: type.mediaType, bytes };
  }

  private async extract(doc: DocumentRow, input: DocumentInput): Promise<boolean> {
    const missing = this.extractor.missingConfiguration();
    if (missing) {
      this.store.setStatus(doc.id, 'failed', missing, []);
      return false;
    }

    if (!this.reserveModelCall(doc.id, 'model')) {
      this.store.setStatus(doc.id, 'failed', dailyLimitMessage(this.config.modelCallsPerDay), []);
      return false;
    }
    this.store.setStatus(doc.id, 'processing', 'reading with the model');
    let call: ModelCall;
    try {
      call = await this.extractor.extract(input);
    } catch (error) {
      const message = error instanceof ExtractionError ? error.message : 'The model call failed unexpectedly.';
      this.store.setStatus(doc.id, 'failed', message, []);
      return false;
    }
    // Output that does not fit the structure is a processing failure, never repaired or guessed at.
    const problems = validate(call.output, EXTRACTION_SCHEMA);
    if (problems.length) {
      this.store.updateDocument(doc.id, { failed_output: call.rawText });
      this.store.setStatus(doc.id, 'failed', `Model output did not fit the expected structure: ${problems.slice(0, 3).join('; ')}`, []);
      return false;
    }
    this.store.addVersion({
      document_id: doc.id,
      source: 'model',
      draft: toDraft(call.output as ModelExtraction),
      model_output: call.rawText,
      model: call.model,
      input_tokens: call.inputTokens,
      output_tokens: call.outputTokens,
      duration_ms: call.durationMs,
      reason: null,
      changes: null,
    });
    this.store.updateDocument(doc.id, { extracted_at: new Date().toISOString() });
    return true;
  }

  // ---------- checks, duplicates and status ----------

  /**
   * Runs every check and the duplicate guard on the latest saved version and decides the status.
   * With persist=false nothing is written (used right before sending a registration).
   */
  async evaluate(
    id: number,
    options: { persist: boolean; allowSecondLook?: boolean; refreshPeers?: boolean; previousIssues?: Issue[] },
  ): Promise<Evaluation> {
    const doc = this.store.document(id);
    const version = this.store.latestVersion(id);
    if (!doc || !version) throw new Error(`Document ${id} has no saved reading to check.`);
    const startStatus = doc.status;
    const draft = JSON.parse(version.draft) as Draft;
    // A registered (or possibly registered) document is never re-evaluated into another status.
    if (FINAL_STATUSES.has(startStatus)) {
      return {
        status: startStatus,
        reason: doc.reason ?? '',
        issues: JSON.parse(doc.issues),
        payload: null,
        partnerCode: doc.partner_code,
      };
    }

    let evaluation: Evaluation;
    let fields: Partial<DocumentRow> = {};
    let partners: Partner[] = [];
    try {
      let taxCodes: TaxCode[];
      let records: AccountingRecord[];
      [partners, taxCodes, records] = await Promise.all([
        this.accounting.partners(),
        this.accounting.taxCodes(),
        this.accounting.invoices(),
      ]);
      // A text PDF is always checked against its own text; the decision was made at intake.
      const first = this.store.versions(id)[0];
      const result = runChecks(draft, {
        original: first ? JSON.parse(first.draft) : undefined,
        partners,
        taxCodes,
        textLayer: doc.kind === 'text_pdf' ? doc.text_layer : null,
        pdfMarks: doc.pdf_marks ? JSON.parse(doc.pdf_marks) : [],
        pages: doc.pages,
        isImage: doc.kind === 'image',
        pageCountSeen: this.pageCountSeen(first?.model_output),
      });
      const partnerCode = result.supplier.kind === 'matched' ? result.supplier.partner.partner_code : null;
      const payload = buildPayload(draft, partnerCode, result.lineTaxCodes);
      const issues = [
        ...result.issues,
        ...inAppDuplicates(
          draft,
          partnerCode,
          this.otherDocuments(doc, partners, draft, partnerCode),
          !!doc.pdf_marks && doc.pdf_marks !== '[]',
          doc.pages,
        ),
        ...(payload ? accountingDuplicates(payload, records) : []),
      ];
      const block = payload && this.store.registrationBlock(payload);
      if (block && (block.code !== 'REGISTERED_COPY' || !issues.some((i) => i.code === 'ALREADY_IN_ACCOUNTING'))) issues.unshift(block);
      applyDuplicateReview(draft, issues);
      if (doc.text_layer_note) issues.push({ code: 'PDF_TEXT_LAYER', severity: 'info', message: doc.text_layer_note });
      if (doc.second_look_failure) issues.push(secondLookFailedIssue(doc.second_look_failure));
      if (version.source === 'second_look' && !draft.readingsDiffer.length && !draft.unclearFields.length && issues.some((i) => i.area)) {
        issues.push({
          code: 'SECOND_LOOK_SAME',
          severity: 'info',
          message:
            'Both readings agree on the requested fields. The check still fails. Compare the original before deciding how to proceed.',
        });
      }
      evaluation = { ...decide(issues, payload), issues, payload, partnerCode };
      fields = {
        partner_code: partnerCode,
        supplier: result.supplier.kind === 'matched' ? result.supplier.partner.name : draft.supplierName,
        invoice_number: draft.invoiceNumber,
        total: draft.total.value,
        duplicate_key: duplicateKey(draft, partnerCode),
        similar_key: similarKey(draft, partnerCode),
      };
    } catch (error) {
      // Without the partner master and tax codes nothing can be checked; hold until it is back.
      const message = `Could not check against the accounting system: ${error instanceof Error ? error.message : error} Use "Check again" once it is reachable.`;
      const issues: Issue[] = [
        {
          code: error instanceof AccountingAuthorizationError ? 'ACCOUNTING_UNAUTHORIZED' : 'ACCOUNTING_UNREACHABLE',
          severity: 'hold',
          message,
        },
      ];
      evaluation = { status: 'held', reason: message, issues, payload: null, partnerCode: null };
    }

    const needsSecondLook =
      evaluation.status === 'held' && evaluation.issues.some((i) => i.area) && !doc.second_look_done && version.source === 'model';
    if (options.allowSecondLook && needsSecondLook && version.model_output) {
      const changed = await this.secondLook(doc, draft, JSON.parse(version.model_output) as ModelExtraction, partners);
      if (typeof changed !== 'string') {
        // Not blocking: the first reading's holds already keep the document from being registered.
        const reason = redact(changed.failed);
        console.warn(`Document ${id}: second look not completed: ${reason}`);
        this.store.updateDocument(id, { second_look_failure: reason });
        evaluation.issues.push(secondLookFailedIssue(reason));
      } else return this.evaluate(id, { persist: options.persist, allowSecondLook: false });
    }

    if (options.persist) {
      // Refresh the old peers too when a correction removes a match.
      if (options.refreshPeers !== false) {
        const previous: Issue[] = options.previousIssues ?? JSON.parse(doc.issues);
        const peers = new Set([...previous, ...evaluation.issues].map((issue) => issue.relatedId));
        for (const peer of peers) {
          if (!peer || peer === id) continue;
          if (this.locks.has(peer)) this.peerRefreshPending.add(peer);
          else await this.withLock(peer, () => this.refreshPeer(peer));
        }
      }
      // Keep the incoming row processing until its peers are checked. Otherwise
      // the list can stop polling while the earlier row still looks ready.
      this.store.updateDocument(id, {
        ...fields,
        status: evaluation.status,
        reason: evaluation.reason,
        issues: JSON.stringify(evaluation.issues),
      });
    }
    return evaluation;
  }

  /** page_count_seen from the model's first reading of the document, if there is one. */
  private pageCountSeen(modelOutput: string | null): number | null {
    if (!modelOutput) return null;
    try {
      const n = (JSON.parse(modelOutput) as Partial<ModelExtraction>).page_count_seen;
      return typeof n === 'number' ? n : null;
    } catch {
      return null;
    }
  }

  private otherDocuments(doc: DocumentRow, partners: Partner[], candidate: Draft, partner: string | null): OtherDocument[] {
    const key = duplicateKey(candidate, partner),
      similar = similarKey(candidate, partner);
    const mine = doc.extracted_at ?? '9999';
    const others: OtherDocument[] = [];
    for (const other of this.store.documents()) {
      if (other.id === doc.id || other.status === 'failed' || !other.extracted_at) continue;
      // Published keys avoid loading unrelated drafts. A new or interrupted review
      // may have no keys yet, so compare its actual version in that case.
      if (other.duplicate_key && other.similar_key && other.duplicate_key !== key && other.similar_key !== similar) continue;
      const version = this.store.latestVersion(other.id);
      if (!version) continue;
      const draft = JSON.parse(version.draft) as Draft;
      const match = matchSupplier(draft.supplierName, draft.registrationNumber, partners, draft.partnerOverride?.partnerCode);
      const earlier = other.extracted_at < mine || (other.extracted_at === mine && other.id < doc.id);
      others.push({
        id: other.id,
        fileName: other.file_name,
        hasMarks: !!other.pdf_marks && other.pdf_marks !== '[]',
        pages: other.pages,
        earlier,
        draft,
        partnerCode: other.partner_code ?? (match.kind === 'matched' ? match.partner.partner_code : null),
      });
    }
    return others;
  }

  /**
   * Second look (scope item 5): when an arithmetic or text check fails, ask the model once what
   * the document shows for the numbers and identifiers. It is not told the first reading or the
   * sums. Both readings are kept; a difference goes to a person. Handwriting, unclear fields
   * and the supplier are carried over from the first reading unchanged.
   */
  /** 'same' or 'different', or why it was not completed (a fixed sentence, shown as SECOND_LOOK_FAILED). */
  private async secondLook(
    doc: DocumentRow,
    draft: Draft,
    first: ModelExtraction,
    partners: Partner[],
  ): Promise<'same' | 'different' | { failed: string }> {
    // Daily ceiling reached: no second look is made. As when a second look fails, the first
    // reading stands and its holds remain for a person.
    if (!this.reserveModelCall(doc.id, 'second_look'))
      return {
        failed: `the daily limit of ${this.config.modelCallsPerDay} model calls (MODEL_CALLS_PER_DAY) was reached, so it was not made.`,
      };
    this.store.updateDocument(doc.id, { second_look_done: 1 });
    const fields = secondLookFields(first);
    const bytes = readFileSync(doc.stored_path);
    const type = detectType(bytes);
    if (!type) return { failed: 'the stored file could not be read again.' };
    const input: DocumentInput =
      type.mediaType === 'application/pdf'
        ? { kind: 'pdf', bytes, textLayer: doc.text_layer }
        : { kind: 'image', mediaType: type.mediaType, bytes };

    let call: ModelCall;
    try {
      call = await this.extractor.reread(input, fields);
    } catch (error) {
      // ExtractionError messages are fixed sentences (S3); anything else is not shown.
      const sentence = error instanceof ExtractionError ? error.message : 'The model call failed unexpectedly.';
      return { failed: `the model call failed: ${sentence}` };
    }
    if (validate(call.output, REREAD_SCHEMA).length) return { failed: "the model's reply did not fit the expected structure." };

    const requested = new Set(fields.map((f) => f.field));
    const readings = (call.output as ModelReread).readings;
    if (readings.length !== requested.size || readings.some((r) => !requested.delete(r.field)))
      return { failed: 'the reply did not answer each requested field exactly once.' };
    const second: ModelExtraction = structuredClone(first);
    const readingsDiffer: Draft['readingsDiffer'] = [];
    const unclear = [...draft.unclearFields];
    for (const reading of readings) {
      const before = getPath(first, reading.field);

      if (!reading.clear) unclear.push({ field: reading.field, note: 'hard to read on a second look' });
      if (normKey(String(before ?? '')) !== normKey(reading.printed ?? '')) {
        // The draft keeps the reading that independent evidence supports, otherwise the first (D05).
        const choice = chooseReading(reading.field, before as string | null, reading.printed, {
          partners,
          supplierName: first.supplier_name,
          textLayer: doc.kind === 'text_pdf' ? doc.text_layer : null,
        });
        readingsDiffer.push({ field: reading.field, first: before as string | null, second: reading.printed, ...choice });
        if (choice.kept === 'second') setPath(second, reading.field, reading.printed);
      }
    }
    const next: Draft = {
      ...toDraft(second),
      handwriting: draft.handwriting,
      unclearFields: unclear,
      readingsDiffer,
    };
    this.store.addVersion({
      document_id: doc.id,
      source: 'second_look',
      draft: next,
      model_output: call.rawText,
      model: call.model,
      input_tokens: call.inputTokens,
      output_tokens: call.outputTokens,
      duration_ms: call.durationMs,
      reason: 'Second look after a failed arithmetic or text check.',
      changes: JSON.stringify(readingsDiffer),
    });
    return readingsDiffer.length ? 'different' : 'same';
  }
}

/** Conflicting evidence takes precedence over a matching key. Both statuses block registration. */
function decide(issues: Issue[], payload: InvoicePayload | null): { status: Status; reason: string } {
  const conflict = issues.find((i) => i.code === 'UNRESOLVED_SEND' || i.code === 'ACCOUNTING_CONFLICT' || i.code === 'LOCAL_CONFLICT');
  if (conflict) return { status: 'held', reason: conflict.message };
  const duplicate = issues.find((i) => i.severity === 'duplicate');
  if (duplicate) return { status: 'duplicate', reason: duplicate.message };
  const holds = issues.filter((i) => i.severity === 'hold');
  if (holds.length) return { status: 'held', reason: holds.map((h) => h.message).join(' | ') };
  if (!payload) return { status: 'held', reason: 'Some values the accounting system requires are missing.' };
  return { status: 'ready', reason: 'Checks passed. Compare with the original before approval.' };
}

/** Every number and identifier on the invoice, described by where it is printed. */
export function secondLookFields(m: ModelExtraction): FieldQuery[] {
  const fields: FieldQuery[] = [
    { field: 'invoice_number', where: 'the invoice number (請求書番号)' },
    { field: 'registration_number', where: 'the supplier registration number (登録番号)' },
    { field: 'issue_date', where: 'the issue date (発行日)' },
    { field: 'due_date', where: 'the printed due date (お支払期日)' },
    { field: 'headline_total', where: 'the headline amount billed (御請求金額)' },
    { field: 'subtotal', where: 'the subtotal (小計)' },
    { field: 'total', where: 'the total (合計)' },
  ];
  m.tax_rows.forEach((_, i) => {
    fields.push({ field: `tax_rows[${i}].base`, where: `the taxable amount (対象) on tax row ${i + 1}` });
    fields.push({ field: `tax_rows[${i}].tax`, where: `the tax amount on tax row ${i + 1}` });
  });
  m.lines.forEach((_, i) => {
    for (const key of ['quantity', 'unit_price', 'amount'] as const) {
      fields.push({ field: `lines[${i}].${key}`, where: `the ${key.replace('_', ' ')} on line ${i + 1}` });
    }
  });
  return fields;
}

// Paths look like "subtotal", "lines[2].amount" or "tax_rows[0].tax".
function splitPath(p: string): (string | number)[] {
  return p.split('.').flatMap((part) => {
    const m = part.match(/^(\w+)\[(\d+)\]$/);
    return m ? [m[1], Number(m[2])] : [part];
  });
}

function getPath(obj: unknown, p: string): unknown {
  let cur: unknown = obj;
  for (const key of splitPath(p)) {
    if (cur == null || !(key in Object(cur))) return undefined;
    cur = (cur as Record<string | number, unknown>)[key];
  }
  return cur;
}

function setPath(obj: unknown, p: string, value: unknown) {
  const keys = splitPath(p);
  let cur = obj as Record<string | number, unknown>;
  for (const key of keys.slice(0, -1)) cur = cur[key] as Record<string | number, unknown>;
  cur[keys[keys.length - 1]] = value;
}
