// Duplicate guard (scope item 4), run after every check and again immediately before sending.
//  1. Same file fingerprint: handled at upload; the second upload returns the first document.
//  2. Same supplier and normalised number: duplicate if the accounting fields agree, conflict otherwise.
//  3. Same supplier, total and issue date with a different number: held for a person.
//  4. The accounting system's own list: "already registered" if the returned summary agrees,
//     "conflict" if they differ. The API matches on exact text only, so a trailing space or
//     full-width digits would get past it; this check folds those first.

import { createHash } from 'node:crypto';
import type { AccountingRecord, InvoicePayload } from './accounting.ts';
import { headlineMismatch, type Issue, needsUnitReview, pageCountMismatch } from './checks.ts';
import type { Draft } from './convert.ts';
import { normInvoiceNumber, normKey, normRegistrationNumber, yen } from './normalise.ts';

/** Identifies the supplier even when it is not in the partner master. */
export function supplierKey(draft: Draft, partnerCode: string | null): string | null {
  if (partnerCode) return `partner:${partnerCode}`;
  if (draft.registrationNumber) return `reg:${normRegistrationNumber(draft.registrationNumber)}`;
  if (draft.supplierName) return `name:${normKey(draft.supplierName)}`;
  return null;
}

export function duplicateKey(draft: Draft, partnerCode: string | null): string | null {
  const supplier = supplierKey(draft, partnerCode);
  if (!supplier || !draft.invoiceNumber) return null;
  return `${supplier}|${normInvoiceNumber(draft.invoiceNumber)}`;
}

export function similarKey(draft: Draft, partnerCode: string | null): string | null {
  const supplier = supplierKey(draft, partnerCode);
  if (!supplier || draft.total.value == null || !draft.issueDate.value) return null;
  return `${supplier}|${draft.total.value}|${draft.issueDate.value}`;
}

export interface OtherDocument {
  id: number;
  fileName: string;
  earlier: boolean;
  hasMarks: boolean;
  pages: number | null;
  draft: Draft;
  partnerCode: string | null;
}

function matchKey(...evidence: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
}

// Compare the values used for accounting, independent of formatting and
// review history. Keep line order. Tax groups have no meaningful row order.
function accountingFields(d: Draft) {
  return [
    d.currency,
    d.issueDate.value,
    d.dueDate.value,
    d.subtotal.value,
    d.total.value,
    d.taxRows.map((r) => [r.rate, r.base.value, r.tax.value]).sort(),
    d.lines.map((l) => [l.description, l.quantity.value, l.unit, l.unitPrice.value, l.amount.value, l.taxRate]),
  ];
}

function pendingNotes(draft: Draft, hasMarks: boolean, pages: number | null): boolean {
  const ack = draft.acknowledgements;
  return (
    (hasMarks && !ack.pdfMarks) ||
    (pageCountMismatch(pages, draft.pageCountSeen) && !ack.pages) ||
    draft.lines.some(needsUnitReview) ||
    draft.conversionProblems.length > 0 ||
    (draft.handwriting.length > 0 && !ack.handwriting) ||
    (draft.unclearFields.length > 0 && !ack.unclear) ||
    (draft.readingsDiffer.length > 0 && !ack.readings)
  );
}

/** Only matching copies with no unresolved notes use finish order. */
export function inAppDuplicates(
  d: Draft,
  partner: string | null,
  others: OtherDocument[],
  hasMarks: boolean,
  pages: number | null,
): Issue[] {
  const issues: Issue[] = [];
  const key = duplicateKey(d, partner),
    similar = similarKey(d, partner);
  const fields = accountingFields(d);
  for (const o of others) {
    const otherKey = duplicateKey(o.draft, o.partnerCode);
    const name = `document #${o.id} (${o.fileName})`;
    if (key && key === otherKey) {
      if (headlineMismatch(d) || headlineMismatch(o.draft)) {
        issues.push({
          code: 'LOCAL_CONFLICT',
          severity: 'hold',
          relatedId: o.id,
          message: `Same supplier and invoice number as ${name}. A headline amount disagrees with its total. Compare both originals and resolve the discrepancy before registration.`,
        });
      } else if (JSON.stringify(fields) !== JSON.stringify(accountingFields(o.draft))) {
        issues.push({
          code: 'LOCAL_CONFLICT',
          severity: 'hold',
          relatedId: o.id,
          message: `Same supplier and invoice number as ${name}, but dates, currency, tax or line details differ. Possible corrected reissue. Compare both originals and resolve the difference before registration.`,
        });
      } else if (pendingNotes(d, hasMarks, pages) || pendingNotes(o.draft, o.hasMarks, o.pages)) {
        issues.push({
          code: 'LOCAL_CONFLICT',
          severity: 'hold',
          relatedId: o.id,
          message: `This invoice and ${name} have matching numbers and amounts, but at least one copy has unresolved marks, units or readings. Review the flagged copy, then check the other again.`,
        });
      } else if (o.earlier) {
        issues.push({
          code: 'DUPLICATE_OF_DOCUMENT',
          severity: 'duplicate',
          message: `Same supplier and invoice number as ${name}, which was read first. This copy will not be sent.`,
        });
      }
    } else if (similar && similar === similarKey(o.draft, o.partnerCode)) {
      issues.push({
        code: 'POSSIBLE_DUPLICATE',
        severity: 'hold',
        clearWith: 'possibleDuplicate',
        relatedId: o.id,
        matchKey: matchKey(key, fields, o.id, otherKey, accountingFields(o.draft)),
        message: `Same supplier, total and issue date as ${name} ("${o.draft.invoiceNumber}"). Confirm these are two different invoices.`,
      });
    }
  }
  return issues;
}

/** A decision covers the displayed records, never the next matching record. */
export function applyDuplicateReview(draft: Draft, issues: Issue[]) {
  for (const issue of issues) {
    const reason = issue.matchKey && draft.reviewedMatches?.[issue.matchKey];
    if (reason) {
      issue.code = 'POSSIBLE_DUPLICATE_REVIEWED';
      issue.severity = 'info';
      delete issue.clearWith;
      issue.message = `Reviewed: ${reason} — ${issue.message}`;
    }
  }
}

export function accountingDuplicates(
  payload: Pick<
    InvoicePayload,
    'partner_code' | 'invoice_number' | 'issue_date' | 'due_date' | 'subtotal' | 'tax_amount' | 'total_amount' | 'lines'
  >,
  records: AccountingRecord[],
): Issue[] {
  const number = normInvoiceNumber(payload.invoice_number);
  const issues: Issue[] = [];
  for (const record of records) {
    if (record.partner_code !== payload.partner_code) continue;
    if (normInvoiceNumber(record.invoice_number) !== number) {
      if (record.total_amount === payload.total_amount && record.issue_date === payload.issue_date)
        issues.push({
          code: 'POSSIBLE_DUPLICATE',
          severity: 'hold',
          clearWith: 'possibleDuplicate',
          matchKey: matchKey(payload.partner_code, number, payload.total_amount, payload.issue_date, record),
          message: `The accounting system already has ${record.accounting_id} ("${record.invoice_number}") from this supplier with the same total and issue date, under a different invoice number. A person must confirm these are two different invoices.`,
        });
      continue;
    }
    // GET /invoices returns a summary, so line count is the only line-level evidence.
    const summary = { ...payload, line_count: payload.lines.length };
    const fields = ['issue_date', 'due_date', 'subtotal', 'tax_amount', 'total_amount', 'line_count'] as const;
    const differences = fields.filter((f) => record[f] !== summary[f]);
    if (!differences.length) {
      issues.push({
        code: 'ALREADY_IN_ACCOUNTING',
        severity: 'duplicate',
        message: `Already registered in the accounting system as ${record.accounting_id} with the same dates, amounts and line count.`,
      });
      continue;
    }
    const show = (v: string | number) => (typeof v === 'number' ? yen(v) : v);
    issues.push({
      code: 'ACCOUNTING_CONFLICT',
      severity: 'hold',
      message: `The accounting system already has invoice number "${record.invoice_number}" for this supplier (${record.accounting_id}), with different values. It may be a corrected reissue or a mistake; a person must decide.`,
      printed: differences.map((f) => `${f} ${show(summary[f])}`).join(', '),
      calculated: `in accounting: ${differences.map((f) => `${f} ${show(record[f])}`).join(', ')}`,
    });
  }
  return issues;
}
