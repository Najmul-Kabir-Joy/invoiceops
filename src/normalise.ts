// Conversion of printed text into the accounting system's formats.
// The model reports values exactly as printed; these functions do the conversion,
// so the rules are written down in code and can be tested.

/** Full-width/half-width folding (NFKC) and removal of all whitespace. Used for comparisons. */
export function normKey(text: string): string {
  return text.normalize('NFKC').replace(/\s+/g, '');
}

/**
 * Company-name key: normKey plus the standard abbreviations of the legal form, so ㈱ and (株)
 * compare equal to 株式会社 and ㈲ and (有) to 有限会社. NFKC already turns ㈱ into (株) and
 * full-width brackets into ASCII ones. The position of the legal form is kept (株式会社X and
 * X株式会社 are different names), and branch or office suffixes are not removed.
 */
export function normCompanyName(text: string): string {
  return normKey(text)
    .replace(/\(株\)/g, '株式会社')
    .replace(/\(有\)/g, '有限会社');
}

// Characters that are printed as a hyphen in invoice numbers. NFKC already folds the
// full-width hyphen-minus, but not the dashes or the minus sign.
const HYPHENS = /[‐-―−﹘﹣－]/g;

/** Invoice-number key for duplicate detection: width, case, spaces and hyphen variants folded. */
export function normInvoiceNumber(text: string): string {
  return normKey(text).replace(HYPHENS, '-').toUpperCase();
}

/** Registration number (T + 13 digits) with width, case, spaces and hyphens removed. */
export function normRegistrationNumber(text: string): string {
  return normKey(text).replace(HYPHENS, '').replace(/-/g, '').toUpperCase();
}

export interface Parsed<T> {
  value: T | null;
  error?: string;
}

// △ and ▲ are the usual Japanese marks for a negative amount (a discount or credit).
const NEGATIVE_MARKS = /^[-−▲△]/;

/**
 * Parses a printed amount such as "¥72,000", "△ 30,000" or "１２０".
 * Returns a number that may be fractional; the checks decide whether that is acceptable.
 * Blank input means "not printed" and returns null without an error.
 */
export function parseAmount(printed: string | null | undefined): Parsed<number> {
  if (printed == null || printed.trim() === '') return { value: null };
  let text = normKey(printed);
  const negative = NEGATIVE_MARKS.test(text);
  text = text.replace(NEGATIVE_MARKS, '');
  // A trailing hyphen ("¥111,474-") or 也 marks the end of an amount on Japanese invoices so
  // nothing can be added after it; it is not a minus sign (minus signs come first).
  // The currency written as the code JPY, before or after the number ("JPY 3,850", "3,850 JPY"),
  // is the same as ¥ or 円 (Lead QA D-B02). Any other currency code is left, so it stays unreadable.
  text = text
    .replace(/^JPY/i, '')
    .replace(/JPY$/i, '')
    .replace(/^[¥\\]/, '')
    .replace(/(円|也|-|\u2212)+$/, '');
  return parseMagnitude(text, negative, printed);
}

/** Review inputs allow a leading minus but no currency or units. Printed and typed
 * values share grouping, ambiguity and precision rules. */
export function parseEditedNumber(text: string): Parsed<number> {
  const folded = text.trim().normalize('NFKC').replace(/^−/, '-');
  return parseMagnitude(folded.replace(/^-/, ''), folded.startsWith('-'), text);
}

function parseMagnitude(text: string, negative: boolean, printed: string): Parsed<number> {
  // Commas must group thousands correctly (1,234,567); a misplaced comma is a typical misread.
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(text)) return { value: null, error: `"${printed}" is not a number` };
  // "1.000" may be a thousands separator in some conventions or a decimal; do not guess.
  if (/\.\d{3}$/.test(text))
    return { value: null, error: `"${printed}" is ambiguous: a dot followed by three digits may separate thousands` };
  const value = Number(text.replace(/,/g, ''));
  if (!Number.isFinite(value) || value > Number.MAX_SAFE_INTEGER || (Number.isInteger(value) && /\.\d*[1-9]/.test(text)))
    return { value: null, error: 'number is outside the supported precision' };
  return { value: negative ? -value : value };
}

/**
 * Parses a printed tax rate into a percentage number: "10%", full-width "１０％", "軽減 8%",
 * "税率10%", and the rate written with a word, "10 percent", "10 per cent", "10 pct" or
 * "10パーセント" (QA D06). Width is folded and spaces removed first. A number without a
 * percent sign or word ("10") or a rate in words ("ten percent") is not read as a rate.
 */
export function parsePercent(printed: string | null | undefined): Parsed<number> {
  if (printed == null || printed.trim() === '') return { value: null };
  const text = normKey(printed);
  const match = text.match(/^[^\d+.−△▲-]*?(\d+(?:\.\d+)?)(?:%|percent|pct\.?|パーセント)[^\d]*$/i);
  if (!match) return { value: null, error: `"${printed}" is not a tax rate` };
  return { value: Number(match[1]) };
}

// Real start and end of each era, so a misread era year cannot become a plausible date.
const ERA_RANGES: Record<string, [string, string]> = {
  令和: ['2019-05-01', '9999-12-31'],
  R: ['2019-05-01', '9999-12-31'],
  平成: ['1989-01-08', '2019-04-30'],
  H: ['1989-01-08', '2019-04-30'],
  昭和: ['1926-12-25', '1989-01-07'],
  S: ['1926-12-25', '1989-01-07'],
};

// First year of each Japanese era, minus one, so that era year N maps to OFFSET + N.
const ERA_OFFSETS: Record<string, number> = {
  令和: 2018,
  R: 2018,
  平成: 1988,
  H: 1988,
  昭和: 1925,
  S: 1925,
};

/**
 * Converts a printed date to YYYY-MM-DD. Accepts 2026年1月7日, 2026/01/18, 2026-01-18,
 * 2026.1.18, and Japanese-era forms such as 令和8年2月5日 or R8.2.5 (元年 = year 1).
 * A weekday in brackets, e.g. "(水)", is ignored. Impossible dates are rejected.
 */
export function parseDate(printed: string | null | undefined): Parsed<string> {
  if (printed == null || printed.trim() === '') return { value: null };
  const text = normKey(printed).replace(/\([月火水木金土日](?:曜(?:日)?)?\)$/, '');
  let year: number, month: number, day: number;

  const western = text.match(/^(\d{4})[年/\-.](\d{1,2})[月/\-.](\d{1,2})日?$/);
  const era = text.match(/^(令和|平成|昭和|R|H|S)(\d{1,2}|元)[年/\-.](\d{1,2})[月/\-.](\d{1,2})日?$/i);
  if (western) {
    [year, month, day] = [Number(western[1]), Number(western[2]), Number(western[3])];
  } else if (era) {
    const eraYear = era[2] === '元' ? 1 : Number(era[2]);
    if (eraYear < 1) return { value: null, error: `"${printed}" has era year 0` };
    year = ERA_OFFSETS[era[1].toUpperCase()] + eraYear;
    [month, day] = [Number(era[3]), Number(era[4])];
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const [from, to] = ERA_RANGES[era[1].toUpperCase()];
    if (isRealIsoDate(iso) && (iso < from || iso > to)) {
      return { value: null, error: `"${printed}" is outside the ${era[1]} era (${from} to ${to === '9999-12-31' ? 'now' : to})` };
    }
  } else {
    return { value: null, error: `"${printed}" is not a date format this app knows` };
  }

  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  if (!isRealIsoDate(iso)) return { value: null, error: `"${printed}" is not a real date` };
  return { value: iso };
}

/** True for a YYYY-MM-DD string naming a date that exists. */
export function isRealIsoDate(iso: string): boolean {
  if (iso.startsWith('0000-') || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

/** 1234567 -> "1,234,567"; used in messages so numbers read as they are printed. */
export function yen(n: number | null | undefined): string {
  if (n == null) return '—';
  return n.toLocaleString('en-US');
}
