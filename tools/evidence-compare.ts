// Comparison of a model's first reading with the reference values, used by the evidence run
// (tools/evidence-run.ts). Printed fields and handwriting are reported separately (lead review L6):
// counting handwriting notes alone hid a misread note, so the handwriting text is compared too.
// The meaning of a note is not scored here: the model's stated meaning is listed beside the
// reference's for a person to judge.

import { normInvoiceNumber, normKey } from '../src/normalise.ts';

export type Comparison = { field: string; expected: unknown; read: unknown; match: boolean };

export type HandwritingNote = { text: string; meaning?: string | null };

export interface HandwritingComparison {
  expectedNotes: number;
  readNotes: number;
  /** Reference notes whose text the model transcribed (after normalising width and spaces). */
  transcribed: number;
  missed: { expected: string; meaning: string | null }[];
  /** What the model wrote, for a person to compare with the reference. */
  read: HandwritingNote[];
}

/** Handwriting text for comparison: full-width and half-width forms unified (NFKC), spaces removed. */
export function normHandwriting(text: string): string {
  return text.normalize('NFKC').replace(/\s+/g, '');
}

/** Selected converted fields. Business decisions and handwriting are separate measures. */
export function comparePrinted(reference: any, first: any): Comparison[] {
  const out: Comparison[] = [];
  const add = (field: string, expected: unknown, read: unknown, same = (a: unknown, b: unknown) => a === b) =>
    out.push({ field, expected, read, match: same(expected, read) });
  const text = (a: unknown, b: unknown) => normKey(String(a ?? '')) === normKey(String(b ?? ''));
  add('supplier name', reference.supplier_printed, first.supplierName, text);
  add('registration number', reference.registration_no, first.registrationNumber, text);
  add(
    'invoice number',
    reference.invoice_number,
    first.invoiceNumber,
    (a, b) => normInvoiceNumber(String(a)) === normInvoiceNumber(String(b ?? '')),
  );
  add('issue date', reference.issue_date, first.issueDate?.value);
  add('due date', reference.due_date, first.dueDate?.value);
  add('currency', reference.currency, first.currency);
  add('subtotal', reference.subtotal_printed, first.subtotal?.value);
  add('total', reference.total_printed, first.total?.value);
  add('tax row count', reference.tax_printed.length, first.taxRows?.length);
  for (const row of reference.tax_printed) {
    const got = first.taxRows?.find((r: any) => r.rate === row.rate_percent);
    add(`tax ${row.rate_percent}% base`, row.base_printed, got?.base?.value ?? null);
    add(`tax ${row.rate_percent}% amount`, row.tax_printed, got?.tax?.value ?? null);
  }
  add('line count', reference.lines.length, first.lines?.length);
  reference.lines.forEach((l: any, i: number) => {
    const g = first.lines?.[i] ?? {};
    add(`line ${i + 1} description`, l.description, g.description, text);
    add(`line ${i + 1} quantity`, l.quantity, g.quantity?.value ?? null);
    add(`line ${i + 1} unit`, l.unit, g.unitFilledByRule ? null : g.unit);
    add(`line ${i + 1} unit price`, l.unit_price, g.unitPrice?.value ?? null);
    add(`line ${i + 1} tax rate`, l.tax_rate_percent, g.taxRate);
    add(`line ${i + 1} amount`, l.amount, g.amount?.value ?? null);
  });
  return out;
}

/**
 * A reference note counts as transcribed if its normalised text equals one of the model's notes,
 * or appears in the model's notes joined in order (a model may split one stamp into several notes).
 */
export function compareHandwriting(reference: { text: string; meaning?: string }[], read: HandwritingNote[]): HandwritingComparison {
  const notes = read.map((n) => normHandwriting(n.text));
  const joined = notes.join('');
  const missed = reference
    .filter((r) => {
      const want = normHandwriting(r.text);
      return !(notes.includes(want) || joined.includes(want));
    })
    .map((r) => ({ expected: r.text, meaning: r.meaning ?? null }));
  return { expectedNotes: reference.length, readNotes: read.length, transcribed: reference.length - missed.length, missed, read };
}

// Compare decisions separately so long invoices cannot hide a missed hold.
// A headline is checked for consistency only. The references do not label its presence.
export function decisionChecks(ref: any, first: any, status: string, partner: string | null): Comparison[] {
  const checks: Comparison[] = [];
  const add = (field: string, expected: unknown, read: unknown) => checks.push({ field, expected, read, match: expected === read });
  add('invoice classification', true, first.isInvoice);
  add('pages seen', ref.pages, first.pageCountSeen);
  add('matched supplier', ref.expected_partner_code, partner);
  add('invoice total', ref.total_printed, first.total.value);
  if (first.headlineTotal?.value != null) add('headline agrees with total', ref.total_printed, first.headlineTotal.value);
  if (ref.expected_outcome?.startsWith('held')) add('missed hold', false, ['ready', 'registered'].includes(status));
  return checks;
}
