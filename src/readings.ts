// Which reading goes into the draft when the second look disagrees with the first (QA D05).
// Before, the second reading always replaced the first; on one run that replaced a correct
// registration number with a wrong one. Now the draft keeps the reading that independent evidence
// supports, and otherwise the first reading. Arithmetic is never evidence: choosing the reading
// that makes the sums work could hide a real error on the document. A person always decides:
// READINGS_DIFFER holds the document either way, showing both readings and which one is in the draft.

import type { Partner } from './accounting.ts';
import { foundInPdfText } from './checks.ts';
import { normCompanyName, normRegistrationNumber } from './normalise.ts';

export interface ReadingChoice {
  kept: 'first' | 'second';
  why: string;
}

export interface ReadingEvidence {
  /** The partner master from the accounting system. */
  partners: Partner[];
  /** The supplier name as printed (first reading; the second look does not read it). */
  supplierName: string | null;
  /** The PDF's own text, for a text PDF; null for scans and images. */
  textLayer: string | null;
}

/** The partner whose name or one of whose aliases is the printed supplier name, if exactly one. */
function partnerByPrintedName(name: string | null, partners: Partner[]): Partner | null {
  if (!name) return null;
  const key = normCompanyName(name);
  const found = partners.filter((p) => normCompanyName(p.name) === key || p.aliases.some((a) => normCompanyName(a) === key));
  return found.length === 1 ? found[0] : null;
}

export function chooseReading(field: string, first: string | null, second: string | null, evidence: ReadingEvidence): ReadingChoice {
  const votes: { kept: 'first' | 'second'; why: string }[] = [];

  if (field === 'registration_number') {
    const partner = partnerByPrintedName(evidence.supplierName, evidence.partners);
    if (partner) {
      const target = normRegistrationNumber(partner.registration_no);
      const firstOk = !!first && normRegistrationNumber(first) === target;
      const secondOk = !!second && normRegistrationNumber(second) === target;
      if (firstOk !== secondOk)
        votes.push({
          kept: firstOk ? 'first' : 'second',
          why: `it matches the registration number of ${partner.name} (${partner.partner_code}) in the partner master, whose name or alias is the printed supplier name`,
        });
    }
  }

  if (evidence.textLayer) {
    const firstIn = foundInPdfText(evidence.textLayer, first);
    const secondIn = foundInPdfText(evidence.textLayer, second);
    if (firstIn !== secondIn)
      votes.push({ kept: firstIn ? 'first' : 'second', why: "it appears in the PDF's own text and the other reading does not" });
  }

  if (votes.length && votes.every((v) => v.kept === votes[0].kept))
    return { kept: votes[0].kept, why: votes.map((v) => v.why).join('; and ') };
  if (votes.length) return { kept: 'first', why: 'the independent evidence points both ways, so the first reading is kept' };
  return { kept: 'first', why: 'no independent evidence decides between them, so the first reading is kept' };
}
