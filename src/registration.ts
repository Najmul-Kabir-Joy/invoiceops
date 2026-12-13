// Registration in the accounting system (scope item 7). A person confirms one invoice or a
// selection. Each is re-checked on its saved version immediately before sending, sent once,
// and the payload, response and accounting ID are stored with the source file.

import type { AccountingClient, InvoicePayload } from './accounting.ts';
import type { Issue } from './checks.ts';
import type { Status, Store } from './db.ts';
import type { Pipeline } from './pipeline.ts';
import { redact } from './redact.ts';

export interface RegistrationResult {
  id: number;
  outcome: 'registered' | 'rejected' | 'unknown' | 'skipped';
  message: string;
  accountingId?: string;
}

// Plain message and next step for each error code the API documents.
const API_ERRORS: Record<string, string> = {
  UNAUTHORIZED:
    'The accounting system rejected the API key. This is a setup problem: check ACCOUNTING_API_KEY. Nothing else in the selection was sent.',
  PARTNER_NOT_FOUND:
    'The accounting system does not know this supplier code. Check the supplier in its partner master, then choose it again here.',
  UNKNOWN_TAX_CODE: 'The accounting system does not know a tax code used on a line. Check the tax rate of each line.',
  DUE_DATE_BEFORE_ISSUE_DATE: 'The accounting system says the due date is before the issue date. Check both dates against the document.',
  DUPLICATE_INVOICE:
    'The accounting system already has this invoice number for this supplier. Compare with its list of registered invoices before doing anything else.',
  AMOUNT_MISMATCH:
    'The accounting system recalculated the amounts from the lines and they differ from what was sent. Check the lines and totals against the document.',
  VALIDATION_ERROR: 'The accounting system rejected the format of a field. Correct the field it names.',
};

export class Registrar {
  private readonly store: Store;
  private readonly pipeline: Pipeline;
  private readonly accounting: AccountingClient;

  constructor(store: Store, pipeline: Pipeline, accounting: AccountingClient) {
    this.store = store;
    this.pipeline = pipeline;
    this.accounting = accounting;
  }

  /** Sends the selected invoices one at a time. One failure does not affect the others, except a key problem. */
  async registerMany(ids: number[], revisions: Record<number, string>): Promise<RegistrationResult[]> {
    const results: RegistrationResult[] = [];
    let stopped = false;
    for (const id of ids) {
      if (stopped) {
        results.push({ id, outcome: 'skipped', message: 'Not sent: the batch stopped because of a setup problem.' });
        continue;
      }
      const result = await this.registerOne(id, revisions[id]);
      results.push(result);
      if (result.message === API_ERRORS.UNAUTHORIZED) stopped = true;
    }
    return results;
  }

  /** Under the document's lock, so a re-check or review save cannot overlap the send. */
  registerOne(id: number, revision: string): Promise<RegistrationResult> {
    return this.pipeline.withLock(id, () => this.registerLocked(id, revision));
  }

  private async registerLocked(id: number, revision: string): Promise<RegistrationResult> {
    const doc = this.store.document(id);
    if (!doc) return { id, outcome: 'skipped', message: 'No such document.' };
    if (doc.status === 'registered')
      return {
        id,
        outcome: 'skipped',
        message: `Already registered as ${doc.accounting_id}; not sent again.`,
        accountingId: doc.accounting_id ?? undefined,
      };
    if (doc.status === 'ready' && revision !== this.store.revision(doc)) {
      return {
        id,
        outcome: 'skipped',
        message: 'Not sent. The invoice or checks changed. Review the current version and confirm it again.',
      };
    }
    // Taking the document out of "ready" in one step is what makes a double click harmless:
    // the second request finds it no longer ready and does nothing.
    if (!this.store.claim(id, 'ready', 'processing', 'sending to the accounting system')) {
      return { id, outcome: 'skipped', message: `Not sent: status is "${doc.status}", not ready.` };
    }

    const set = (status: Status, reason: string, issues: Issue[]) => this.store.setStatus(id, status, reason, issues);

    // Re-run every check and the duplicate guard on the saved version, including the
    // accounting system's current list, before anything is written.
    const evaluation = await this.pipeline.evaluate(id, { persist: false });
    if (evaluation.issues.some((i) => i.code === 'ACCOUNTING_UNAUTHORIZED')) {
      set('ready', API_ERRORS.UNAUTHORIZED, JSON.parse(doc.issues));
      return { id, outcome: 'skipped', message: API_ERRORS.UNAUTHORIZED };
    }
    if (evaluation.status !== 'ready' || !evaluation.payload) {
      set(evaluation.status, evaluation.reason, evaluation.issues);
      return { id, outcome: 'skipped', message: `Not sent: ${evaluation.reason}` };
    }

    const payload = evaluation.payload;
    if (
      payload.partner_code !== doc.partner_code ||
      payload.invoice_number !== doc.invoice_number?.trim() ||
      payload.total_amount !== doc.total
    ) {
      await this.pipeline.evaluate(id, { persist: true });
      return { id, outcome: 'skipped', message: 'Not sent. The saved summary or supplier changed. Review and confirm again.' };
    }
    const version = this.store.latestVersion(id)?.version ?? 0;
    const reservation = this.store.startRegistration(id, version, payload);
    if (typeof reservation !== 'number') {
      set(reservation.severity === 'duplicate' ? 'duplicate' : 'held', reservation.message, [...evaluation.issues, reservation]);
      return { id, outcome: 'skipped', message: reservation.message };
    }
    const registrationId = reservation;
    const answer = await this.accounting.register(payload);

    if (!answer.answered) {
      // We cannot know whether the accounting system stored it. Never retried automatically.
      const message = `No answer from the accounting system (${answer.problem}). It may or may not have been registered. Check the accounting system's list before doing anything; this app will not send it again.`;
      this.store.completeRegistration(
        registrationId,
        { outcome: 'unknown', http_status: null, response: null, accounting_id: null, error_code: null, comparison: null },
        {
          id,
          status: 'registration_unknown',
          reason: message,
          issues: [...evaluation.issues, { code: 'REGISTRATION_UNKNOWN', severity: 'hold', message }],
        },
      );
      return { id, outcome: 'unknown', message };
    }

    const body = answer.body;
    if (body?.success && body.data?.accounting_id) {
      const differences = compareResponse(payload, body.data);
      const accountingId = redact(String(body.data.accounting_id));
      const warning = differences.length
        ? `Receipt differs from the request. ${differences.join('; ')}. Check the record in accounting. Do not resend.`
        : '';
      const issues: Issue[] = warning ? [{ code: 'RESPONSE_DIFFERS', severity: 'hold', message: warning }] : [];
      // The successful attempt and the document's registered status in one transaction (B1).
      this.store.completeRegistration(
        registrationId,
        {
          outcome: 'registered',
          http_status: answer.status,
          response: JSON.stringify(body),
          accounting_id: accountingId,
          error_code: null,
          comparison: JSON.stringify(differences),
        },
        {
          id,
          status: 'registered',
          reason: `Registered as ${accountingId}.${differences.length ? ' The response differs from what was sent; see issues.' : ''}`,
          issues,
          accountingId,
        },
      );
      return { id, outcome: 'registered', message: `Registered as ${accountingId}. ${warning}`.trimEnd(), accountingId };
    }

    const code: string | undefined = body?.error?.code;
    if (!code || !(code in API_ERRORS)) {
      const message = `Unexpected reply from the accounting system (HTTP ${answer.status}). It may or may not have been registered. Check its list before doing anything; this app will not send it again.`;
      this.store.completeRegistration(
        registrationId,
        {
          outcome: 'unknown',
          http_status: answer.status,
          response: JSON.stringify(body),
          accounting_id: null,
          error_code: code ?? null,
          comparison: null,
        },
        { id, status: 'registration_unknown', reason: message, issues: [{ code: 'REGISTRATION_UNKNOWN', severity: 'hold', message }] },
      );
      return { id, outcome: 'unknown', message };
    }

    const message = API_ERRORS[code];
    const detail = [body.error?.message, body.error?.details ? JSON.stringify(body.error.details) : ''].filter(Boolean).join(' ');
    const attempt = {
      outcome: 'rejected' as const,
      http_status: answer.status,
      response: JSON.stringify(body),
      accounting_id: null,
      error_code: code,
      comparison: null,
    };
    if (code === 'UNAUTHORIZED') {
      // Nothing is wrong with the invoice itself, so it goes back to ready once the key is fixed.
      this.store.completeRegistration(registrationId, attempt, {
        id,
        status: 'ready',
        reason: `Not registered: ${message}`,
        issues: evaluation.issues,
      });
    } else {
      this.store.completeRegistration(registrationId, attempt, {
        id,
        status: 'held',
        reason: `Rejected by the accounting system (${code}): ${message}`,
        issues: [
          ...evaluation.issues,
          { code: `API_${code}`, severity: 'hold', message: `Rejected by the accounting system (${code}): ${message}`, calculated: detail },
        ],
      });
    }
    return { id, outcome: 'rejected', message };
  }
}

/** Compares the stored record with what was sent: totals, dates, line count and identifiers. */
function compareResponse(sent: InvoicePayload, record: Record<string, unknown>): string[] {
  const expected: Record<string, unknown> = {
    partner_code: sent.partner_code,
    invoice_number: sent.invoice_number,
    issue_date: sent.issue_date,
    due_date: sent.due_date,
    subtotal: sent.subtotal,
    tax_amount: sent.tax_amount,
    total_amount: sent.total_amount,
    line_count: sent.lines.length,
  };
  return Object.entries(expected)
    .filter(([key, value]) => record[key] !== value)
    .map(([key, value]) => redact(`${key}: sent ${value}, stored ${record[key]}`));
}
