// The checks run on every draft (scope item 3). Each issue has a code, a plain explanation
// and, where it helps, the printed and calculated values side by side.
//
// Why these checks: they repeat the accounting system's own validation and recalculation
// before anything is sent, so a misread digit is caught here, and "the AI misread it" can be
// told apart from "the supplier's document is wrong". A model confidence score is never used
// to make an invoice ready.

import type { Partner, TaxCode } from './accounting.ts';
import type { Amount, Draft, DraftLine } from './convert.ts';
import { isRealIsoDate, normKey, normRegistrationNumber, parseAmount, yen } from './normalise.ts';
import type { PdfMark } from './pdf.ts';
import { matchSupplier, type SupplierMatch } from './supplier.ts';

export type Severity = 'hold' | 'duplicate' | 'info';

export interface Issue {
  code: string;
  severity: Severity;
  message: string;
  printed?: string;
  calculated?: string;
  /** Arithmetic (checks 3-7) and text-layer (check 8) failures can trigger a second look. */
  area?: 'arithmetic' | 'text';
  /** Holds that only a person can clear, with a written reason. */
  clearWith?: 'handwriting' | 'unclear' | 'possibleDuplicate' | 'readings' | 'textLayer' | 'pdfMarks' | 'pages' | 'units';
  /** For a PDF-text hold: the values not found, which an acknowledgement must name. */
  values?: string[];
  matchKey?: string;
  relatedId?: number;
}

export interface CheckContext {
  partners: Partner[];
  original?: Draft;
  taxCodes: TaxCode[];
  /** The PDF's own text, for PDFs that have one; null for scans and images. */
  textLayer: string | null;
  /** Annotations found on a PDF's pages at intake (none for images). */
  pdfMarks?: PdfMark[];
  /** Counted at intake. Each uploaded image is one page. */
  pages?: number | null;
  isImage?: boolean;
  /** How many pages the model said it read, from its first reading (principal review M3). */
  pageCountSeen?: number | null;
}

export interface CheckResult {
  issues: Issue[];
  supplier: SupplierMatch;
  /** Tax code for each line, in line order; null where none matches. */
  lineTaxCodes: (string | null)[];
}

export function headlineMismatch(d: Draft): boolean {
  return d.headlineTotal.value != null && d.total.value != null && d.headlineTotal.value !== d.total.value;
}

// A genuine lump sum has neither quantity nor unit price. A printed but
// unreadable value, a zero or a later edit is evidence against that assumption.
export function needsUnitReview(line: DraftLine): boolean {
  return (
    line.unitFilledByRule && !line.unitReviewReason && [line.quantity, line.unitPrice].some((a) => a.value != null || !!a.printed?.trim())
  );
}

export function pageCountMismatch(pages: number | null | undefined, seen: number | null | undefined): boolean {
  return pages != null && seen != null && seen !== pages;
}

export function runChecks(d: Draft, ctx: CheckContext): CheckResult {
  const issues: Issue[] = [];
  const hold = (code: string, message: string, extra: Partial<Issue> = {}) => issues.push({ code, severity: 'hold', message, ...extra });
  const info = (code: string, message: string) => issues.push({ code, severity: 'info', message });

  // 11 (first, because nothing else matters if it fails): is this an invoice at all?
  if (!d.isInvoice)
    hold(
      'NOT_AN_INVOICE',
      'The model reports that this document is not a supplier invoice. If this is incorrect, refer the original for manual review outside this app. Check accounting for duplicates before any manual entry.',
    );

  if (JSON.stringify([d.supplierName, d.registrationNumber, d.invoiceNumber, d.lines, d.currency]).includes('[redacted]'))
    hold(
      'MASKED_VALUE',
      'A value was masked for privacy. Do not register a placeholder. Compare the original and refer genuine collisions for manual review.',
    );
  // 1. Required fields are present and well-formed.
  for (const p of d.conversionProblems) hold('UNREADABLE_VALUE', `${p.field}: ${p.message}.`);
  if (!d.supplierName?.trim()) hold('MISSING_FIELD', 'Supplier name is missing.');
  if (!d.invoiceNumber?.trim()) hold('MISSING_FIELD', 'Invoice number is missing.');
  if (!d.issueDate.value) hold('MISSING_FIELD', 'Issue date is missing or not a date.', { printed: d.issueDate.printed ?? undefined });
  if (!d.dueDate.value)
    hold('MISSING_FIELD', 'Due date is missing or not a date (the accounting system requires one).', {
      printed: d.dueDate.printed ?? undefined,
    });
  if (d.subtotal.value == null) hold('MISSING_FIELD', 'Subtotal is missing.');
  if (d.total.value == null) hold('MISSING_FIELD', 'Total is missing.');
  if (d.lines.length === 0) hold('MISSING_FIELD', 'No line items were found; the accounting system needs at least one.');
  d.lines.forEach((l, i) => {
    if (!l.description?.trim()) hold('MISSING_FIELD', `Line ${i + 1} has no description.`);
    if (l.amount.value == null) hold('MISSING_FIELD', `Line ${i + 1} has no amount.`);
    if (!l.unit?.trim()) hold('MISSING_FIELD', `Line ${i + 1} has no unit.`);
  });
  if (d.registrationNumber && !/^T\d{13}$/.test(normRegistrationNumber(d.registrationNumber))) {
    hold('MALFORMED_FIELD', `Registration number "${d.registrationNumber}" is not T followed by 13 digits.`);
  }

  // 11. Values the accounting system cannot take: other currencies, fractions, unknown tax rates.
  if (d.currency !== 'JPY') hold('NOT_JPY', `Currency is ${d.currency ?? 'not stated'}; the accounting system accepts JPY only.`);
  const fractional = (label: string, a: Amount) => {
    if (a.value != null && !Number.isInteger(a.value)) {
      // Name the value that was checked (the saved one) and, if different, the printed one (Lead QA D-B03).
      const printed = a.printed != null && parseAmount(a.printed).value !== a.value ? ` (printed ${a.printed})` : '';
      hold('FRACTIONAL_VALUE', `${label} ${a.value}${printed} is not a whole number; the accounting system accepts whole numbers only.`);
    }
  };
  d.lines.forEach((l, i) => {
    fractional(`Line ${i + 1} quantity`, l.quantity);
    fractional(`Line ${i + 1} unit price`, l.unitPrice);
    fractional(`Line ${i + 1} amount`, l.amount);
  });
  fractional('Subtotal', d.subtotal);
  fractional('Total', d.total);
  for (const r of d.taxRows) fractional(`Tax at ${r.ratePrinted}`, r.tax);

  const lineTaxCodes = d.lines.map((l, i) => {
    if (l.taxRate == null) {
      hold('NO_TAX_RATE', `Line ${i + 1} shows no tax rate, and the invoice prints more than one rate (or none).`);
      return null;
    }
    const code = taxCodeFor(l.taxRate, ctx.taxCodes);
    if (!code) hold('NO_TAX_CODE', `Line ${i + 1} has tax rate ${l.taxRate}%, which has no tax code in the accounting system.`);
    return code?.tax_code ?? null;
  });

  // 2. Dates are real and in order. Conversion rejects impossible printed dates; this also
  // covers dates typed by a reviewer, which never went through conversion.
  const issue = d.issueDate.value;
  const due = d.dueDate.value;
  const issueOk = !!issue && isRealIsoDate(issue);
  const dueOk = !!due && isRealIsoDate(due);
  if (issue && !issueOk) hold('INVALID_DATE', `Issue date "${issue}" is not a real date in YYYY-MM-DD form.`);
  if (due && !dueOk) hold('INVALID_DATE', `Due date "${due}" is not a real date in YYYY-MM-DD form.`);
  if (issue && due && issueOk && dueOk && due < issue) {
    hold('DUE_BEFORE_ISSUE', `Due date ${d.dueDate.value} is before issue date ${d.issueDate.value}.`, {
      printed: `${d.issueDate.printed} / ${d.dueDate.printed}`,
    });
  }

  // 3. Quantity x unit price = line amount, where both are printed.
  d.lines.forEach((l, i) => {
    const [q, p, a] = [l.quantity.value, l.unitPrice.value, l.amount.value];
    if (q != null && p != null && a != null && q * p !== a) {
      hold('LINE_ARITHMETIC', `Line ${i + 1}: quantity × unit price does not equal the printed amount.`, {
        printed: yen(a),
        calculated: `${yen(q)} × ${yen(p)} = ${yen(q * p)}`,
        area: 'arithmetic',
      });
    }
  });

  // 4. Sum of lines = printed subtotal.
  const lineSum = d.lines.reduce((s, l) => s + (l.amount.value ?? 0), 0);
  if (d.subtotal.value != null && lineSum !== d.subtotal.value) {
    hold('SUBTOTAL_MISMATCH', 'The line amounts do not add up to the printed subtotal.', {
      printed: yen(d.subtotal.value),
      calculated: yen(lineSum),
      area: 'arithmetic',
    });
  }

  // 5 and 6. Per tax rate: taxable base and tax, rounded down per tax code as the accounting
  // system does. Math.floor(base * rate) with the API's own rate repeats the API's arithmetic
  // exactly (both use IEEE doubles), including any floating-point effect.
  // Every printed tax row must have a rate and an amount, and one row per rate; otherwise the
  // tax sent (the sum of the rows) could differ from what the accounting system calculates.
  d.taxRows.forEach((r, i) => {
    if (r.rate == null)
      hold('TAX_ROW_NO_RATE', `Tax row ${i + 1} has no readable rate.`, { printed: yen(r.tax.value), area: 'arithmetic' });
    if (r.tax.value == null)
      hold('TAX_ROW_NO_AMOUNT', `Tax row ${i + 1} (${r.ratePrinted ?? 'no rate'}) has no tax amount.`, { area: 'arithmetic' });
    if (r.rate != null && d.taxRows.findIndex((o) => o.rate === r.rate) !== i) {
      hold('TAX_ROW_DUPLICATE', `More than one tax row is printed for ${r.rate}%.`, { printed: yen(r.tax.value), area: 'arithmetic' });
    }
  });
  let expectedTaxTotal = 0;
  const rates = [...new Set(d.lines.map((l) => l.taxRate).filter((r): r is number => r != null))];
  for (const rate of rates) {
    const base = d.lines.filter((l) => l.taxRate === rate).reduce((s, l) => s + (l.amount.value ?? 0), 0);
    const code = taxCodeFor(rate, ctx.taxCodes);
    const row = d.taxRows.find((r) => r.rate === rate);
    if (!row) {
      hold('TAX_ROW_MISSING', `Lines are taxed at ${rate}% but no tax amount for ${rate}% is printed.`, {
        calculated: `base ${yen(base)}`,
        area: 'arithmetic',
      });
      continue;
    }
    if (row.base.value != null && row.base.value !== base) {
      hold('TAX_BASE_MISMATCH', `The taxable amount printed for ${rate}% differs from the sum of the ${rate}% lines.`, {
        printed: yen(row.base.value),
        calculated: yen(base),
        area: 'arithmetic',
      });
    }
    if (code) expectedTaxTotal += Math.floor(base * code.rate);
    if (code && row.tax.value != null) {
      const expected = Math.floor(base * code.rate);
      if (row.tax.value !== expected) {
        hold('TAX_MISMATCH', `The printed ${rate}% tax differs from the accounting system's calculation (rounded down per tax code).`, {
          printed: yen(row.tax.value),
          calculated: `${yen(base)} × ${rate}% = ${yen(expected)} (rounded down)`,
          area: 'arithmetic',
        });
      }
    }
  }
  for (const row of d.taxRows) {
    if (row.rate != null && !rates.includes(row.rate)) {
      hold('TAX_ROW_UNUSED', `A tax amount is printed for ${row.ratePrinted} but no line is taxed at that rate.`, {
        printed: yen(row.tax.value),
        area: 'arithmetic',
      });
    }
  }

  // 7. Printed subtotal + printed tax = printed total, and the headline amount agrees.
  const taxSum = d.taxRows.reduce((s, r) => s + (r.tax.value ?? 0), 0);
  // The tax sent is the sum of the printed rows; it must equal the per-code calculation.
  // (Reported only when no single row already explains the difference.)
  const taxRowIssue = issues.some((i) => i.code.startsWith('TAX_'));
  if (!taxRowIssue && rates.every((r) => taxCodeFor(r, ctx.taxCodes)) && taxSum !== expectedTaxTotal) {
    hold('TAX_TOTAL_MISMATCH', 'The printed tax rows add up to a different total tax than the accounting system will calculate.', {
      printed: yen(taxSum),
      calculated: yen(expectedTaxTotal),
      area: 'arithmetic',
    });
  }
  if (d.subtotal.value != null && d.total.value != null && d.subtotal.value + taxSum !== d.total.value) {
    const parts = [d.subtotal.value, ...d.taxRows.map((r) => r.tax.value ?? 0)].map(yen).join(' + ');
    hold(
      'TOTAL_MISMATCH',
      `Printed subtotal + printed tax = ${yen(d.subtotal.value + taxSum)}, but the printed total is ${yen(d.total.value)}.`,
      {
        printed: yen(d.total.value),
        calculated: `${parts} = ${yen(d.subtotal.value + taxSum)}`,
        area: 'arithmetic',
      },
    );
  }
  if (headlineMismatch(d)) {
    hold('HEADLINE_MISMATCH', 'The headline amount billed differs from the printed total.', {
      printed: `headline ${yen(d.headlineTotal.value)}`,
      calculated: `total ${yen(d.total.value)}`,
      area: 'arithmetic',
    });
  }

  // 8. For a PDF with its own text, key values must appear in that text.
  if (ctx.textLayer) checkTextLayer(d, ctx.textLayer, hold, info);

  // 9 and 10. Handwriting and unclear fields always go to a person, until a reason is recorded.
  if (d.handwriting.length) {
    // The model's transcription and meaning are labelled as its guess: in the first live run it
    // described a handwritten due-date change as a bank-account correction and missed a note.
    const notes = d.handwriting
      .map((h) => `"${h.text}" near ${h.location} (model's guess at the meaning: ${h.apparent_meaning})`)
      .join('; ');
    if (d.acknowledgements.handwriting)
      info(
        'HANDWRITING_REVIEWED',
        `Handwriting reviewed by a person: ${d.acknowledgements.handwriting}. The model had reported: ${notes}.`,
      );
    else
      hold(
        'HANDWRITING',
        `Handwriting on the document: read it on the document itself, not from this description. The model's reading, which may be wrong or incomplete: ${notes}. A person must decide whether it changes anything.`,
        { clearWith: 'handwriting' },
      );
  }
  if (d.unclearFields.length) {
    const fields = d.unclearFields.map((u) => `${u.field} (${u.note})`).join('; ');
    if (d.acknowledgements.unclear) info('UNCLEAR_REVIEWED', `Unclear fields ${fields} checked: ${d.acknowledgements.unclear}`);
    else hold('UNCLEAR_FIELD', `The model could not read these clearly: ${fields}.`, { clearWith: 'unclear' });
  }

  // Detect viewer annotations directly. The model can miss visible marks or hidden note text.
  const marks = ctx.pdfMarks ?? [];
  if (marks.length) {
    const list = marks.map((m) => `page ${m.page}: ${m.kind}${m.text ? ` "${m.text}"` : ''}`).join('; ');
    if (d.acknowledgements.pdfMarks)
      info('PDF_MARKS_REVIEWED', `Marks added to the PDF (${list}) reviewed by a person: ${d.acknowledgements.pdfMarks}`);
    else
      hold(
        'PDF_MARKS',
        `Marks were added to this PDF in a viewer: ${list}. Check them on the original; the model may not have seen them.`,
        { clearWith: 'pdfMarks' },
      );
  }

  // Agreement alone cannot prove coverage. A contradiction always needs a person.
  const seen = ctx.pageCountSeen ?? d.pageCountSeen;
  if (pageCountMismatch(ctx.pages, seen)) {
    const source = ctx.isImage ? 'The image has 1 page' : `The PDF has ${ctx.pages} page${ctx.pages === 1 ? '' : 's'}`;
    const what = `${source}, but the model reported reading ${seen}`;
    if (d.acknowledgements.pages) info('PAGES_REVIEWED', `${what}; every page checked by a person: ${d.acknowledgements.pages}`);
    else {
      const advice =
        seen != null && seen > 0 && ctx.pages != null && seen < ctx.pages
          ? 'Lines or totals on the other pages may be missing: check every page against the fields and lines.'
          : 'The page count is inconsistent. Compare every page with the draft for missing or extra entries.';
      hold('PAGES_NOT_READ', `${what}. ${advice}`, { clearWith: 'pages' });
    }
  }

  // Second look read some values differently: both readings are shown and a person decides.
  if (d.readingsDiffer.length) {
    const list = d.readingsDiffer
      .map((r) => {
        const both = `${r.field}: first "${r.first ?? '(blank)'}", second "${r.second ?? '(blank)'}"`;
        // Drafts made before D05 always took the second reading.
        const kept = r.kept ?? 'second';
        const why = r.why ?? 'the rule at the time always took the second reading';
        return `${both}; the draft holds the ${kept} reading because ${why}`;
      })
      .join('. ');
    if (d.acknowledgements.readings) info('READINGS_REVIEWED', `Two readings differed (${list}); decided: ${d.acknowledgements.readings}`);
    else
      hold(
        'READINGS_DIFFER',
        `A second look read these values differently: ${list}. Check against the document and correct the draft if needed.`,
        { clearWith: 'readings' },
      );
  }

  // Supplier: matched against the partner master fetched from the API.
  const supplier = matchSupplier(d.supplierName, d.registrationNumber, ctx.partners, d.partnerOverride?.partnerCode ?? null);
  if (supplier.kind === 'none')
    hold(
      'SUPPLIER_NOT_IN_ACCOUNTING',
      `"${d.supplierName ?? '(no name)'}" is not in the accounting system's partner master. Add the supplier there first.`,
    );
  if (supplier.kind === 'conflict') hold('SUPPLIER_CONFLICT', supplier.message);
  if (supplier.kind === 'matched') {
    const p = `${supplier.partner.name} (${supplier.partner.partner_code})`;
    const printedAs = {
      name: 'its name in the master',
      alias: 'an alias listed in the master',
      neither: 'neither its name nor a listed alias',
    }[supplier.printedNameIs];
    // Edits cannot create the evidence for their own approval. For a scan, a corrected
    // number must be supported independently by the first name or alias.
    const original = ctx.original ?? d;
    const nameMatch = matchSupplier(original.supplierName, null, ctx.partners);
    const number = normRegistrationNumber(supplier.partner.registration_no);
    const nameSupports = nameMatch.kind === 'matched' && nameMatch.partner.partner_code === supplier.partner.partner_code;
    const originalReg = normRegistrationNumber(original.registrationNumber ?? '');
    const edited = d.reviewerEdited.some((field) => field === 'supplierName' || field === 'registrationNumber');
    const independent = ctx.textLayer ? containsToken(normRegistrationNumber(ctx.textLayer), number) : nameSupports;
    const suppliedByEdit = edited && originalReg !== number && !independent;
    const conflictsWithName = nameMatch.kind === 'matched' && !nameSupports;
    const missingPrintedNumber = edited && !!ctx.textLayer && !!original.registrationNumber && !independent;
    const unsupported = suppliedByEdit || missingPrintedNumber || conflictsWithName;
    if (unsupported)
      hold(
        'SUPPLIER_CHOICE_CONTRADICTED',
        'The original supplier evidence does not support this change. Check the original registration number and name. Refer unresolved conflicts to accounting. A written reason alone cannot override this hold.',
      );
    if (supplier.by === 'reviewer' && !unsupported) {
      // A reviewer's choice must agree with the invoice (Lead QA D-B01): with a well-formed
      // registration number, the chosen partner must have that number; without one, the printed
      // name must be its name or a listed alias. Otherwise an invoice from a supplier that is not in
      // accounting could be booked to an unrelated partner. No acknowledgement clears this.
      const reg = d.registrationNumber ? normRegistrationNumber(d.registrationNumber) : '';
      const usable = /^T\d{13}$/.test(reg);
      const contradicted = usable ? reg !== normRegistrationNumber(supplier.partner.registration_no) : supplier.printedNameIs === 'neither';
      const fix =
        'An invoice from a supplier that is not in the accounting system stays held: add the supplier there first (or the printed name as an alias of the right partner). If the registration number was misread, correct it with a written reason; on a PDF with its own text it is still checked against that text.';
      if (contradicted && usable)
        hold(
          'SUPPLIER_CHOICE_CONTRADICTED',
          `The chosen supplier ${p} has registration number ${supplier.partner.registration_no}, but this invoice's is ${d.registrationNumber}. ${fix}`,
        );
      else if (contradicted)
        hold(
          'SUPPLIER_CHOICE_CONTRADICTED',
          `The printed name "${d.supplierName ?? '(none)'}" is neither the name nor a listed alias of the chosen supplier ${p}, and there is no usable registration number to confirm the choice. ${fix}`,
        );
      else info('SUPPLIER_MATCH', `Supplier chosen by the reviewer: ${p}. Reason: ${d.partnerOverride?.reason}`);
    }
    // A registration number alone is not enough when the printed name matches nothing for that
    // partner: one misread digit, or a supplier quoting the wrong number, would book the invoice
    // to another company. A person confirms by choosing the supplier, with a reason.
    else if (supplier.by === 'registration number' && supplier.printedNameIs === 'neither') {
      hold(
        'SUPPLIER_NAME_UNKNOWN',
        `The registration number belongs to ${p}, but the printed name "${d.supplierName ?? '(none)'}" is neither its name nor a listed alias. Choose the supplier from the list, with a reason, if this is right.`,
      );
    } else if (!unsupported && supplier.printedNameIs !== 'name')
      info('SUPPLIER_MATCH', `Supplier matched by ${supplier.by} to ${p}; the printed name "${d.supplierName}" is ${printedAs}.`);
  }

  // Rules applied by code, shown so nobody mistakes them for something printed.
  d.lines.forEach((l, i) => {
    if (!l.unitFilledByRule) return;
    if (needsUnitReview(l))
      hold(
        'UNIT_REVIEW_REQUIRED',
        `Line ${i + 1} has a quantity or unit price but no unit was read. Check the original and enter the unit or explain why 式 is correct.`,
        { clearWith: 'units' },
      );
    else if (l.unitReviewReason) info('UNIT_REVIEWED', `Line ${i + 1} uses 式 after review. ${l.unitReviewReason}`);
    else info('UNIT_FILLED_BY_RULE', `Line ${i + 1} has no unit, quantity or unit price. 式 is the default for a lump sum.`);
  });
  if (d.lines.some((l) => l.taxRateFilledByRule)) {
    info('TAX_RATE_FILLED_BY_RULE', 'Lines show no tax rate of their own; the single rate printed on the invoice was applied to them.');
  }

  return { issues, supplier, lineTaxCodes };
}

export function taxCodeFor(ratePercent: number, taxCodes: TaxCode[]): TaxCode | undefined {
  return taxCodes.find((t) => t.rate === ratePercent / 100);
}

function checkTextLayer(
  d: Draft,
  textLayer: string,
  hold: (code: string, message: string, extra?: Partial<Issue>) => void,
  info: (code: string, message: string) => void,
) {
  // A string counts as present if it is found, with the boundary test, either in the text with
  // all whitespace removed (PDFs often space out characters) or in the text with whitespace kept
  // (so a value printed beside other letters or digits, with only a space between, is found).
  // Numbers are compared in text that keeps the gaps, so adjacent columns do not run together.
  // Page separators are generated by this app. They are not evidence for a value.
  textLayer = textLayer.replace(/^--- page \d+ ---$/gm, '');
  const compact = normKey(textLayer);
  const spaced = textLayer.normalize('NFKC').replace(/\s+/g, ' ');
  const amounts = pdfAmounts(spaced);
  const edited = new Set(d.reviewerEdited);
  const missing: string[] = [];
  const expectText = (label: string, path: string, value: string | null) => {
    if (!value) return;
    if (edited.has(path) && path !== 'registrationNumber')
      return info('TEXT_CHECK_SKIPPED', `${label} was changed by the reviewer, so it is not compared with the PDF text.`);
    if (path === 'invoiceNumber') {
      // A product code elsewhere cannot stand in for a clearly labelled invoice number.
      const label = spaced.match(/(?:請求書番号|invoice\s*(?:number|no\.?))\s*[:：]\s*([A-Za-z0-9][A-Za-z0-9._/-]*)/i);
      if (label && label[1] !== normKey(value) && (containsToken(compact, normKey(value)) || containsToken(spaced, normKey(value)))) {
        missing.push(`Invoice number "${value}" differs from labelled "${label[1]}"`);
        return;
      }
    }
    if (!containsToken(compact, normKey(value)) && !containsToken(spaced, normKey(value))) missing.push(`${label} "${value}"`);
  };
  const expectAmount = (label: string, path: string, value: number | null) => {
    if (value == null) return;
    if (edited.has(path))
      return info('TEXT_CHECK_SKIPPED', `${label} was changed by the reviewer, so it is not compared with the PDF text.`);
    if (!amounts.has(value)) missing.push(`${label} ${yen(value)}`);
  };

  expectText('Invoice number', 'invoiceNumber', d.invoiceNumber);
  expectText('Registration number', 'registrationNumber', d.registrationNumber);
  expectText('Issue date', 'issueDate', d.issueDate.printed);
  expectText('Due date', 'dueDate', d.dueDate.printed);
  expectAmount('Subtotal', 'subtotal', d.subtotal.value);
  expectAmount('Total', 'total', d.total.value);
  for (const [i, r] of d.taxRows.entries()) expectAmount(`Tax at ${r.ratePrinted}`, `taxRows[${i}].tax`, r.tax.value);
  for (const [i, l] of d.lines.entries()) expectAmount(`Line ${i + 1} amount`, `lines[${i}].amount`, l.amount.value);

  // A person may confirm that the reading is right and the PDF's text is what differs (letter-
  // spaced digits, OCR errors). The acknowledgement names the values it covers; a value that
  // goes missing later, or was not named, is held again.
  const acknowledged = new Set(d.textLayerAcknowledged ?? []);
  const open = missing.filter((m) => !acknowledged.has(m));
  if (open.length) {
    hold('TEXT_LAYER_MISMATCH', `These values were read from the page but do not appear in the PDF's own text: ${open.join('; ')}.`, {
      area: 'text',
      clearWith: 'textLayer',
      values: open,
    });
  } else if (missing.length) {
    info(
      'TEXT_LAYER_REVIEWED',
      `Not found in the PDF's own text, confirmed against the page by the reviewer: ${missing.join('; ')}. Reason: ${d.acknowledgements.textLayer}`,
    );
  }
}

/**
 * True if a printed value appears in the PDF's own text, by the rules of the PDF-text check:
 * an amount as a whole number with or without commas, anything else as a token (D05 evidence).
 */
export function foundInPdfText(textLayer: string, printed: string | null): boolean {
  if (!printed) return false;
  textLayer = textLayer.replace(/^--- page \d+ ---$/gm, '');
  const spaced = textLayer.normalize('NFKC').replace(/\s+/g, ' ');
  const amount = parseAmount(printed);
  if (amount.value != null) return pdfAmounts(spaced).has(amount.value);
  return containsToken(normKey(textLayer), normKey(printed)) || containsToken(spaced, normKey(printed));
}

/** True if the value appears with no letter or digit directly before or after it (so A-1 is not found in A-10). */
function containsToken(text: string, value: string): boolean {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![A-Za-z0-9])(?<![A-Za-z0-9][./_‐-―−-])${escaped}(?![A-Za-z0-9]|[./_‐-―−-][A-Za-z0-9])`).test(text);
}

// Keep digit runs intact, including decimal and grouping punctuation. Consume the
// sign with the amount so a credit cannot also count as a charge. A hyphen directly
// after digits ends the previous amount. It cannot negate the next column.
function pdfAmounts(text: string): Set<number> {
  const values = new Set<number>();
  // A hyphen inside an ID is not a sign. The currency code can touch a minus.
  const tokens = /(?<![0-9.,/-])(?:((?<![A-Za-z])-|[−▲△])\s*(?:(?:JPY|[¥\\])\s*)?)?(\d[\d.,]*)(?![/\d.,]|-\d)/gi;
  for (const [, sign, digits] of text.replace(/JPY(?=-)/gi, ' ').matchAll(tokens)) {
    const value = parseAmount((sign ?? '') + digits).value;
    if (value != null) values.add(value);
  }
  return values;
}
