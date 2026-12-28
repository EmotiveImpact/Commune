/**
 * What an operator enquiry may hold. The form and the Worker that emails it
 * (cloudflare/enquiry.ts) both read these rules, so they cannot disagree.
 */
export const organisations = ['Landlord', 'Letting agent or property manager', 'Student accommodation', 'Housing association', 'Something else'] as const;
export const fields = ['kind', 'organisation', 'homes', 'contact', 'context'] as const;
export type Field = typeof fields[number];
export type Answers = Record<Field, string>;

export const labels: Record<Field, string> = {
  kind: 'Who they are', organisation: 'Name', homes: 'Homes', contact: 'Email', context: 'Note',
};
export const limits = { organisation: 80, homes: 6, contact: 254, context: 360 } as const;

/** The reason an answer cannot be used, or an empty string. */
export function problem(field: Field, raw: string): string {
  const value = raw.trim();
  switch (field) {
    case 'kind': return organisations.some(o => o === value) ? '' : 'Choose the closest fit.';
    case 'organisation': return value.length >= 2 && value.length <= limits.organisation ? '' : 'Enter a name with 2 to 80 characters.';
    case 'homes': return /^[1-9]\d{0,5}$/.test(value) ? '' : 'Enter a whole number of homes, starting at 1.';
    case 'contact': return value.length <= limits.contact && /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:".]{2,}$/.test(value)
      ? '' : 'Enter an email address, such as name@example.com.';
    case 'context': return value.length <= limits.context ? '' : 'Keep your note to 360 characters.';
  }
}
