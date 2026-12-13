// Turns the model's as-printed reading into a draft in the accounting format.
// Every converted value keeps the printed text beside it, so a reviewer can see both.

import type { ModelExtraction } from './extraction/schema.ts';
import { normKey, parseAmount, parseDate, parsePercent } from './normalise.ts';

export interface Amount {
  printed: string | null;
  value: number | null;
}
export interface DateField {
  printed: string | null;
  value: string | null;
}

export interface DraftLine {
  description: string;
  quantity: Amount;
  unitPrice: Amount;
  amount: Amount;
  unit: string | null;
  /** True when no unit was printed and 式 was entered because the API requires a unit. */
  unitFilledByRule: boolean;
  /** Written acceptance of a suggested unit for this exact line. */
  unitReviewReason?: string;
  taxRatePrinted: string | null;
  /** Percentage, e.g. 10. */
  taxRate: number | null;
  /** True when the line shows no rate and the invoice prints exactly one rate. */
  taxRateFilledByRule: boolean;
}

export interface TaxRow {
  ratePrinted: string | null;
  rate: number | null;
  base: Amount;
  tax: Amount;
}

export interface Draft {
  isInvoice: boolean;
  pageCountSeen?: number | null;
  supplierName: string | null;
  registrationNumber: string | null;
  invoiceNumber: string | null;
  issueDate: DateField;
  dueDate: DateField;
  currency: string | null;
  headlineTotal: Amount;
  subtotal: Amount;
  taxRows: TaxRow[];
  total: Amount;
  lines: DraftLine[];
  handwriting: { text: string; location: string; apparent_meaning: string }[];
  unclearFields: { field: string; note: string }[];
  /** Printed values that could not be converted, e.g. an unknown date format. */
  conversionProblems: { field: string; message: string }[];
  /** Reviewer's choice of supplier from the partner master, with the reason. */
  partnerOverride: { partnerCode: string; reason: string } | null;
  /** Where a second look read a value differently from the first reading. */
  /** Second look disagreed: both readings, which one is in the draft and why (D05; absent on drafts made before it). */
  readingsDiffer: { field: string; first: string | null; second: string | null; kept?: 'first' | 'second'; why?: string }[];
  /** Paths of values the reviewer changed, e.g. "dueDate" or "lines[1].amount". */
  reviewerEdited: string[];
  /** Reviewer's written reasons for clearing holds that only a person can clear. */
  acknowledgements: {
    handwriting?: string;
    unclear?: string;
    possibleDuplicate?: string;
    readings?: string;
    textLayer?: string;
    pdfMarks?: string;
    pages?: string;
  };
  /** Values the reviewer confirmed against the page although the PDF's own text lacks them. */
  textLayerAcknowledged?: string[];
  reviewedMatches?: Record<string, string>;
}

export const LUMP_SUM_UNIT = '式';

export function toDraft(m: ModelExtraction): Draft {
  const problems: Draft['conversionProblems'] = [];
  const amount = (field: string, printed: string | null): Amount => {
    const parsed = parseAmount(printed);
    if (parsed.error) problems.push({ field, message: parsed.error });
    return { printed, value: parsed.value };
  };
  const date = (field: string, printed: string | null): DateField => {
    const parsed = parseDate(printed);
    if (parsed.error) problems.push({ field, message: parsed.error });
    return { printed, value: parsed.value };
  };
  const percent = (field: string, printed: string | null): number | null => {
    const parsed = parsePercent(printed);
    if (parsed.error) problems.push({ field, message: parsed.error });
    return parsed.value;
  };

  const taxRows: TaxRow[] = m.tax_rows.map((row, i) => ({
    ratePrinted: row.rate,
    rate: percent(`tax_rows[${i}].rate`, row.rate),
    base: amount(`tax_rows[${i}].base`, row.base),
    tax: amount(`tax_rows[${i}].tax`, row.tax),
  }));
  // A line without its own rate takes the invoice's rate only when there is exactly one.
  // With several rates the line is left without one, and the checks send it to a person.
  const printedRates = [...new Set(taxRows.map((r) => r.rate).filter((r): r is number => r != null))];
  const onlyRate = printedRates.length === 1 ? printedRates[0] : null;

  const lines: DraftLine[] = m.lines.map((line, i) => {
    const ownRate = percent(`lines[${i}].tax_rate`, line.tax_rate);
    // A printed but unreadable rate needs a visible correction. Infer only missing rates.
    const inferred = !line.tax_rate?.trim() ? onlyRate : null;
    const unit = line.unit?.trim() || null;
    return {
      description: line.description,
      quantity: amount(`lines[${i}].quantity`, line.quantity),
      unitPrice: amount(`lines[${i}].unit_price`, line.unit_price),
      amount: amount(`lines[${i}].amount`, line.amount),
      unit: unit ?? LUMP_SUM_UNIT,
      unitFilledByRule: unit === null,
      taxRatePrinted: line.tax_rate,
      taxRate: ownRate ?? inferred,
      taxRateFilledByRule: inferred !== null,
    };
  });

  return {
    isInvoice: m.is_invoice,
    pageCountSeen: m.page_count_seen,
    supplierName: m.supplier_name,
    registrationNumber: m.registration_number,
    invoiceNumber: m.invoice_number,
    issueDate: date('issue_date', m.issue_date),
    dueDate: date('due_date', m.due_date),
    // Width-folded first, so a code printed in full width (ＪＰＹ) is JPY; any other code stays as it is (M67).
    currency: m.currency ? normKey(m.currency).toUpperCase() || null : null,
    headlineTotal: amount('headline_total', m.headline_total),
    subtotal: amount('subtotal', m.subtotal),
    taxRows,
    total: amount('total', m.total),
    lines,
    handwriting: m.handwriting,
    unclearFields: m.unclear_fields,
    conversionProblems: problems,
    partnerOverride: null,
    readingsDiffer: [],
    reviewerEdited: [],
    acknowledgements: {},
  };
}
