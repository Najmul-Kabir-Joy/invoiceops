// Saving a reviewer's changes (scope item 6). Each save is a new version; earlier versions,
// including the model's first reading, are never changed. Saving re-runs every check.

import { type Issue, needsUnitReview } from './checks.ts';
import { type Amount, type DateField, type Draft, type DraftLine, LUMP_SUM_UNIT, type TaxRow } from './convert.ts';
import type { Store } from './db.ts';
import { normKey, parseEditedNumber } from './normalise.ts';
import type { Pipeline } from './pipeline.ts';

export interface ReviewInput {
  /** The edited draft as shown in the review screen. Only values are taken from it; printed text is kept from the saved version. */
  draft: Draft & { revision: string };
  /** Written reason. Required for amounts, dates, the supplier, and clearing a person-only hold. */
  reason: string;
  /** Holds the reviewer clears with this save. */
  acknowledge: NonNullable<Issue['clearWith']>[];
  /** Supplier chosen from the partner master, or null to use automatic matching. */
  partnerCode: string | null;
}

export class ReviewError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const EDITABLE = new Set(['held', 'ready', 'duplicate']);

export function saveReview(store: Store, pipeline: Pipeline, id: number, input: ReviewInput) {
  // Under the document's lock, so a save cannot overlap a registration or a re-check.
  return pipeline.withLock(id, () => saveLocked(store, pipeline, id, input));
}

// Ordinary wording and unit edits are exempt. A flagged unit has its own review below.
// Everything else does, including the invoice number (the duplicate key), the registration
// number and printed supplier name (they decide the supplier), and the currency.
const NO_REASON_NEEDED = /^lines\[\d+\]\.(description|unit)$/;

async function saveLocked(store: Store, pipeline: Pipeline, id: number, input: ReviewInput) {
  const doc = store.document(id);
  if (!doc) throw new ReviewError('No such document.');
  if (!EDITABLE.has(doc.status)) throw new ReviewError(`A document that is "${doc.status}" cannot be edited.`);
  if (input.draft.revision !== store.revision(doc))
    throw new ReviewError('This review changed in another window. Reload the document and compare your edits before saving.', 409);
  const latest = store.latestVersion(id);
  if (!latest) throw new ReviewError('This document has not been read yet.');
  const previous = JSON.parse(latest.draft) as Draft;
  const rows = {
    lines: alignRows(previous.lines, input.draft.lines),
    taxRows: alignRows(previous.taxRows, input.draft.taxRows),
  };
  const next = mergeValues(previous, input.draft, rows);
  const reason = input.reason?.trim() ?? '';

  const changes = diff(previous, next, rows);
  const remap = (field: string) => remapPath(field, rows);
  next.reviewerEdited = previous.reviewerEdited.flatMap(remap);
  next.conversionProblems = previous.conversionProblems.flatMap((problem) => {
    const [field] = remap(problem.field);
    if (!field || changes.includes(field.replace(/_(\w)/g, (_, c: string) => c.toUpperCase()))) return [];
    return [{ ...problem, field }];
  });
  const before = previous.partnerOverride;
  const chosen = input.partnerCode || null;
  if (chosen !== (before?.partnerCode ?? null)) {
    changes.push('supplier');
    next.partnerOverride = chosen ? { partnerCode: chosen, reason } : null;
  }

  const issues = JSON.parse(doc.issues) as Issue[];
  const similar = issues.filter((i) => i.code === 'POSSIBLE_DUPLICATE' && i.matchKey);
  // A unit decision comes from the saved source row, never from client metadata.
  // A change to that row requires a fresh decision on the new values.
  const approveUnits = input.acknowledge?.includes('units') && issues.some((i) => i.clearWith === 'units');
  next.lines.forEach((line, i) => {
    const prior = rows.lines.before[i];
    if (!prior?.unitFilledByRule) return;
    if (changes.some((path) => path.startsWith(`lines[${i}].`))) {
      if (needsUnitReview(prior) && line.unit !== prior.unit && !reason)
        throw new ReviewError('A written reason is required to correct a suggested unit.');
      return;
    }
    if (prior.unitReviewReason) line.unitReviewReason = prior.unitReviewReason;
    else if (approveUnits && needsUnitReview(prior)) {
      line.unitReviewReason = reason;
      changes.push(`cleared:units[${i}]`);
    }
  });
  if (changes.some((c) => ['supplier', 'supplierName', 'registrationNumber', 'invoiceNumber', 'total', 'issueDate'].includes(c))) {
    delete next.reviewedMatches;
    delete next.acknowledgements.possibleDuplicate;
  }
  // A PDF-text acknowledgement covers exactly the values the open hold lists, and says so.
  const textIssue = issues.find((i) => i.code === 'TEXT_LAYER_MISMATCH');
  for (const key of input.acknowledge ?? []) {
    if (key === 'units') continue;
    if (key === 'pages' && !issues.some((i) => i.clearWith === 'pages')) continue;
    if (key === 'textLayer') {
      if (!textIssue?.values?.length) continue;
      next.textLayerAcknowledged = [...new Set([...(previous.textLayerAcknowledged ?? []), ...textIssue.values])];
      next.acknowledgements.textLayer = `Covers ${textIssue.values.join('; ')}: ${reason}`;
      changes.push('cleared:textLayer');
      continue;
    }
    if (key === 'possibleDuplicate') {
      if (!similar.length) continue;
      next.reviewedMatches = { ...next.reviewedMatches };
      for (const match of similar) if (match.matchKey) next.reviewedMatches[match.matchKey] = reason;
      next.acknowledgements.possibleDuplicate = `Covers all ${similar.length} similar record(s) listed: ${reason}`;
      changes.push('cleared:possibleDuplicate');
      continue;
    }
    if (!next.acknowledgements[key]) {
      next.acknowledgements[key] = reason;
      changes.push(`cleared:${key}`);
    }
  }
  if (!changes.length) throw new ReviewError('Nothing was changed.');

  const needsReason = changes.filter((c) => !NO_REASON_NEEDED.test(c));
  if (needsReason.length && !reason) {
    throw new ReviewError(`A written reason is required for: ${needsReason.join(', ')}.`);
  }

  // PDF acknowledgements name displayed rows. Recheck those labels if a row was
  // added, moved or removed, even when the old checkbox was ticked during this save.
  if (rows.lines.changed || rows.taxRows.changed) {
    next.textLayerAcknowledged = next.textLayerAcknowledged?.filter(
      (value) => !(rows.lines.changed && value.startsWith('Line ')) && !(rows.taxRows.changed && value.startsWith('Tax at ')),
    );
    if (!next.textLayerAcknowledged?.length) delete next.acknowledgements.textLayer;
  }
  next.reviewerEdited = [...new Set([...next.reviewerEdited, ...changes.filter((c) => !c.startsWith('cleared:'))])];
  store.saveReviewVersion(id, next, reason || null, changes);
  return pipeline.evaluate(id, { persist: true, previousIssues: issues });
}

// Every row-dependent decision uses the same mapping. Older clients without origins
// can edit in place or append. A deletion requires the surviving rows' origins.
function alignRows<T>(saved: T[], edited: (T & { origin?: number | null })[]) {
  const index = new Map<number, number>();
  let changed = saved.length !== edited.length;
  const before = edited.map((row, i) => {
    if (!row || (row.origin === undefined && saved.length > edited.length)) throw new ReviewError('Missing row origin. Reload the review.');
    const origin = row.origin === undefined ? (i < saved.length ? i : null) : row.origin;
    if (origin !== i) changed = true;
    if (origin === null) return undefined;
    if (!Number.isInteger(origin) || origin < 0 || origin >= saved.length || index.has(origin))
      throw new ReviewError('Invalid or repeated row origin. Reload the review.');
    index.set(origin, i);
    return saved[origin];
  });
  return { index, before, changed };
}

interface RowMapping {
  lines: ReturnType<typeof alignRows<DraftLine>>;
  taxRows: ReturnType<typeof alignRows<TaxRow>>;
}

/** Model problems use tax_rows. Reviewer edits use taxRows. Deleted rows have no path. */
function remapPath(field: string, rows: RowMapping): string[] {
  const match = /^(lines|tax_rows|taxRows)\[(\d+)\](.*)$/.exec(field);
  if (!match) return [field];
  const [, group, old, suffix] = match;
  const i = (group === 'lines' ? rows.lines : rows.taxRows).index.get(Number(old));
  return i === undefined ? [] : [`${group}[${i}]${suffix}`];
}

/** Takes edited values from the screen and keeps the printed text from the saved version. */
function mergeValues(prev: Draft, edited: Draft, rows: RowMapping): Draft {
  const amount = (before: Amount | undefined, after: Amount | undefined): Amount => ({
    printed: before?.printed ?? null,
    value: toNumber(after?.value),
  });
  const date = (before: DateField, after: DateField | undefined): DateField => ({
    printed: before.printed,
    value: after?.value?.trim() || null,
  });
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

  // Each edited line says which saved line it came from (null for a new line), so printed
  // values stay with the right line after a line is removed.
  const lines: DraftLine[] = edited.lines.map((line, i) => {
    const before = rows.lines.before[i];
    const unit = text(line.unit);
    const taxRate = toNumber(line.taxRate);
    return {
      description: text(line.description) ?? '',
      quantity: amount(before?.quantity, line.quantity),
      unitPrice: amount(before?.unitPrice, line.unitPrice),
      amount: amount(before?.amount, line.amount),
      unit: !before && !unit ? LUMP_SUM_UNIT : unit,
      unitFilledByRule: before ? before.unitFilledByRule && unit === before.unit : !unit,
      taxRatePrinted: before?.taxRatePrinted ?? null,
      taxRate,
      taxRateFilledByRule: !!before?.taxRateFilledByRule && taxRate === before.taxRate,
    };
  });
  const taxRows: TaxRow[] = edited.taxRows.map((row, i) => {
    const before = rows.taxRows.before[i];
    return {
      ratePrinted: before?.ratePrinted ?? null,
      rate: toNumber(row.rate),
      base: amount(before?.base, row.base),
      tax: amount(before?.tax, row.tax),
    };
  });

  return {
    ...prev,
    supplierName: text(edited.supplierName),
    registrationNumber: text(edited.registrationNumber),
    invoiceNumber: text(edited.invoiceNumber),
    issueDate: date(prev.issueDate, edited.issueDate),
    dueDate: date(prev.dueDate, edited.dueDate),
    // Width-folded as in src/convert.ts, so ＪＰＹ typed on a Japanese keyboard is JPY, and typing
    // it over JPY is not a change (M68). Any other code stays as typed, upper-cased.
    currency: currencyCode(text(edited.currency)),
    headlineTotal: amount(prev.headlineTotal, edited.headlineTotal),
    subtotal: amount(prev.subtotal, edited.subtotal),
    total: amount(prev.total, edited.total),
    taxRows,
    lines,
    acknowledgements: { ...prev.acknowledgements },
  };
}

function currencyCode(typed: string | null): string | null {
  return typed ? normKey(typed).toUpperCase() || null : null;
}

function toNumber(v: unknown): number | null {
  if (v == null || (typeof v === 'string' && !v.trim())) return null;
  const parsed = parseEditedNumber(typeof v === 'string' || typeof v === 'number' ? String(v) : '');
  if (parsed.value == null)
    throw new ReviewError(
      'Invalid number. Use digits and optional thousands commas (1,234), without units. A decimal point with three trailing digits is ambiguous. Confirm the value on the original. Leave a field blank only when absent.',
    );
  return parsed.value;
}

/** Paths whose values changed, e.g. "dueDate", "lines[1].amount", "lines" (count changed). */
function diff(a: Draft, b: Draft, rows: RowMapping): string[] {
  const out: string[] = [];
  const same = (x: unknown, y: unknown) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
  for (const key of ['supplierName', 'registrationNumber', 'invoiceNumber', 'currency'] as const) if (!same(a[key], b[key])) out.push(key);
  for (const key of ['issueDate', 'dueDate'] as const) if (!same(a[key].value, b[key].value)) out.push(key);
  for (const key of ['headlineTotal', 'subtotal', 'total'] as const) if (!same(a[key].value, b[key].value)) out.push(key);
  if (rows.taxRows.changed) out.push('taxRows');
  b.taxRows.forEach((r, i) => {
    const p = rows.taxRows.before[i];
    if (!p) return;
    if (!same(p.rate, r.rate)) out.push(`taxRows[${i}].rate`);
    if (!same(p.base.value, r.base.value)) out.push(`taxRows[${i}].base`);
    if (!same(p.tax.value, r.tax.value)) out.push(`taxRows[${i}].tax`);
  });
  if (rows.lines.changed) out.push('lines');
  b.lines.forEach((l, i) => {
    const p = rows.lines.before[i];
    if (!p) return;
    if (!same(p.description, l.description)) out.push(`lines[${i}].description`);
    if (!same(p.unit, l.unit)) out.push(`lines[${i}].unit`);
    if (!same(p.taxRate, l.taxRate)) out.push(`lines[${i}].taxRate`);
    for (const key of ['quantity', 'unitPrice', 'amount'] as const) if (!same(p[key].value, l[key].value)) out.push(`lines[${i}].${key}`);
  });
  return out;
}
