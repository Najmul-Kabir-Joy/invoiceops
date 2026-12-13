// Builds the request body for POST /invoices from a checked draft.
// Amounts are the printed ones. The checks have already confirmed they equal what the
// accounting system will recalculate, so nothing here adjusts a number.

import type { InvoicePayload } from './accounting.ts';
import type { Draft } from './convert.ts';

/** Returns null if a value the API requires is missing; the checks will have said which. */
export function buildPayload(d: Draft, partnerCode: string | null, lineTaxCodes: (string | null)[]): InvoicePayload | null {
  if (!partnerCode || !d.invoiceNumber || !d.issueDate.value || !d.dueDate.value) return null;
  if (d.subtotal.value == null || d.total.value == null || !d.lines.length) return null;
  const lines = d.lines.map((l, i) => ({
    description: l.description,
    quantity: l.quantity.value,
    unit: l.unit ?? '',
    unit_price: l.unitPrice.value,
    amount: l.amount.value,
    tax_code: lineTaxCodes[i],
  }));
  if (lines.some((l) => l.amount == null || l.tax_code == null)) return null;
  return {
    partner_code: partnerCode,
    // Sent as printed, trimmed. The accounting system matches duplicates on this exact text.
    invoice_number: d.invoiceNumber.trim(),
    issue_date: d.issueDate.value,
    due_date: d.dueDate.value,
    currency: 'JPY',
    lines: lines as InvoicePayload['lines'],
    subtotal: d.subtotal.value,
    tax_amount: d.taxRows.reduce((s, r) => s + (r.tax.value ?? 0), 0),
    total_amount: d.total.value,
  };
}
