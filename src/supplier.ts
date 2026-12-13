// Matching the printed supplier to the accounting system's partner master.
// Order: registration number, then exact name, then alias, after folding width, spaces and
// the abbreviated legal forms ㈱/(株) and ㈲/(有).
// Near matches are never chosen: paying the wrong company is worse than asking a person.

import type { Partner } from './accounting.ts';
import { normCompanyName, normRegistrationNumber } from './normalise.ts';

export type SupplierMatch =
  | {
      kind: 'matched';
      partner: Partner;
      by: 'registration number' | 'name' | 'alias' | 'reviewer';
      /** How the printed name relates to the partner: its name, one of its aliases, or neither. */
      printedNameIs: 'name' | 'alias' | 'neither';
    }
  /** Name and registration number point to different partners, or the name matches but the number differs. */
  | { kind: 'conflict'; message: string }
  | { kind: 'none' };

export function matchSupplier(
  name: string | null,
  registrationNumber: string | null,
  partners: Partner[],
  overrideCode: string | null = null,
): SupplierMatch {
  if (overrideCode) {
    const chosen = partners.find((p) => p.partner_code === overrideCode);
    if (chosen) return { kind: 'matched', partner: chosen, by: 'reviewer', printedNameIs: nameRelation(name, chosen) };
    return { kind: 'conflict', message: `The chosen supplier ${overrideCode} is no longer in the partner master.` };
  }

  const reg = registrationNumber ? normRegistrationNumber(registrationNumber) : '';
  const byReg = reg ? partners.find((p) => normRegistrationNumber(p.registration_no) === reg) : undefined;

  const key = name ? normCompanyName(name) : '';
  const byName = key ? partners.find((p) => normCompanyName(p.name) === key) : undefined;
  const byAlias = key && !byName ? partners.find((p) => p.aliases.some((a) => normCompanyName(a) === key)) : undefined;
  const nameMatch = byName ?? byAlias;

  if (byReg && nameMatch && byReg.partner_code !== nameMatch.partner_code) {
    return {
      kind: 'conflict',
      message: `The registration number belongs to ${byReg.name} (${byReg.partner_code}) but the name matches ${nameMatch.name} (${nameMatch.partner_code}).`,
    };
  }
  if (byReg) return { kind: 'matched', partner: byReg, by: 'registration number', printedNameIs: nameRelation(name, byReg) };
  if (nameMatch) {
    // A matching name with a different registration number may be another company.
    if (reg && normRegistrationNumber(nameMatch.registration_no) !== reg) {
      return {
        kind: 'conflict',
        message: `The name matches ${nameMatch.name} (${nameMatch.partner_code}), but the printed registration number ${registrationNumber} differs from the master's ${nameMatch.registration_no}.`,
      };
    }
    return { kind: 'matched', partner: nameMatch, by: byName ? 'name' : 'alias', printedNameIs: byName ? 'name' : 'alias' };
  }
  return { kind: 'none' };
}

function nameRelation(name: string | null, partner: Partner): 'name' | 'alias' | 'neither' {
  const key = name ? normCompanyName(name) : '';
  if (key && normCompanyName(partner.name) === key) return 'name';
  if (key && partner.aliases.some((a) => normCompanyName(a) === key)) return 'alias';
  return 'neither';
}
